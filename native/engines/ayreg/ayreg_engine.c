/* AY register dumps: ZX Spectrum .psg (PSG\x1a + frame commands) and .vtx (Vortex: a header
   and an LH5 packed stream of 14 register planes), played on Peter Sovetov's Ayumi (MIT).
   Also .fxm (Fuxoft AY Language, fxm.c), whose player is run ahead into the same frames.
   With WITH_ZXTUNE it is the zxtune engine instead: tracker modules that ZXTune turns into the
   same frames (../zxtune/zxtune.cpp); a file of its own, as ZXTune is LGPL-3.0.

   All are turned into one list of frames (14 registers each, R13 = 255 when the frame does
   not write the envelope shape) that drives the chip at the player rate (50 Hz). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "ayumi.h"
#include "engine.h"
#include "ay_regs.h"

int lzh_unpack(const uint8_t *src, int src_size, uint8_t *dst, int dst_size);   /* lzh.cpp */
int fxm_render(const uint8_t *d, int size, uint8_t **out, int *n_out, int *loop, const char **err);   /* fxm.c */

#ifdef WITH_ZXTUNE
#include "zxtune.h"
static const char *zx_format = "";
#endif

#define MAX_FRAMES (50 * 60 * 120)   /* two hours at 50 Hz */
static const double GAIN = 0.42;
static const double CLOCKS[4] = { 0, 1773400, 1750000, 2000000 };

/* Options: 1 chip (0 as the file says, 1 AY-3-8912, 2 YM2149), 2 channel layout
   (0 as the file says, 1 ABC, 2 ACB, 3 BAC, 4 mono), 3 clock (0 as the file says,
   1 ZX Spectrum 128 1.7734 MHz, 2 Pentagon 1.75 MHz, 3 Atari ST 2 MHz), 4 player rate (0 as the
   file says, 1 50 Hz, 2 Pentagon 48.83 Hz: 71680 T-states a frame at 3.5 MHz) */
static int opt_chip = 0, opt_layout = 0, opt_clock = 0, opt_rate = 0;
static const double RATES[3] = { 0, 50, 3500000.0 / 71680 };

static uint8_t *frames = NULL;   /* n_frames * 14 */
static int n_frames = 0;
static int loop_frame = 0;
static int file_ym = 0;          /* VTX "ym" */
static int file_layout = 1;      /* VTX stereo: 0 mono, 1 ABC, 2 ACB, 3 BAC, 4 BCA, 5 CAB, 6 CBA */
static double file_clock = 1773400;
static double file_hz = 50;    /* the file's player rate (VTX header; PSG none: 50 Hz) */
static double player_hz = 50;
enum { K_PSG, K_VTX, K_FXM, K_ZX };
static int kind = K_PSG;
static int len_known = 1;     /* FXM: 0 when the song did not repeat within 30 minutes */
static char title[128], artist[128], from[128], tracker[128], comment[256];
static int year = 0;

static struct ayumi ay;
static int rate = 48000;
static double tick_left = 0;
static long pos = 0;             /* next frame */
static int ended = 0;
static uint8_t last[14];         /* registers as the chip has them (AY view) */
static int shape = 0;
static int muted = 0;            /* bits: channels A, B, C off */
static char info[2048];
static const char *err = "";

static int chip_ym(void) { return opt_chip ? opt_chip == 2 : file_ym; }
static double chip_clock(void) { return opt_clock ? CLOCKS[opt_clock] : file_clock; }

static void apply_pans(void) {
  static const char *orders[7] = { "", "ABC", "ACB", "BAC", "BCA", "CAB", "CBA" };
  static const double where[3] = { 0.1, 0.5, 0.9 };
  int l = opt_layout == 0 ? file_layout : opt_layout == 4 ? 0 : opt_layout;
  if (l < 0 || l > 6) l = 1;
  for (int i = 0; i < 3; i++) {
    double p = 0.5;
    if (l) p = where[strchr(orders[l], 'A' + i) - orders[l]];
    ayumi_set_pan(&ay, i, p, 1);
  }
}

/* The registers in last[] to the chip; a muted channel has its volume at 0 */
static void apply_regs(int new_shape) {
  const uint8_t *r = last;
  ayumi_set_tone(&ay, 0, (r[1] << 8) | r[0]);
  ayumi_set_tone(&ay, 1, (r[3] << 8) | r[2]);
  ayumi_set_tone(&ay, 2, (r[5] << 8) | r[4]);
  ayumi_set_noise(&ay, r[6]);
  for (int i = 0; i < 3; i++) {
    int off = muted >> i & 1;
    ayumi_set_mixer(&ay, i, (r[7] >> i) & 1, (r[7] >> (i + 3)) & 1, off ? 0 : r[8 + i] >> 4);
    ayumi_set_volume(&ay, i, off ? 0 : r[8 + i] & 0xf);
  }
  ayumi_set_envelope(&ay, (r[12] << 8) | r[11]);
  if (new_shape) ayumi_set_envelope_shape(&ay, shape);
}

