/* BP SoundMon engine (Brian Postma's SoundMon 1.0, 1.1/2.0, 2.1 and 2.2; files "V.2" and
   "V.3", Modland's "BP SoundMon 2" and "BP SoundMon 3").
   The replayer is a C port of the SoundMon player in NostalgicPlayer by Thomas Neumann
   (MIT license, github.com/neumatho/NostalgicPlayer, Source/Agents/Players/SoundMon),
   see LICENSE-NostalgicPlayer.txt. The four Paula voices are mixed here.

   Runs in ModMelo's tracker worklet behind the shared trk_* interface (trk_common.h):
   each step of the song is shown as a 16-row pattern of its four tracks, with the
   step's note and instrument transpose applied. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "trk_common.h"

enum { SM10 = 1, SM11, SM21, SM22 };   /* NostalgicPlayer's ModuleType */
enum {
  OPT_ARP = 0, OPT_VOLUME, OPT_SPEED, OPT_FILTER, OPT_PORTUP, OPT_PORTDOWN,
  OPT_REPCOUNT = 6, OPT_DBRA = 7, OPT_VIBRATO = 6, OPT_JUMP = 7,
  OPT_AUTOSLIDE = 8, OPT_SETARP, OPT_TRANSPOSE, OPT_CHANGEFX, OPT_CHANGEINV = 0xd, OPT_RESETADSR, OPT_CHANGENOTE
};

static const uint16_t periods[84] = {
  6848, 6464, 6080, 5760, 5440, 5120, 4832, 4576, 4320, 4064, 3840, 3616,
  3424, 3232, 3040, 2880, 2720, 2560, 2416, 2288, 2160, 2032, 1920, 1808,
  1712, 1616, 1520, 1440, 1360, 1280, 1208, 1144, 1080, 1016,  960,  904,
   856,  808,  760,  720,  680,  640,  604,  572,  540,  508,  480,  452,
   428,  404,  380,  360,  340,  320,  302,  286,  270,  254,  240,  226,
   214,  202,  190,  180,  170,  160,  151,  143,  135,  127,  120,  113,
   107,  101,   95,   90,   85,   80,   76,   72,   68,   64,   60,   57
};
static const int16_t vibrato_table[8] = { 0, 64, 128, 64, 0, -64, -128, -64 };

typedef struct {
  int synth;                     /* 0 = sample, 1 = synth */
  uint16_t volume;
  /* sample */
  char name[25];
  uint16_t length, loop_start, loop_length;
  const int8_t *adr;             /* NULL = no data */
  /* synth */
  uint8_t wave_table; uint16_t wave_length;
  uint8_t adsr_control, adsr_table; uint16_t adsr_length; uint8_t adsr_speed;
  uint8_t lfo_control, lfo_table, lfo_depth; uint16_t lfo_length, lfo_delay; uint8_t lfo_speed;
  uint8_t eg_control, eg_table, eg_init; uint16_t eg_length, eg_delay; uint8_t eg_speed;
  uint8_t fx_control, fx_speed, fx_delay;
  uint8_t mod_control, mod_table, mod_speed, mod_delay; uint16_t mod_length;
} Instrument;

typedef struct { uint16_t track; int8_t st, tr; } Step;
typedef struct { int8_t note; uint8_t inst, opt, data; } Row;

typedef struct {
  int restart, dma_restart, synth_mode, synth_offset;
  uint16_t period; uint8_t volume, instrument, note, arp_value; int8_t auto_slide; uint8_t auto_arp;
  uint16_t play_length, eg_ptr, lfo_ptr, adsr_ptr, mod_ptr, eg_count, lfo_count, adsr_count;
  uint8_t mod_count, fx_count, old_eg, eg_control, lfo_control, adsr_control, mod_control, fx_control, vibrato;
} Voice;

/* One Paula voice as NostalgicPlayer's IChannel uses it */
typedef struct {
  const int8_t *ptr; uint32_t len;          /* what plays now */
  const int8_t *loop_ptr; uint32_t loop_len; /* what follows; 0 = stop at the end */
  uint64_t pos;                              /* 32.32 fixed point */
  int active; uint16_t period; int vol;
} Paula;

/* Module */
static int type = 0;
static char title[27];
static int wave_num, step_num, track_num;
static Instrument inst[15];
static Step *steps[4];
static Row *tracks;                 /* track_num * 16 */
static int8_t *mem; static int mem_len; /* [byte before][wave tables][sample data][padding] */
static int8_t *wt;                 /* playing wave tables (mem + 1) */
static int8_t *wt_orig;            /* wave tables as loaded */

/* Playing state */
static uint16_t bp_step; static uint8_t vib_index, arp_count, bp_count, bp_delay, bp_pat_count, bp_rep_count, next_step;
static int8_t st, tr; static int repeat_active, next_step_flag, end_reached;
static int8_t synth_buffer[4][32];
static Voice cur[4];
static Paula ch[4];
static uint8_t *visited;
static int cur_order, cur_row;
static int led = 1;

