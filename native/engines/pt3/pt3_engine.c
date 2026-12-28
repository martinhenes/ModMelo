/* PT3 engine: ZX Spectrum Pro Tracker 3 / Vortex Tracker II modules (incl. TurboSound),
   Volutar's C port of Sergey Bulba's PT3 player + Peter Sovetov's Ayumi AY/YM emulator (both MIT).

   The player's source is included here so its state (song position) can be read: the song
   ends when the position list wraps to the loop point. */
#include <stdio.h>
#define printf(...) ((void)0)   /* the player prints diagnostics */
#include "pt3player.c"
#undef printf
#include "ayumi.h"
#include "engine.h"
#include "ay_regs.h"

#define MAX_CHIPS 3
#define FRAME_RATE 50
/* Options: 1 chip (0 AY-3-8912, 1 Yamaha YM2149), 2 channel layout (0 ABC, 1 ACB, 2 BAC, 3 mono),
   3 clock (0 ZX Spectrum 128 1.7734 MHz, 1 Pentagon 1.75 MHz, 2 Atari ST 2 MHz) */
static int opt_ym = 0, opt_layout = 0, opt_clock = 0;
static const double CLOCKS[3] = { 1773400, 1750000, 2000000 };
static const double MAX_LEN = 30.0 * 60.0;
static const double GAIN = 0.42;

static uint8_t *song = NULL;
static int song_len = 0;
static int chips = 1;
static struct ayumi ay[MAX_CHIPS];
static int rate = 48000;
static double tick_left = 0;   /* samples until the next 50 Hz tick */
static long ticks = 0;
static long total_ticks = 0;   /* ticks to the loop point; 0 = unknown */
static int ended = 0;
static char info[1024];
static const char *err = "";
static uint8_t last[MAX_CHIPS][14];   /* the registers of the last tick (AY view) */
static int shape[MAX_CHIPS];
static int muted[MAX_CHIPS];          /* bits: channels A, B, C off */

/* True if the coming tick of chip 0 moves past the last position (the song loops) */
static int tick_loops(void) {
  PT3_Parameters *pt3 = &PlParams[0].PT3;
  TPlParams *pl = &PlParams[0];
  Module *ram = &PlConsts[0].RAM;
  return pt3->DelayCounter == 1 && pl->PT3_[0].Note_Skip_Counter == 1 &&
         ram->Index[pl->PT3_[0].Address_In_Pattern] == 0 &&
         pt3->CurrentPosition + 1 >= ram->PT3_NumberOfPositions;
}

/* Where channels A, B, C sit (0 left .. 1 right) */
static void apply_pans(void) {
  static const double layouts[4][3] = { {0.1, 0.5, 0.9}, {0.1, 0.9, 0.5}, {0.5, 0.1, 0.9}, {0.5, 0.5, 0.5} };
  for (int c = 0; c < chips; c++)
    for (int i = 0; i < 3; i++) ayumi_set_pan(&ay[c], i, layouts[opt_layout][i], 1);
}

static int looping = 0;

static int setup(void) {
  memset(PlParams, 0, sizeof PlParams);
  memset(PlConsts, 0, sizeof PlConsts);
  memset(last, 0, sizeof last);
  memset(shape, 0, sizeof shape);
  if (!func_setup_music(song, song_len, 0, 0)) return -1;
  chips = 1;
  while (chips < MAX_CHIPS && PlConsts[chips].Length > 0) chips++;
  for (int c = 0; c < chips; c++)
    if (!ayumi_configure(&ay[c], opt_ym, CLOCKS[opt_clock], rate)) return -1;
  apply_pans();
  tick_left = 0;
  ticks = 0;
  ended = 0;
  return 0;
}

/* Registers of a tick to the emulated chip; a muted channel has its volume at 0 */
static void apply_regs(int c, int new_shape) {
  const uint8_t *r = last[c];
  struct ayumi *a = &ay[c];
  ayumi_set_tone(a, 0, (r[1] << 8) | r[0]);
  ayumi_set_tone(a, 1, (r[3] << 8) | r[2]);
  ayumi_set_tone(a, 2, (r[5] << 8) | r[4]);
  ayumi_set_noise(a, r[6]);
  for (int i = 0; i < 3; i++) {
    int off = muted[c] >> i & 1;
    ayumi_set_mixer(a, i, (r[7] >> i) & 1, (r[7] >> (i + 3)) & 1, off ? 0 : r[8 + i] >> 4);
    ayumi_set_volume(a, i, off ? 0 : r[8 + i] & 0xf);
  }
  ayumi_set_envelope(a, (r[12] << 8) | r[11]);
  if (new_shape) ayumi_set_envelope_shape(a, shape[c]);
}

static void tick_all(void) {
  uint8_t r[14];
  for (int c = 0; c < chips; c++) {
    func_play_tick(c);
    func_getregs(r, c);
    memcpy(last[c], r, 14);
    if (r[13] != 255) shape[c] = r[13] & 15;
    apply_regs(c, r[13] != 255);
  }
  ticks++;
}