static void tick(void) {
  const uint8_t *f = frames + pos * 14;
  static const uint8_t mask[13] = { 0xff, 0x0f, 0xff, 0x0f, 0xff, 0x0f, 0x1f, 0xff, 0x1f, 0x1f, 0x1f, 0xff, 0xff };
  for (int i = 0; i < 13; i++) last[i] = f[i] & mask[i];
  int ns = f[13] != 255;
  if (ns) shape = f[13] & 15;
  last[13] = (uint8_t)shape;
  apply_regs(ns);
  pos++;
}

static int setup(void) {
  memset(last, 0, sizeof last);
  last[7] = 0x3f;
  shape = 0;
  player_hz = opt_rate ? RATES[opt_rate] : file_hz;
  if (!ayumi_configure(&ay, chip_ym(), chip_clock(), rate)) return -1;
  apply_pans();
  apply_regs(0);
  tick_left = 0;
  pos = 0;
  ended = 0;
  return 0;
}

#ifndef WITH_ZXTUNE
/* ---- PSG ---- */

static int push_frame(int *cap, const uint8_t *regs, int r13) {
  if (n_frames >= MAX_FRAMES) return -1;
  if (n_frames >= *cap) {
    int nc = *cap ? *cap * 2 : 4096;
    uint8_t *nf = (uint8_t *)realloc(frames, (size_t)nc * 14);
    if (!nf) return -1;
    frames = nf;
    *cap = nc;
  }
  uint8_t *f = frames + n_frames * 14;
  memcpy(f, regs, 13);
  f[13] = (uint8_t)r13;
  n_frames++;
  return 0;
}

static int load_psg(const uint8_t *d, int size) {
  uint8_t regs[14] = { 0 };
  int r13 = 255, cap = 0, dirty = 0, started = 0;
  regs[7] = 0x3f;
  int i = 16;   /* the header is 16 bytes; data follows */
  if (size > 4 && d[4] == 0xff) i = 4;   /* some old dumps: no header beyond the id */
  while (i < size) {
    int c = d[i++];
    if (c == 0xfd) break;   /* end of music */
    if (c == 0xff || c == 0xfe) {
      int n = 1;
      if (c == 0xfe) {
        if (i >= size) break;
        n = d[i++] * 4;
        if (n == 0) continue;
      }
      /* A dump that starts with a wait: no silent frame before the music */
      if (!started && !dirty) { started = 1; if (c == 0xff) continue; }
      started = 1;
      if (push_frame(&cap, regs, r13) != 0) break;
      for (int k = 1; k < n; k++)
        if (push_frame(&cap, regs, 255) != 0) break;
      r13 = 255;
      dirty = 0;
      continue;
    }
    if (i >= size) break;
    int v = d[i++];
    if (c < 13) regs[c] = (uint8_t)v;
    else if (c == 13) r13 = v & 15;
    dirty = 1;   /* R14/R15 (I/O ports) and anything above are skipped */
  }
  if (dirty) push_frame(&cap, regs, r13);
  if (!n_frames) { err = "This PSG file has no music"; return -1; }
  file_ym = 0;
  file_layout = 1;
  file_clock = 1773400;
  file_hz = 50;
  loop_frame = 0;
  return 0;
}

/* ---- VTX ---- */

static int read_str(const uint8_t *d, int size, int *i, char *out, int cap) {
  int n = 0;
  while (*i < size && d[*i]) {
    if (n < cap - 1) out[n++] = (char)d[*i];
    (*i)++;
  }
  out[n] = 0;
  if (*i >= size) return -1;
  (*i)++;
  return 0;
}