/* Output */
static int rate = 48000;
static double tick_samples, tick_acc;
static int tick_left;
static long long played;           /* frames handed out since the start */
static double duration;
static int ended;
static int looping;   /* trk_set(90): play on over the end */
static float vu[4];
static int muted[4];
/* trk_set: 0 stereo separation 0..100 %, 1 Amiga low-pass filter ("LED") 0/1 */
static int opt_sep = 100, opt_filter = 0;
static double led_b0, led_b1, led_b2, led_a1, led_a2, led_z[2][2];
static char info_buf[32768];
static char cell_buf[64];

static uint16_t rd16(const uint8_t *p) { return (uint16_t)((p[0] << 8) | p[1]); }

/* ---- Paula ---- */
static void ch_play(int v, const int8_t *base, uint32_t start, uint32_t length) {
  const int8_t *p = base + start;
  if (p < mem || p >= mem + mem_len) { ch[v].active = 0; return; }
  if (p + length > mem + mem_len) length = (uint32_t)(mem + mem_len - p);
  ch[v].ptr = p; ch[v].len = length; ch[v].pos = 0; ch[v].loop_len = 0; ch[v].loop_ptr = NULL;
  ch[v].active = length > 0;
}
static void ch_loop(int v, const int8_t *base, uint32_t start, uint32_t length) {
  const int8_t *p = base + start;
  if (p < mem || p >= mem + mem_len) return;
  if (p + length > mem + mem_len) length = (uint32_t)(mem + mem_len - p);
  ch[v].loop_ptr = p; ch[v].loop_len = length;
}
static void ch_mute(int v) { ch[v].active = 0; }
static void ch_period(int v, uint16_t p) { ch[v].period = p; }
static void set_volume(int v, int vol) { ch[v].vol = vol > 64 ? 64 : vol; }

/* ---- Replayer (NostalgicPlayer's SoundMonWorker) ---- */
static int8_t table_value(int offset) {
  if (offset < -1) offset = -1;
  if (offset >= mem_len - 1) return 0;
  return wt[offset];
}
static void table_set(int offset, int8_t v) {
  if (offset >= 0 && offset < wave_num * 64) wt[offset] = v;
}
static uint16_t get_period(int note) {
  int i = note + 36 - 1;
  if (i < 0) i = 0;
  if (i > 83) i = 83;
  return periods[i];
}
static void reset_adsr(Voice *c) { c->adsr_ptr = 0; if (c->adsr_control == 0) c->adsr_control = 1; }

static void save_synth(int v, int off) {
  cur[v].synth_offset = off;
  for (int i = 0; i < 32; i++) synth_buffer[v][i] = table_value(off + i);
}
static void restore_synth(int v) {
  for (int i = 0; i < 32; i++) table_set(cur[v].synth_offset + i, synth_buffer[v][i]);
}

static void do_arpeggio(int v, Voice *c) {
  int note = c->note;
  if (arp_count == 0) note += ((c->arp_value & 0xf0) >> 4) + ((c->auto_arp & 0xf0) >> 4);
  else if (arp_count == 1) note += (c->arp_value & 0x0f) + (c->auto_arp & 0x0f);
  uint16_t p = get_period((int8_t)note);
  ch_period(v, p);
  if (type == SM21 || type == SM22) c->period = p;
}

static int do_optionals(int v, int opt, uint8_t data) {
  Voice *c = &cur[v];
  int v1 = type == SM10 || type == SM11;
  switch (opt) {
    case OPT_ARP: c->arp_value = data; break;
    case OPT_VOLUME:
      c->volume = data;
      if (type != SM22 || !c->synth_mode) set_volume(v, data);
      break;
    case OPT_SPEED: bp_count = data; bp_delay = data; break;
    case OPT_FILTER: led = data != 0; break;
    case OPT_PORTUP:
      c->period -= data; c->arp_value = 0;
      if (type == SM10) ch_period(v, c->period);
      break;
    case OPT_PORTDOWN:
      c->period += data; c->arp_value = 0;
      if (type == SM10) ch_period(v, c->period);
      break;
    case OPT_REPCOUNT:
      if (v1) {
        if (repeat_active) { repeat_active = 0; end_reached = 1; }
        bp_rep_count = data;
      } else c->vibrato = data;
      break;
    case OPT_DBRA:
      if (v1) {
        bp_rep_count--;
        if (bp_rep_count != 0) {
          bp_step = data;
          if (bp_step >= step_num) bp_step = 0;  /* the original reads garbage */
          repeat_active = bp_rep_count < 15;
          return 1;
        }
        repeat_active = 0;
      } else { next_step = data; next_step_flag = 1; }
      break;
    case OPT_AUTOSLIDE: c->auto_slide = (int8_t)data; break;
    case OPT_SETARP: c->auto_arp = data; if (!v1) reset_adsr(c); break;
    case OPT_CHANGEFX: if (type == SM22) c->fx_control = data; break;
    case OPT_CHANGEINV:
      if (type == SM22) { c->auto_arp = data; c->fx_control ^= 1; reset_adsr(c); }
      break;
    case OPT_RESETADSR: if (!v1) { c->auto_arp = data; reset_adsr(c); } break;
    case OPT_CHANGENOTE: if (!v1) c->auto_arp = data; break;
  }
  return 0;
}