int eng_open(const uint8_t *data, int size, const char *ext, int sample_rate) {
  (void)ext;
  eng_close();
  memset(muted, 0, sizeof muted);   /* every file starts with all channels on */
  rate = sample_rate > 0 ? sample_rate : 48000;
  if (size < 201 || size > 65536 || memcmp(data, "ProTracker 3.", 13) && memcmp(data, "Vortex Tracker II", 17)) {
    err = "Not a Pro Tracker 3 / Vortex Tracker II module";
    return -1;
  }
  song = (uint8_t *)malloc(65536 + 16);
  if (!song) { err = "Out of memory"; return -1; }
  memset(song, 0, 65536 + 16);
  memcpy(song, data, size);
  song_len = size;
  /* Length: play ticks (no sound) up to the loop point */
  if (setup() != 0) { err = "This PT3 module cannot be played"; eng_close(); return -1; }
  long limit = (long)(MAX_LEN * FRAME_RATE);
  while (ticks < limit && !tick_loops()) tick_all();
  total_ticks = ticks < limit ? ticks + 1 : 0;
  if (setup() != 0) { err = "This PT3 module cannot be played"; eng_close(); return -1; }
  return 0;
}

int eng_subsong_count(void) { return song ? 1 : 0; }

int eng_start(int sub) {
  (void)sub;
  if (!song) return -1;
  return setup();
}

int eng_render(float *out, int frames) {
  if (!song || ended) return 0;
  double step = (double)rate / FRAME_RATE;
  int i = 0;
  for (; i < frames; i++) {
    if (tick_left <= 0) {
      if (total_ticks && ticks >= total_ticks) {
        if (!looping) { ended = 1; break; }
        ticks = 0;   /* the player goes on from the module's loop position by itself */
      }
      tick_all();
      tick_left += step;
    }
    double l = 0, r = 0;
    for (int c = 0; c < chips; c++) {
      ayumi_process(&ay[c]);
      ayumi_remove_dc(&ay[c]);
      l += ay[c].left;
      r += ay[c].right;
    }
    /* Three Ayumi channels add up to over 2 at full volume: keep headroom */
    out[i * 2] = (float)(GAIN * l / chips);
    out[i * 2 + 1] = (float)(GAIN * r / chips);
    tick_left -= 1;
  }
  return i;
}

double eng_duration(void) { return total_ticks ? (double)total_ticks / FRAME_RATE : 0; }

int eng_seek(double seconds) {
  if (!song) return -1;
  if (setup() != 0) return -1;
  long target = (long)(seconds * FRAME_RATE);
  if (total_ticks && target >= total_ticks) { ended = 1; return 0; }
  while (ticks < target) tick_all();   /* registers only, no sound */
  return 0;
}

static void json_field(const char *key, const char *src, int len) {
  char v[128];
  int n = 0;
  for (int i = 0; i < len && n < (int)sizeof v - 2; i++) {
    unsigned char c = (unsigned char)src[i];
    if (!c) break;
    if (c == '"' || c == '\\') { v[n++] = '\\'; v[n++] = c; }
    else if (c >= 0x20 && c < 0x7f) v[n++] = c;
  }
  while (n && v[n - 1] == ' ') n--;
  v[n] = 0;
  if (!n) return;
  size_t o = strlen(info);
  snprintf(info + o, sizeof info - o, ",\"%s\":\"%s\"", key, v);
}

const char *eng_info(void) {
  snprintf(info, sizeof info, "{\"system\":\"ZX Spectrum\",\"ay\":1,\"chip\":\"%s\",\"channels\":%d",
           chips > 1 ? "2× AY-3-8912 (TurboSound)" : "AY-3-8912", chips * 3);
  if (song) {
    /* "Vortex Tracker II 1.0 module: <title 32> by <author 32>" */
    const char *h = (const char *)song;
    int vt = !memcmp(h, "Vortex", 6);
    json_field("title", h + 30, 32);   /* "...module: " is 30 bytes */
    json_field("artist", h + 66, 32);
    snprintf(info + strlen(info), sizeof info - strlen(info), ",\"format\":\"%s\"",
             vt ? "Vortex Tracker II (PT3)" : "Pro Tracker 3");
  }
  strncat(info, "}", sizeof info - strlen(info) - 1);
  return info;
}

const char *eng_error(void) { return err; }

EMSCRIPTEN_KEEPALIVE int eng_set_option(int key, double value) {
  int v = (int)value;
  switch (key) {
    case 90: looping = v != 0; return 2;   /* play on over the end (repeat one) */
    case 1: if (v == opt_ym || v < 0 || v > 1) return 0; opt_ym = v; return song ? 1 : 0;
    case 2: if (v == opt_layout || v < 0 || v > 3) return 0; opt_layout = v; if (song) apply_pans(); return 0;
    case 3: if (v == opt_clock || v < 0 || v > 2) return 0; opt_clock = v; return song ? 1 : 0;
  }
  return 0;
}

/* Chip and clock are set when the emulation starts: start again (the app seeks back) */
EMSCRIPTEN_KEEPALIVE int eng_reconfigure(void) { return song ? setup() : -1; }

/* AY view: the registers of every chip (see ay_regs.h) */
EMSCRIPTEN_KEEPALIVE int eng_ay_regs(uint8_t *out) {
  if (!song) return 0;
  for (int c = 0; c < chips; c++)
    ay_snap_put(out + c * AY_SNAP, last[c], shape[c], ay[c].envelope, opt_ym ? AY_YM : 0, (uint32_t)CLOCKS[opt_clock]);
  return chips;
}

/* Channel 0-2 of a chip off/on; kept for the next subsongs */
EMSCRIPTEN_KEEPALIVE void eng_mute(int chip, int ch, int on) {
  if (chip < 0 || chip >= MAX_CHIPS || ch < 0 || ch > 2) return;
  if (on) muted[chip] |= 1 << ch;
  else muted[chip] &= ~(1 << ch);
  if (song && chip < chips) apply_regs(chip, 0);
}

void eng_close(void) {
  free(song);
  song = NULL;
  song_len = 0;
  total_ticks = 0;
  ended = 0;
}