static int load_vtx(const uint8_t *d, int size) {
  if (size < 21) { err = "Not a VTX file"; return -1; }
  int id0 = d[0] | 0x20, id1 = d[1] | 0x20;
  if (!(id0 == 'a' && id1 == 'y') && !(id0 == 'y' && id1 == 'm')) { err = "Not a VTX file"; return -1; }
  file_ym = id0 == 'y';
  file_layout = d[2] <= 6 ? d[2] : 1;
  loop_frame = d[3] | d[4] << 8;
  uint32_t clk = d[5] | d[6] << 8 | d[7] << 16 | (uint32_t)d[8] << 24;
  file_clock = clk >= 500000 && clk <= 4000000 ? clk : 1773400;
  file_hz = d[9] >= 1 && d[9] <= 200 ? d[9] : 50;
  year = d[10] | d[11] << 8;
  uint32_t usize = d[12] | d[13] << 8 | d[14] << 16 | (uint32_t)d[15] << 24;
  int i = 16;
  if (read_str(d, size, &i, title, sizeof title) || read_str(d, size, &i, artist, sizeof artist) ||
      read_str(d, size, &i, from, sizeof from) || read_str(d, size, &i, tracker, sizeof tracker) ||
      read_str(d, size, &i, comment, sizeof comment)) {
    err = "This VTX file is cut short";
    return -1;
  }
  if (usize < 14 || usize > (uint32_t)MAX_FRAMES * 14) { err = "This VTX file has no music"; return -1; }
  uint8_t *planes = (uint8_t *)malloc(usize);
  if (!planes) { err = "Out of memory"; return -1; }
  if (lzh_unpack(d + i, size - i, planes, (int)usize) != 0) {
    free(planes);
    err = "This VTX file cannot be unpacked";
    return -1;
  }
  /* 14 planes of n frames each: plane r holds register r of every frame */
  n_frames = (int)(usize / 14);
  frames = (uint8_t *)malloc((size_t)n_frames * 14);
  if (!frames) { free(planes); err = "Out of memory"; return -1; }
  for (int f = 0; f < n_frames; f++)
    for (int r = 0; r < 14; r++) frames[f * 14 + r] = planes[r * n_frames + f];
  free(planes);
  if (loop_frame >= n_frames) loop_frame = 0;
  return 0;
}

/* ---- FXM ---- */

static int load_fxm(const uint8_t *d, int size) {
  int loop;
  if (fxm_render(d, size, &frames, &n_frames, &loop, &err) != 0) return -1;
  len_known = loop >= 0;
  loop_frame = loop > 0 ? loop : 0;
  file_ym = 0;
  file_layout = 1;
  file_clock = 1773400;
  file_hz = 50;
  return 0;
}

#else
static int load_zx(const uint8_t *d, int size, const char *ext) {
  zx_song s;
  if (zx_load(d, size, ext, &s) != 0) { err = "This file is not a ZX Spectrum module, or it is damaged"; return -1; }
  frames = s.frames;
  n_frames = s.n_frames;
  loop_frame = s.loop;
  file_ym = 0;
  file_layout = 1;
  file_clock = 1773400;
  file_hz = s.hz;
  zx_format = s.format;
  snprintf(title, sizeof title, "%s", s.title);
  snprintf(artist, sizeof artist, "%s", s.artist);
  snprintf(tracker, sizeof tracker, "%s", s.tracker);
  snprintf(comment, sizeof comment, "%s", s.comment);
  return 0;
}
#endif

int eng_open(const uint8_t *data, int size, const char *ext, int sample_rate) {
  eng_close();
  muted = 0;
  rate = sample_rate > 0 ? sample_rate : 48000;
  title[0] = artist[0] = from[0] = tracker[0] = comment[0] = 0;
  year = 0;
  kind = K_PSG;
  len_known = 1;
  int r;
#ifdef WITH_ZXTUNE
  kind = K_ZX;
  r = load_zx(data, size, ext);
#else
  if (size >= 4 && !memcmp(data, "PSG\x1a", 4)) r = load_psg(data, size);
  else if (size >= 4 && !memcmp(data, "FXSM", 4)) { kind = K_FXM; r = load_fxm(data, size); }
  else if (ext && !strcmp(ext, "psg")) { err = "Not a PSG file"; r = -1; }
  else if (ext && !strcmp(ext, "fxm")) { err = "Not an FXM file"; r = -1; }
  else { kind = K_VTX; r = load_vtx(data, size); }
#endif
  if (r != 0 || setup() != 0) {
    if (r == 0) err = "This file cannot be played";
    eng_close();
    return -1;
  }
  return 0;
}

int eng_subsong_count(void) { return frames ? 1 : 0; }

int eng_start(int sub) {
  (void)sub;
  if (!frames) return -1;
  return setup();
}