static void mark_visited(int s) { if (s >= 0 && s < step_num) visited[s] = 1; }

static void bp_next(void) {
  int v1 = type == SM10 || type == SM11;
  int changed = 0;
  int no_retrig = type == SM22 ? OPT_CHANGEINV : type == SM21 ? OPT_RESETADSR : 0x10;
  static const Row empty = { 0, 0, 0, 0 };
  cur_order = bp_step; cur_row = bp_pat_count;   /* the row that sounds now */
  for (int i = 0; i < 4; i++) {
    Voice *c = &cur[i];
    Step *s = &steps[i][bp_step];
    st = s->st; tr = s->tr;
    const Row *row = (s->track >= 1 && s->track <= track_num) ? &tracks[(s->track - 1) * 16 + bp_pat_count] : &empty;
    int8_t note = row->note;
    if (note != 0) {
      c->auto_slide = 0; c->auto_arp = 0;
      if (type == SM22) c->vibrato = 0;
      if (row->opt != OPT_TRANSPOSE || (row->data & 0xf0) == 0) note += tr;
      c->note = (uint8_t)note;
      c->period = get_period(note);
      if (row->opt < no_retrig) { c->restart = 1; c->volume = 0xff; }
      uint8_t in = row->inst;
      if (in == 0) in = c->instrument;
      if (in != 0 && (row->opt != OPT_TRANSPOSE || (row->data & 0x0f) == 0)) {
        in += (uint8_t)st;
        if (in < 1 || in > 15) in -= (uint8_t)st;
      }
      int restart_sample;
      if (v1) restart_sample = c->play_length == 1 || c->instrument != in;
      else if (type == SM22 && row->opt >= OPT_CHANGEINV) restart_sample = 0;
      else restart_sample = !c->synth_mode || c->instrument != in;
      if (restart_sample) { c->instrument = in; c->dma_restart = 1; }
    }
    if (do_optionals(i, row->opt, row->data)) changed = 1;
  }
  if (next_step_flag) {
    next_step_flag = 0;
    bp_pat_count = 0;
    bp_step = (uint16_t)((bp_step & 0xff00) | next_step);
    if (bp_step >= step_num) bp_step = 0;
    changed = 1;
  } else if (++bp_pat_count == 16) {
    bp_pat_count = 0;
    if (++bp_step >= step_num) bp_step = 0;
    changed = 1;
  }
  if (changed && !repeat_active) {
    if (visited[bp_step]) end_reached = 1;
    mark_visited(bp_step);
  }
}

static void start_synth_sound(int v, Voice *c, const Instrument *in, int off) {
  c->play_length = in->wave_length / 2;
  if (c->dma_restart) {
    ch_play(v, wt, off, in->wave_length);
    ch_loop(v, wt, off, in->wave_length);
  }
}
static void init_synth_volume(int v, Voice *c, const Instrument *in) {
  if (in->adsr_control) {
    int tv = (uint8_t)(table_value(in->adsr_table * 64) + 128) >> 2;
    if (c->volume == 0xff) c->volume = (uint8_t)in->volume;
    set_volume(v, (tv * c->volume) >> 6);
  } else set_volume(v, c->volume == 0xff ? in->volume : c->volume);
}

static void play_sample(int v, Voice *c, const Instrument *in) {
  if (type != SM10) {
    c->synth_mode = 0; c->lfo_control = 0;
    if (type != SM22) { c->adsr_control = 0; c->synth_offset = -1; }
  }
  int has_loop = in->loop_length > 2;
  c->play_length = has_loop ? in->loop_length / 2 : 1;
  if (!in->adr) { ch_mute(v); return; }
  if (c->dma_restart) {
    if (!has_loop) ch_play(v, in->adr, 0, in->length);
    else {
      if (type == SM10 || type == SM11) ch_play(v, in->adr, in->loop_start, in->loop_length);
      else ch_play(v, in->adr, 0, (uint32_t)in->loop_start + in->loop_length);
      ch_loop(v, in->adr, in->loop_start, in->loop_length);
    }
  }
  set_volume(v, c->volume == 0xff ? in->volume : c->volume);
}

static void play_synth(int v, Voice *c, const Instrument *in) {
  c->synth_mode = 1;
  c->eg_ptr = c->lfo_ptr = c->adsr_ptr = 0;
  c->eg_count = in->eg_delay + 1;
  c->lfo_count = in->lfo_delay + 1;
  c->adsr_count = 1;
  c->eg_control = in->eg_control; c->lfo_control = in->lfo_control; c->adsr_control = in->adsr_control;
  c->old_eg = in->eg_init;
  int off = in->wave_table * 64;
  start_synth_sound(v, c, in, off);
  init_synth_volume(v, c, in);
  if (type == SM11 || in->eg_control) save_synth(v, off);
  if (in->eg_control && in->eg_init) {
    int count = in->eg_init / 8;
    c->old_eg = (uint8_t)count;
    for (int i = 0; i < count; i++) table_set(off + i, (int8_t)-table_value(off + i));
  }
}

