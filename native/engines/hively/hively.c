/* HivelyTracker / AHX engine (replayer from github.com/pete-gordon/hivelytracker, BSD-3). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "engine.h"
#include "types.h"
#include "replay.h"

void hvl_play_irq(struct hvl_tune *ht);

static struct hvl_tune *tune = NULL;
static uint8 *filebuf = NULL;
static uint32 filelen = 0;
static int rate = 48000;
static int16 *frame = NULL;      /* one replayer frame, interleaved int16 */
static int frame_len = 0, frame_pos = 0, frame_samples = 0;
static double duration = 0;
static long long played = 0;
static int ended = 0;
static char info[1024];
static const char *err = "";
static int is_ahx = 0;
/* Options: 1 stereo separation step 0..4 (0 = centre/mono .. 4 = hard left/right, the
   replayer's "defstereo") */
static int opt_stereo = 0;
/* 90: play on over the end, from the song's own restart position (repeat one) */
#define OPT_LOOP 90
static int looping = 0;

static struct hvl_tune *load_copy(void) {
  /* hvl_reset parses a buffer; it frees it when freeit is TRUE, so hand it a copy */
  uint8 *copy = malloc(filelen);
  memcpy(copy, filebuf, filelen);
  return hvl_reset(copy, filelen, opt_stereo, rate, TRUE);
}

static double measure(int sub) {
  struct hvl_tune *t = load_copy();
  if (!t) return 0;
  hvl_InitSubsong(t, sub);
  long frames = 0, limit = 50L * 60 * 30 * t->ht_SpeedMultiplier;
  while (!t->ht_SongEndReached && frames < limit) { hvl_play_irq(t); frames++; }
  double d = t->ht_SongEndReached ? (double)frames / (50.0 * t->ht_SpeedMultiplier) : 0;
  hvl_FreeTune(t);
  return d;
}

int eng_open(const uint8_t *data, int size, const char *ext, int sample_rate) {
  eng_close();
  static int inited = 0;
  if (!inited) { hvl_InitReplayer(); inited = 1; }
  rate = sample_rate;
  is_ahx = ext && strcmp(ext, "ahx") == 0;
  filelen = size;
  filebuf = malloc(size);
  memcpy(filebuf, data, size);
  tune = load_copy();
  if (!tune) { err = "Not a HivelyTracker or AHX module"; return -1; }
  return eng_start(0);
}

int eng_subsong_count(void) { return tune ? tune->ht_SubsongNr + 1 : 0; }

int eng_start(int sub) {
  if (!tune) return -1;
  if (sub < 0 || sub > tune->ht_SubsongNr) sub = 0;
  hvl_InitSubsong(tune, sub);
  frame_samples = rate / 50 / tune->ht_SpeedMultiplier * tune->ht_SpeedMultiplier;
  free(frame);
  frame = calloc(frame_samples * 2, sizeof(int16));
  frame_len = frame_pos = 0;
  played = 0;
  ended = 0;
  duration = measure(sub);
  return 0;
}

int eng_render(float *out, int frames) {
  if (!tune || ended) return 0;
  int done = 0;
  while (done < frames) {
    if (frame_pos >= frame_len) {
      if (tune->ht_SongEndReached && duration > 0) {
        if (!looping) { ended = 1; break; }
        tune->ht_SongEndReached = 0;
      }
      hvl_DecodeFrame(tune, (int8 *)frame, (int8 *)(frame + 1), 4);
      frame_len = frame_samples;
      frame_pos = 0;
    }
    int n = frame_len - frame_pos;
    if (n > frames - done) n = frames - done;
    for (int i = 0; i < n; i++) {
      out[(done + i) * 2] = frame[(frame_pos + i) * 2] / 32768.0f;
      out[(done + i) * 2 + 1] = frame[(frame_pos + i) * 2 + 1] / 32768.0f;
    }
    frame_pos += n;
    done += n;
  }
  played += done;
  return done;
}

double eng_duration(void) { return duration; }

int eng_seek(double seconds) {
  if (!tune) return -1;
  hvl_InitSubsong(tune, tune->ht_SongNum);
  long target = (long)(seconds * 50 * tune->ht_SpeedMultiplier);
  for (long i = 0; i < target && !tune->ht_SongEndReached; i++) hvl_play_irq(tune);
  frame_len = frame_pos = 0;
  played = (long long)(seconds * rate);
  ended = 0;
  return 0;
}

static void json_str(char *dst, size_t cap, const char *s) {
  size_t o = strlen(dst);
  for (; *s && o + 7 < cap; s++) {
    unsigned char c = *s;
    if (c == '"' || c == '\\') { dst[o++] = '\\'; dst[o++] = c; }
    else if (c < 0x20) { o += snprintf(dst + o, cap - o, "\\u%04x", c); }
    else if (c >= 0x80) { dst[o++] = '?'; } /* names are Latin-1 Amiga text */
    else dst[o++] = c;
  }
  dst[o] = 0;
}

const char *eng_info(void) {
  if (!tune) return "{}";
  strcpy(info, "{\"title\":\"");
  json_str(info, sizeof info, tune->ht_Name);
  size_t o = strlen(info);
  snprintf(info + o, sizeof info - o,
    "\",\"format\":\"%s\",\"system\":\"Amiga\",\"chip\":\"Paula (software synth)\",\"channels\":%d,\"positions\":%d}",
    is_ahx ? "AHX" : "HivelyTracker", tune->ht_Channels, tune->ht_PositionNr);
  return info;
}

const char *eng_error(void) { return err; }

void eng_close(void) {
  if (tune) hvl_FreeTune(tune);
  tune = NULL;
  free(filebuf); filebuf = NULL;
  free(frame); frame = NULL;
  frame_len = frame_pos = 0;
}

EMSCRIPTEN_KEEPALIVE int eng_set_option(int key, double value) {
  int v = (int)value;
  if (key == OPT_LOOP) { looping = v != 0; return 2; }
  if (key != 1 || v == opt_stereo || v < 0 || v > 4) return 0;
  opt_stereo = v;
  return tune ? 1 : 0;
}

/* The separation is read when the tune loads: load it again, same subsong (the app seeks back) */
EMSCRIPTEN_KEEPALIVE int eng_reconfigure(void) {
  if (!tune) return -1;
  int sub = tune->ht_SongNum;
  hvl_FreeTune(tune);
  tune = load_copy();
  if (!tune) { err = "Not a HivelyTracker or AHX module"; return -1; }
  return eng_start(sub);
}