int eng_render(float *out, int frames_wanted) {
  if (!frames || ended) return 0;
  double step = (double)rate / player_hz;
  int i = 0;
  for (; i < frames_wanted; i++) {
    if (tick_left <= 0) {
      if (pos >= n_frames) { ended = 1; break; }
      tick();
      tick_left += step;
    }
    ayumi_process(&ay);
    ayumi_remove_dc(&ay);
    out[i * 2] = (float)(GAIN * ay.left);
    out[i * 2 + 1] = (float)(GAIN * ay.right);
    tick_left -= 1;
  }
  return i;
}

double eng_duration(void) { return frames && len_known ? (double)n_frames / player_hz : 0; }

int eng_seek(double seconds) {
  if (!frames || setup() != 0) return -1;
  long target = (long)(seconds * player_hz);
  if (target >= n_frames) { ended = 1; return 0; }
  /* Registers hold until written: replay the frames before the target without sound */
  while (pos < target) tick();
  return 0;
}

static void json_str(const char *key, const char *src) {
  char v[512];
  int n = 0;
  for (int i = 0; src[i] && n < (int)sizeof v - 8; i++) {
    unsigned char c = (unsigned char)src[i];
    if (c == '"' || c == '\\') { v[n++] = '\\'; v[n++] = c; }
    else if (c >= 0x20 && c < 0x7f) v[n++] = c;
#ifdef WITH_ZXTUNE
    else if (c >= 0x80) v[n++] = c;   /* UTF-8 from ZXTune */
#endif
  }
  while (n && v[n - 1] == ' ') n--;
  v[n] = 0;
  if (!n) return;
  size_t o = strlen(info);
  snprintf(info + o, sizeof info - o, ",\"%s\":\"%s\"", key, v);
}

const char *eng_info(void) {
  const char *format = kind == K_VTX ? "VTX (AY register dump)" : kind == K_FXM ? "Fuxoft AY Language (FXM)" : "PSG (AY register dump)";
#ifdef WITH_ZXTUNE
  format = zx_format;
#endif
  snprintf(info, sizeof info, "{\"system\":\"ZX Spectrum\",\"ay\":1,\"chip\":\"%s\",\"channels\":3,\"format\":\"%s\"",
           chip_ym() ? "Yamaha YM2149" : "AY-3-8912", format);
  if (frames) {
    json_str("title", title);
    json_str("artist", artist);
    char c[512] = "";
    if (from[0]) snprintf(c, sizeof c, "%s", from);
    if (tracker[0]) snprintf(c + strlen(c), sizeof c - strlen(c), "%s%s", c[0] ? ", " : "", tracker);
    if (comment[0]) snprintf(c + strlen(c), sizeof c - strlen(c), "%s%s", c[0] ? ", " : "", comment);
    json_str("comment", c);
    if (year > 0) {
      char y[8];
      snprintf(y, sizeof y, "%d", year);
      json_str("copyright", y);
    }
  }
  strncat(info, "}", sizeof info - strlen(info) - 1);
  return info;
}

const char *eng_error(void) { return err; }

EMSCRIPTEN_KEEPALIVE int eng_set_option(int key, double value) {
  int v = (int)value;
  switch (key) {
    case 1: if (v == opt_chip || v < 0 || v > 2) return 0; opt_chip = v; return frames ? 1 : 0;
    case 2: if (v == opt_layout || v < 0 || v > 4) return 0; opt_layout = v; if (frames) apply_pans(); return 0;
    case 3: if (v == opt_clock || v < 0 || v > 3) return 0; opt_clock = v; return frames ? 1 : 0;
    case 4: if (v == opt_rate || v < 0 || v > 2) return 0; opt_rate = v; return frames ? 1 : 0;
  }
  return 0;
}

/* Chip, clock and rate are set when the emulation starts: start again (the app seeks back) */
EMSCRIPTEN_KEEPALIVE int eng_reconfigure(void) { return frames ? setup() : -1; }

/* AY view: the registers of the chip (see ay_regs.h) */
EMSCRIPTEN_KEEPALIVE int eng_ay_regs(uint8_t *out) {
  if (!frames) return 0;
  ay_snap_put(out, last, shape, ay.envelope, chip_ym() ? AY_YM : 0, (uint32_t)chip_clock());
  return 1;
}

/* Channel 0-2 off (on = 1) or back on; every file starts with all channels on */
EMSCRIPTEN_KEEPALIVE void eng_mute(int chip, int ch, int on) {
  if (chip != 0 || ch < 0 || ch > 2) return;
  if (on) muted |= 1 << ch;
  else muted &= ~(1 << ch);
  if (frames) apply_regs(0);
}

void eng_close(void) {
  free(frames);
  frames = NULL;
  n_frames = 0;
  ended = 0;
}