static void play_synth22(int v, Voice *c, const Instrument *in) {
  c->synth_mode = 1;
  c->eg_ptr = c->lfo_ptr = c->adsr_ptr = c->mod_ptr = 0;
  c->eg_count = (uint8_t)(in->eg_delay + 1);
  c->lfo_count = (uint8_t)(in->lfo_delay + 1);
  c->adsr_count = 1;
  c->mod_count = (uint8_t)(in->mod_delay + 1);
  c->fx_count = (uint8_t)(in->fx_delay + 1);
  c->fx_control = in->fx_control; c->eg_control = in->eg_control; c->lfo_control = in->lfo_control;
  c->adsr_control = in->adsr_control; c->mod_control = in->mod_control;
  c->old_eg = 0;
  int off = in->wave_table * 64;
  start_synth_sound(v, c, in, off);
  init_synth_volume(v, c, in);
  if (c->eg_control || c->mod_control || c->fx_control) save_synth(v, off);
}

static void play_it(int v) {
  Voice *c = &cur[v];
  c->restart = 0;
  if (type == SM11 && c->synth_offset >= 0) restore_synth(v);
  ch_period(v, c->period);
  if (c->instrument == 0 || c->instrument > 15) return;
  const Instrument *in = &inst[c->instrument - 1];
  if (in->synth) { if (type == SM22) play_synth22(v, c, in); else play_synth(v, c, in); }
  else play_sample(v, c, in);
  c->dma_restart = 0;
}

static void stop_voices_without_retrig(void) {
  for (int i = 0; i < 4; i++)
    if (cur[i].dma_restart) { cur[i].dma_restart = 0; ch_mute(i); }
}

static uint16_t dec_counter(uint16_t c) { return type == SM22 ? (uint8_t)(c - 1) : (uint16_t)(c - 1); }

static void do_adsr(int v, Voice *c, const Instrument *in) {
  if (!c->adsr_control) return;
  c->adsr_count = dec_counter(c->adsr_count);
  if (c->adsr_count) return;
  c->adsr_count = in->adsr_speed;
  int tv = (uint8_t)(table_value(in->adsr_table * 64 + c->adsr_ptr) + 128) >> 2;
  set_volume(v, (tv * c->volume) >> 6);
  if (++c->adsr_ptr == in->adsr_length) { c->adsr_ptr = 0; if (c->adsr_control == 1) c->adsr_control = 0; }
}
static void do_lfo(int v, Voice *c, const Instrument *in) {
  if (!c->lfo_control) return;
  c->lfo_count = dec_counter(c->lfo_count);
  if (c->lfo_count) return;
  c->lfo_count = in->lfo_speed;
  int tv = table_value(in->lfo_table * 64 + c->lfo_ptr);
  if (in->lfo_depth) tv /= in->lfo_depth;
  ch_period(v, (uint16_t)(c->period + tv));
  if (++c->lfo_ptr == in->lfo_length) { c->lfo_ptr = 0; if (c->lfo_control == 1) c->lfo_control = 0; }
}
static void do_eg(int v, Voice *c, const Instrument *in) {
  if (!c->eg_control) return;
  c->eg_count = dec_counter(c->eg_count);
  if (c->eg_count || c->synth_offset < 0) return;
  c->eg_count = in->eg_speed;
  int oldv = c->old_eg;
  int newv = (uint8_t)(table_value(in->eg_table * 64 + c->eg_ptr) + 128) >> 3;
  c->old_eg = (uint8_t)newv;
  if (newv != oldv) {
    const int8_t *src = synth_buffer[v];
    int so = oldv, d = c->synth_offset + oldv;
    if (newv < oldv) { for (int j = oldv - newv; j > 0; j--) { --d; --so; table_set(d, so >= 0 && so < 32 ? src[so] : 0); } }
    else { for (int j = newv - oldv; j > 0; j--) { table_set(d, (int8_t)-(so >= 0 && so < 32 ? src[so] : 0)); d++; so++; } }
  }
  if (++c->eg_ptr == in->eg_length) { c->eg_ptr = 0; if (c->eg_control == 1) c->eg_control = 0; }
}
static void transform_byte(int8_t s, int d, int8_t delta) {
  int8_t dv = table_value(d);
  if (s < dv) table_set(d, (int8_t)(dv - delta));
  else if (s > dv) table_set(d, (int8_t)(dv + delta));
}
static void averaging(int v) {
  int o = cur[v].synth_offset;
  int last = table_value(o - 1);
  for (int i = 0; i < 16; i++) {
    int nv = (table_value(o + 1) + last) >> 1;
    table_set(o++, (int8_t)nv);
    last = (table_value(o + 1) + nv) >> 1;
    table_set(o++, (int8_t)last);
  }
}
static void do_fx(int v, Voice *c, const Instrument *in) {
  int o = c->synth_offset;
  switch (c->fx_control) {
    case 1:
      if (--c->fx_count == 0) { c->fx_count = in->fx_speed; averaging(v); }
      break;
    case 2: for (int i = 0; i < 32; i++) transform_byte(synth_buffer[v][31 - i], o + i, (int8_t)in->fx_speed); break;
    case 3: case 5: for (int i = 0; i < 32; i++) transform_byte(synth_buffer[v][i], o + i, (int8_t)in->fx_speed); break;
    case 4: for (int i = 0; i < 32; i++) transform_byte(table_value(o + 64 + i), o + i, (int8_t)in->fx_speed); break;
    case 6:
      if (--c->fx_count == 0) {
        c->fx_control = 0; c->fx_count = 1;
        for (int i = 0; i < 32; i++) table_set(o + i, table_value(o + 64 + i));
      }
      break;
  }
}
static void do_mod(Voice *c, const Instrument *in) {
  if (!c->mod_control) return;
  if (--c->mod_count) return;
  c->mod_count = in->mod_speed;
  table_set(c->synth_offset + 32, table_value(in->mod_table * 64 + c->mod_ptr));
  if (++c->mod_ptr == in->mod_length) { c->mod_ptr = 0; if (c->mod_control == 1) c->mod_control = 0; }
}

static void bp_synth(void) {
  for (int i = 0; i < 4; i++) {
    Voice *c = &cur[i];
    if (!c->synth_mode || c->instrument < 1 || c->instrument > 15) continue;
    const Instrument *in = &inst[c->instrument - 1];
    if (!in->synth) continue;
    do_adsr(i, c, in);
    do_lfo(i, c, in);
    if (type == SM22) {
      if (c->synth_offset >= 0) { do_eg(i, c, in); do_fx(i, c, in); do_mod(c, in); }
    } else do_eg(i, c, in);
  }
}

static void bp_music11(void) {
  if (type == SM11) bp_synth();
  arp_count--;
  for (int i = 0; i < 4; i++) {
    Voice *c = &cur[i];
    c->period = (uint16_t)(c->period + c->auto_slide);
    if (c->lfo_control == 0) ch_period(i, c->period);
    if (c->arp_value || c->auto_arp) do_arpeggio(i, c);
  }
  if (arp_count == 0) arp_count = 3;
  if (--bp_count == 0) {
    bp_count = bp_delay;
    bp_next();
    for (int i = 0; i < 4; i++) if (cur[i].restart) play_it(i);
    stop_voices_without_retrig();
  }
}

static void bp_music21(void) {
  arp_count = (arp_count - 1) & 3;
  vib_index = (vib_index + 1) & 7;
  for (int i = 0; i < 4; i++) {
    Voice *c = &cur[i];
    c->period = (uint16_t)(c->period + c->auto_slide);
    if (c->vibrato) ch_period(i, (uint16_t)(c->period + vibrato_table[vib_index] / c->vibrato));
    else ch_period(i, c->period);
    if (c->arp_value || c->auto_arp) do_arpeggio(i, c);
  }
  bp_synth();
  if (--bp_count == 0) {
    bp_count = bp_delay;
    bp_next();
    for (int i = 0; i < 4; i++) {
      Voice *c = &cur[i];
      if (c->restart && c->synth_offset >= 0) {
        restore_synth(i);
        if (type == SM22) c->synth_offset = -1;
      }
    }
    for (int i = 0; i < 4; i++) if (cur[i].restart) play_it(i);
    stop_voices_without_retrig();
  }
}

static void play_tick(void) {
  if (type == SM10 || type == SM11) bp_music11(); else bp_music21();
}

static void init_sound(void) {
  arp_count = 1; bp_count = 1; bp_delay = 6; bp_rep_count = 1; repeat_active = 0;
  vib_index = 0; bp_step = 0; bp_pat_count = 0; st = tr = 0; next_step_flag = 0; next_step = 0;
  end_reached = 0; cur_order = cur_row = 0;
  memset(cur, 0, sizeof cur);
  for (int i = 0; i < 4; i++) { cur[i].synth_offset = -1; cur[i].play_length = 1; }
  memset(synth_buffer, 0, sizeof synth_buffer);
  if (wave_num) memcpy(wt, wt_orig, wave_num * 64);
  memset(visited, 0, step_num);
  mark_visited(0);
  memset(ch, 0, sizeof ch);
  led = 1;
  memset(led_z, 0, sizeof led_z);
}

/* ---- Loading ---- */
static int load(const uint8_t *d, int size) {
  if (size < 512) return -1;
  if (!memcmp(d + 26, "BPSM", 4)) type = SM10;
  else if (!memcmp(d + 26, "V.2", 3)) type = SM11;   /* 2.1 is decided below */
  else if (!memcmp(d + 26, "V.3", 3)) type = SM22;
  else return -1;
  memcpy(title, d, 26); title[26] = 0;
  for (int i = 25; i >= 0 && (title[i] == ' ' || title[i] == 0); i--) title[i] = 0;
  int o = 29;
  wave_num = type == SM10 ? 0 : d[o];
  o = 30;
  step_num = rd16(d + o); o += 2;
  if (step_num == 0) return -1;
  for (int i = 0; i < 15; i++) {
    Instrument *in = &inst[i];
    memset(in, 0, sizeof *in);
    if (o + 32 > size) return -1;
    if (type != SM10 && d[o] == 0xff) {
      const uint8_t *p = d + o + 1;
      in->synth = 1;
      in->wave_table = p[0]; in->wave_length = rd16(p + 1) * 2;
      in->adsr_control = p[3]; in->adsr_table = p[4]; in->adsr_length = rd16(p + 5); in->adsr_speed = p[7];
      in->lfo_control = p[8]; in->lfo_table = p[9]; in->lfo_depth = p[10]; in->lfo_length = rd16(p + 11);
      if (type == SM22) {
        in->lfo_delay = p[13]; in->lfo_speed = p[14];
        in->eg_control = p[15]; in->eg_table = p[16]; in->eg_length = rd16(p + 17);
        in->eg_delay = p[19]; in->eg_speed = p[20];
        in->fx_control = p[21]; in->fx_speed = p[22]; in->fx_delay = p[23];
        in->mod_control = p[24]; in->mod_table = p[25]; in->mod_speed = p[26]; in->mod_delay = p[27];
        in->volume = p[28]; in->mod_length = rd16(p + 29);
      } else {
        in->lfo_delay = rd16(p + 13); in->lfo_speed = p[15];
        in->eg_control = p[16]; in->eg_table = p[17]; in->eg_init = p[18]; in->eg_length = rd16(p + 19);
        in->eg_delay = rd16(p + 21); in->eg_speed = p[23];
        in->fx_speed = 1; in->mod_speed = 1;
        in->volume = p[24];
      }
    } else {
      const uint8_t *p = d + o;
      memcpy(in->name, p, 24); in->name[24] = 0;
      in->length = rd16(p + 24) * 2;
      in->loop_start = rd16(p + 26);
      in->loop_length = rd16(p + 28) * 2;
      in->volume = rd16(p + 30);
      if ((uint32_t)in->loop_start + in->loop_length > in->length)   /* Karate.bp */
        in->loop_length = in->loop_start > in->length ? 0 : in->length - in->loop_start;
    }
    o += 32;
  }
  for (int j = 0; j < 4; j++) steps[j] = calloc(step_num, sizeof(Step));
  track_num = 0;
  if (o + step_num * 16 > size) return -1;
  for (int i = 0; i < step_num; i++)
    for (int j = 3; j >= 0; j--) {   /* the first voice of a step plays in the last channel */
      Step *s = &steps[j][i];
      s->track = rd16(d + o); s->st = (int8_t)d[o + 2]; s->tr = (int8_t)d[o + 3];
      if (s->track > track_num) track_num = s->track;
      o += 4;
    }
  if (o + track_num * 48 > size) return -1;
  tracks = calloc(track_num ? track_num * 16 : 1, sizeof(Row));
  for (int i = 0; i < track_num * 16; i++) {
    tracks[i].note = (int8_t)d[o];
    tracks[i].opt = d[o + 1] & 0x0f;
    tracks[i].inst = d[o + 1] >> 4;
    tracks[i].data = d[o + 2];
    o += 3;
  }
  /* SoundMon 2.1 or 1.1/2.0 ("V.2" in both): NostalgicPlayer's IsSoundMon21Module */
  if (type == SM11) {
    int is21 = 0, vib_votes = 0, rep_votes = 0, rep_set = 0;
    for (int t = 0; t < track_num * 16 && !is21; t++) {
      int used = 0, tn = t / 16 + 1;
      for (int i = 0; i < step_num * 4 && !used; i++) used = steps[i % 4][i / 4].track == tn;
      if (!used) { t = tn * 16 - 1; continue; }
      int op = tracks[t].opt, dat = tracks[t].data;
      int isrep = (dat >= 1 && dat <= 4) || dat == 0xff;
      if (op >= OPT_RESETADSR) is21 = 1;
      else if (op == OPT_REPCOUNT && dat != 0 && !isrep) vib_votes++;
    }
    if (!is21) {
      for (int i = 0; i < step_num; i++)
        for (int r = 0; r < 16; r++)
          for (int k = 3; k >= 0; k--) {   /* the file's voice order */
            int tn = steps[k][i].track;
            if (tn == 0 || tn > track_num) continue;
            const Row *row = &tracks[(tn - 1) * 16 + r];
            int isrep = (row->data >= 1 && row->data <= 4) || row->data == 0xff;
            if (row->opt == OPT_REPCOUNT && isrep) rep_set = 1;
            else if (row->opt == OPT_DBRA && rep_set) { rep_votes++; rep_set = 0; }
          }
      is21 = rep_votes == 0 || rep_votes < vib_votes;
    }
    if (is21) type = SM21;
  }
  /* Wave tables, then the samples, in one block as in the module's memory: the synth
     effects read the byte before the first table and the samples after the last */
  int waves = type == SM10 ? 0 : wave_num * 64;
  int rest = size - o; if (rest < 0) rest = 0;
  mem_len = 1 + waves + rest + 256;
  mem = calloc(mem_len, 1);
  mem[0] = track_num ? (int8_t)tracks[track_num * 16 - 1].data : 0;
  memcpy(mem + 1, d + o, rest);   /* a short file leaves zeros */
  wt = mem + 1;
  wt_orig = malloc(waves ? waves : 1);
  memcpy(wt_orig, wt, waves);
  int so = waves;
  for (int i = 0; i < 15; i++) {
    Instrument *in = &inst[i];
    if (in->synth || in->length == 0) continue;
    if (so >= rest) { in->adr = NULL; continue; }   /* truncated file */
    in->adr = wt + so;
    so += in->length;
  }
  visited = calloc(step_num, 1);
  return 0;
}

/* ---- Mixing ---- */
static void led_setup(void) {
  /* Amiga "LED" filter: 2-pole Butterworth low-pass at about 3.3 kHz */
  double fc = 3275.0, w = tan(M_PI * fc / rate), n = 1.0 / (1.0 + M_SQRT2 * w + w * w);
  led_b0 = w * w * n; led_b1 = 2 * led_b0; led_b2 = led_b0;
  led_a1 = 2 * (w * w - 1) * n; led_a2 = (1 - M_SQRT2 * w + w * w) * n;
}

/* Adds the four voices to outL/outR (NULL: only moves the voices on) */
static void mix(float *outL, float *outR, int frames) {
  double sep = opt_sep / 100.0, gm = 0.25 * (1 + sep), go = 0.25 * (1 - sep);
  for (int v = 0; v < 4; v++) {
    Paula *c = &ch[v];
    if (!c->active || c->period == 0) continue;
    uint64_t step = (uint64_t)((3546895.0 / c->period) / rate * 4294967296.0);
    double vol = muted[v] ? 0 : c->vol / 64.0 / 128.0;
    int left = v == 0 || v == 3;   /* Paula: voices 0 and 3 left, 1 and 2 right */
    double gl = left ? gm : go, gr = left ? go : gm;
    for (int i = 0; i < frames; i++) {
      uint32_t ip = (uint32_t)(c->pos >> 32);
      while (ip >= c->len) {
        if (!c->loop_len) { c->active = 0; break; }
        c->pos -= (uint64_t)c->len << 32;
        c->ptr = c->loop_ptr; c->len = c->loop_len;
        ip = (uint32_t)(c->pos >> 32);
      }
      if (!c->active) break;
      if (outL && vol > 0) {
        double fr = (double)(uint32_t)c->pos / 4294967296.0;
        int s0 = c->ptr[ip];
        int s1 = ip + 1 < c->len ? c->ptr[ip + 1] : (c->loop_len ? c->loop_ptr[0] : 0);
        double s = (s0 + (s1 - s0) * fr) * vol;
        outL[i] += (float)(s * gl);
        outR[i] += (float)(s * gr);
      }
      c->pos += step;
    }
  }
  if (outL && opt_filter && led) {
    for (int k = 0; k < 2; k++) {
      float *o = k ? outR : outL;
      for (int i = 0; i < frames; i++) {
        double x = o[i];
        double y = led_b0 * x + led_z[k][0];
        led_z[k][0] = led_b1 * x - led_a1 * y + led_z[k][1];
        led_z[k][1] = led_b2 * x - led_a2 * y;
        o[i] = (float)y;
      }
    }
  }
}

/* ---- Playing ---- */
/* Length: ticks until a step plays again (NostalgicPlayer's end check) */
static double measure(void) {
  init_sound();
  long long limit = 50LL * 60 * 30, n = 0;
  while (n < limit) {
    play_tick();
    if (end_reached) return n / 50.0;
    n++;
  }
  return 0;
}

static void restart(void) {
  init_sound();
  tick_acc = 0; tick_left = 0; played = 0; ended = 0;
  memset(vu, 0, sizeof vu);
}

static void update_vu(void) {
  for (int v = 0; v < 4; v++) {
    float x = (!muted[v] && ch[v].active && ch[v].period) ? ch[v].vol / 64.0f : 0.0f;
    vu[v] = x > vu[v] ? x : vu[v] * 0.92f;
  }
}

/* Runs the replayer, one tick every 1/50 s (PAL vertical blank); stops where a step
   would play again (the end), as measure() does */
static int advance(float *outL, float *outR, int frames) {
  int done = 0;
  while (done < frames && !ended) {
    if (tick_left == 0) {
      play_tick();
      if (end_reached) {
        if (!looping) { ended = 1; break; }
        end_reached = 0;   /* repeat one: the step plays again, the voices go on */
        memset(visited, 0, step_num);
        mark_visited(bp_step);
      }
      update_vu();
      tick_acc += tick_samples;
      tick_left = (int)tick_acc;
      tick_acc -= tick_left;
    }
    int n = tick_left < frames - done ? tick_left : frames - done;
    mix(outL ? outL + done : NULL, outR ? outR + done : NULL, n);
    tick_left -= n;
    done += n;
  }
  played += done;
  return done;
}

static void close_module(void) {
  for (int j = 0; j < 4; j++) { free(steps[j]); steps[j] = NULL; }
  free(tracks); tracks = NULL;
  free(mem); mem = NULL; wt = NULL; mem_len = 0;
  free(wt_orig); wt_orig = NULL;
  free(visited); visited = NULL;
  type = 0; duration = 0; played = 0; ended = 0;
}

/* ---- trk_* interface ---- */
KEEP int trk_open(const uint8_t *data, int size, int sampleRate) {
  close_module();
  rate = sampleRate > 0 ? sampleRate : 48000;
  tick_samples = rate / 50.0;
  led_setup();
  if (load(data, size) < 0) { close_module(); return -2; }
  memset(muted, 0, sizeof muted);
  duration = measure();
  restart();
  return 0;
}

KEEP int trk_render(float *outL, float *outR, int frames) {
  if (!type || ended) return 0;
  memset(outL, 0, sizeof(float) * frames);
  memset(outR, 0, sizeof(float) * frames);
  return advance(outL, outR, frames);
}

KEEP double trk_position(void) { return (double)played / rate; }
KEEP int trk_order(void) { return cur_order; }
KEEP int trk_pattern(void) { return cur_order; }   /* one pattern per step */
KEEP int trk_row(void) { return cur_row; }
KEEP int trk_speed(void) { return bp_delay; }
KEEP int trk_tempo(void) { return 125; }            /* 50 ticks a second */
KEEP int trk_voices(void) { int n = 0; for (int v = 0; v < 4; v++) n += ch[v].active && ch[v].vol > 0; return n; }
KEEP float trk_vu(int c) { return c >= 0 && c < 4 ? vu[c] : 0.0f; }
KEEP void trk_mute(int c, int on) { if (c >= 0 && c < 4) muted[c] = on != 0; }

/* From the start, the voices moved on without output (they keep their place in the samples) */
KEEP void trk_seek(double seconds) {
  if (!type) return;
  restart();
  long long target = (long long)(seconds * rate);
  while (target > 0 && !ended) {
    int n = target > 65536 ? 65536 : (int)target;
    int d = advance(NULL, NULL, n);
    if (d <= 0) break;
    target -= d;
  }
}

/* Jump to a step and row: the end check starts again from there */
KEEP void trk_set_order_row(int order, int row) {
  if (!type || order < 0 || order >= step_num) return;
  bp_step = (uint16_t)order;
  bp_pat_count = (uint8_t)(row < 0 ? 0 : row > 15 ? 15 : row);
  bp_count = 1;   /* the row is read on the next tick */
  next_step_flag = 0; repeat_active = 0; end_reached = 0; ended = 0;
  memset(visited, 0, step_num);
  mark_visited(bp_step);
  cur_order = bp_step; cur_row = bp_pat_count;
}

KEEP double trk_duration(void) { return duration; }

/* A row of a step's track as the step plays it (transposed), in the pattern view's form */
KEEP const char *trk_cell(int pattern, int row, int c, int mask) {
  int note = 0, ins = 0;
  char fx = 0; int fxp = 0;
  if (type && pattern >= 0 && pattern < step_num && row >= 0 && row < 16 && c >= 0 && c < 4) {
    const Step *s = &steps[c][pattern];
    if (s->track >= 1 && s->track <= track_num) {
      const Row *r = &tracks[(s->track - 1) * 16 + row];
      if (r->note) {
        int n = r->note;
        if (r->opt != OPT_TRANSPOSE || (r->data & 0xf0) == 0) n += s->tr;
        note = n + 48;   /* note 1 is period 856: C-4 as libxmp names it */
        if (note < 1) note = 0;
      }
      if (r->inst) {
        ins = r->inst;
        if (r->opt != OPT_TRANSPOSE || (r->data & 0x0f) == 0) {
          int t = ins + s->st;
          if (t >= 1 && t <= 15) ins = t;
        }
      }
      if (r->opt || r->data) { fx = "0123456789ABCDEF"[r->opt & 15]; fxp = r->data; }
    }
  }
  trk_format_cell(cell_buf, sizeof cell_buf, mask, note, ins, -1, fx, fxp);
  return cell_buf;
}

/* {"title","type","channels","samples":[],"instruments":[],"orders":[],"patternRows":[]} */
KEEP const char *trk_info(void) {
  static const char *names[] = { "", "BP SoundMon 1", "BP SoundMon 2", "BP SoundMon 2.1", "BP SoundMon 3" };
  char *p = info_buf, *end = info_buf + sizeof info_buf;
  if (!type) return "{}";
  p += snprintf(p, end - p, "{\"title\":");
  trk_json_str(&p, end, title, 26);
  p += snprintf(p, end - p, ",\"type\":\"%s\",\"channels\":4,\"samples\":[", names[type]);
  for (int i = 0; i < 15; i++) {
    if (i) *p++ = ',';
    trk_json_str(&p, end, inst[i].synth ? "(synth)" : inst[i].name, 24);
  }
  p += snprintf(p, end - p, "],\"instruments\":[],\"orders\":[");
  for (int i = 0; i < step_num && p < end - 64; i++) p += snprintf(p, end - p, "%s%d", i ? "," : "", i);
  p += snprintf(p, end - p, "],\"patternRows\":[");
  for (int i = 0; i < step_num && p < end - 64; i++) p += snprintf(p, end - p, "%s16", i ? "," : "");
  snprintf(p, end - p, "],\"library\":\"SoundMon player from NostalgicPlayer (C port)\"}");
  return info_buf;
}

KEEP void trk_set(int param, int value) {
  if (param == 90) looping = value != 0;
  else if (param == 0) opt_sep = value < 0 ? 0 : value > 100 ? 100 : value;
  else if (param == 1 && (value != 0) != opt_filter) { opt_filter = value != 0; memset(led_z, 0, sizeof led_z); }
}

KEEP void trk_close(void) { close_module(); }
