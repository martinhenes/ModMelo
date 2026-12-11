/* psgplay engine: Atari ST SNDH files via PSG play by Fredrik Noring (GPL-2.0),
   github.com/frno7/psgplay. Emulates a 68000 + YM2149 + MFP + STE DMA sound. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "engine.h"
#include "ice/ice.h"
#include "psgplay/psgplay.h"
#include "psgplay/sndh.h"
#include "psgplay/stereo.h"
#include "psgplay/digital.h"
#include "internal/psgplay.h"   /* the machine's YM2149, for the AY view */
#include "ay_regs.h"

#define MAX_SUBTUNES 256
#define SEEK_LIMIT_SECONDS 1200.0 /* render-and-discard bound */

static struct psgplay *pp = NULL;
static uint8_t *sndh = NULL;    /* depacked SNDH */
static size_t sndh_size = 0;
static int rate = 48000;
static int subtunes = 1;
static int cur = 0;             /* 0-based */
static double duration = 0;
static int ended = 0;
static struct psgplay_stereo *tmp = NULL;
static int tmp_cap = 0;
static char info[8192];
static const char *err = "";
static char errbuf[256];
/* Options: 1 mix of the three YM2149 channels: 0 measured Atari ST DAC (mono, psgplay's
   default), 1 linear mono, 2 stereo A left / B centre / C right, 3 wide stereo */
static int opt_mix = 0;
static struct psgplay_psg_stereo_balance balance;

/* AY view: channels switched off (bits A, B, C). The mix gets a copy of psgplay's
   digital samples with the levels of those channels at 0. */
static int muted = 0;
static psgplay_digital_to_stereo_cb mix_cb = NULL;
static void *mix_arg = NULL;
static struct psgplay_digital *dig = NULL;
static size_t dig_cap = 0;

static void muted_mix(struct psgplay *p, struct psgplay_stereo *stereo,
                      const struct psgplay_digital *digital, size_t count, void *arg) {
  (void)arg;
  if (!muted) { mix_cb(p, stereo, digital, count, mix_arg); return; }
  if (count > dig_cap) {
    struct psgplay_digital *n = realloc(dig, count * sizeof *dig);
    if (!n) { mix_cb(p, stereo, digital, count, mix_arg); return; }
    dig = n;
    dig_cap = count;
  }
  memcpy(dig, digital, count * sizeof *dig);
  for (size_t i = 0; i < count; i++) {
    if (muted & 1) dig[i].psg.lva.u8 = 0;
    if (muted & 2) dig[i].psg.lvb.u8 = 0;
    if (muted & 4) dig[i].psg.lvc.u8 = 0;
  }
  mix_cb(p, stereo, dig, count, mix_arg);
}

static void apply_mix(void) {
  if (!pp) return;
  mix_arg = NULL;
  if (opt_mix == 1) mix_cb = psgplay_digital_to_stereo_linear;
  else if (opt_mix >= 2) {
    float w = opt_mix == 3 ? 1.0f : 0.5f;
    balance.a = -w; balance.b = 0; balance.c = w;
    mix_cb = psgplay_digital_to_stereo_balance;
    mix_arg = &balance;
  } else mix_cb = psgplay_digital_to_stereo_empiric;
  psgplay_digital_to_stereo_callback(pp, muted_mix, NULL);
}
/* DC blocker: psgplay's YM2149 DAC output is unipolar (silence sits far below 0). */
static float dc_x[2], dc_y[2], dc_r = 0.9995f;
static int dc_primed = 0;

static double subtune_duration(int sub) {
  float t = 0;
  if (sndh_tag_subtune_time(&t, sub + 1, sndh, sndh_size) && t > 0) return t;
  return 0;
}

static int restart(void) {
  if (pp) psgplay_free(pp);
  pp = psgplay_init(sndh, sndh_size, cur + 1, rate);
  if (!pp) { err = "psgplay failed to initialise the SNDH tune"; return -1; }
  duration = subtune_duration(cur);
  if (duration > 0) psgplay_stop_at_time(pp, (float)duration); /* fades out and ends */
  apply_mix();
  ended = 0;
  dc_primed = 0;
  return 0;
}

int eng_open(const uint8_t *data, int size, const char *ext, int sample_rate) {
  (void)ext;
  eng_close();
  muted = 0;   /* every file starts with all channels on */
  rate = sample_rate > 0 ? sample_rate : 48000;
  dc_r = 1.0f - 2.0f * 3.14159265f * 5.0f / rate; /* ~5 Hz high-pass */
  if (ice_identify(data, size)) {
    size_t s = ice_decrunched_size(data, size);
    if (s == 0 || s > 64u << 20) { err = "Invalid ICE! packed data"; return -1; }
    sndh = malloc(s);
    if (!sndh) { err = "Out of memory"; return -1; }
    if (ice_decrunch(sndh, data, size) == -1) {
      err = "ICE! decrunch failed";
      free(sndh); sndh = NULL;
      return -1;
    }
    sndh_size = s;
  } else {
    sndh = malloc(size);
    if (!sndh) { err = "Out of memory"; return -1; }
    memcpy(sndh, data, size);
    sndh_size = size;
  }
  if (!sndh_identify(sndh, sndh_size)) {
    err = "Not an SNDH file";
    free(sndh); sndh = NULL; sndh_size = 0;
    return -1;
  }
  int n = 1;
  if (!sndh_tag_subtune_count(&n, sndh, sndh_size) || n < 1) n = 1;
  if (n > MAX_SUBTUNES) n = MAX_SUBTUNES;
  subtunes = n;
  int def = 1;
  if (!sndh_tag_default_subtune(&def, sndh, sndh_size) || def < 1 || def > subtunes) def = 1;
  cur = def - 1;
  if (restart() != 0) {
    snprintf(errbuf, sizeof errbuf, "%s", err);
    err = errbuf;
    free(sndh); sndh = NULL; sndh_size = 0;
    return -1;
  }
  return 0;
}

int eng_subsong_count(void) { return sndh ? subtunes : 0; }

int eng_start(int sub) {
  if (!sndh) return -1;
  if (sub < 0 || sub >= subtunes) sub = 0;
  cur = sub;
  return restart();
}

int eng_render(float *out, int frames) {
  if (!pp || ended) return 0;
  if (frames > tmp_cap) {
    free(tmp);
    tmp_cap = frames;
    tmp = malloc(sizeof(*tmp) * tmp_cap);
  }
  ssize_t r = psgplay_read_stereo(pp, tmp, frames);
  if (r <= 0) { ended = 1; return 0; }
  if (!dc_primed) {
    dc_x[0] = tmp[0].left / 32768.0f; dc_x[1] = tmp[0].right / 32768.0f;
    dc_y[0] = dc_y[1] = 0;
    dc_primed = 1;
  }
  for (ssize_t i = 0; i < r; i++) {
    float l = tmp[i].left / 32768.0f, rr = tmp[i].right / 32768.0f;
    dc_y[0] = l - dc_x[0] + dc_r * dc_y[0]; dc_x[0] = l;
    dc_y[1] = rr - dc_x[1] + dc_r * dc_y[1]; dc_x[1] = rr;
    out[i * 2] = dc_y[0];
    out[i * 2 + 1] = dc_y[1];
  }
  if (r < frames) ended = 1;
  return (int)r;
}

double eng_duration(void) { return duration; }

int eng_seek(double seconds) {
  if (!sndh) return -1;
  if (restart() != 0) return -1;
  if (seconds <= 0) return 0;
  if (seconds > SEEK_LIMIT_SECONDS) seconds = SEEK_LIMIT_SECONDS;
  if (duration > 0 && seconds >= duration) { ended = 1; return 0; }
  long left = (long)(seconds * rate);
  while (left > 0) {
    size_t n = left > 8192 ? 8192 : (size_t)left;
    ssize_t r = psgplay_read_stereo(pp, NULL, n); /* NULL buffer = discard */
    if (r <= 0) { ended = 1; break; }
    left -= r;
  }
  return 0;
}

/* Append s as JSON string contents; keeps valid UTF-8 (psgplay converts the Atari
   charset to UTF-8), replaces invalid bytes with '?'. */
static void json_str(char *dst, size_t cap, const char *s) {
  size_t o = strlen(dst);
  const unsigned char *p = (const unsigned char *)s;
  while (*p && o + 8 < cap) {
    unsigned char c = *p;
    if (c == '"' || c == '\\') { dst[o++] = '\\'; dst[o++] = c; p++; }
    else if (c < 0x20) { o += snprintf(dst + o, cap - o, "\\u%04x", c); p++; }
    else if (c < 0x80) { dst[o++] = c; p++; }
    else {
      int len = (c & 0xe0) == 0xc0 ? 2 : (c & 0xf0) == 0xe0 ? 3 : (c & 0xf8) == 0xf0 ? 4 : 0;
      int ok = len > 0;
      for (int i = 1; ok && i < len; i++) if ((p[i] & 0xc0) != 0x80) ok = 0;
      if (ok) { memcpy(dst + o, p, len); o += len; p += len; }
      else { dst[o++] = '?'; p++; }
    }
  }
  dst[o] = 0;
}

static void json_field(const char *key, const char *val) {
  size_t o = strlen(info);
  snprintf(info + o, sizeof info - o, "%s\"%s\":\"", o > 1 ? "," : "", key);
  json_str(info, sizeof info - 4, val ? val : "");
  strcat(info, "\"");
}

/* Text of the first tag with this name (RIPP, CONV, ...). */
static void tag_text(const char *name, char *buf, size_t len) {
  buf[0] = 0;
  sndh_for_each_tag (sndh, sndh_size)
    if (strcmp(sndh_tag_name, name) == 0) {
      snprintf(buf, len, "%s", sndh_tag_text);
      return;
    }
}

const char *eng_info(void) {
  if (!sndh) return "{}";
  char title[256] = "", composer[256] = "", year[64] = "", ripp[128], conv[128], comment[300] = "";
  sndh_tag_title(title, sizeof title, sndh, sndh_size);
  sndh_tag_composer(composer, sizeof composer, sndh, sndh_size);
  sndh_tag_year(year, sizeof year, sndh, sndh_size);
  tag_text("RIPP", ripp, sizeof ripp);
  tag_text("CONV", conv, sizeof conv);
  if (ripp[0] && conv[0]) snprintf(comment, sizeof comment, "Ripped by %s, converted by %s", ripp, conv);
  else if (ripp[0]) snprintf(comment, sizeof comment, "Ripped by %s", ripp);
  else if (conv[0]) snprintf(comment, sizeof comment, "Converted by %s", conv);
  struct sndh_timer timer;
  char tbuf[32] = "";
  if (sndh_tag_timer(&timer, sndh, sndh_size)) {
    if (timer.type == SNDH_TIMER_V) snprintf(tbuf, sizeof tbuf, "VBL %d Hz", timer.frequency);
    else snprintf(tbuf, sizeof tbuf, "Timer %c %d Hz", (char)timer.type, timer.frequency);
  }

  strcpy(info, "{");
  json_field("title", title);
  json_field("artist", composer);
  json_field("copyright", year);
  json_field("year", year);
  json_field("comment", comment);
  json_field("format", "SNDH");
  json_field("system", "Atari ST");
  json_field("chip", "Yamaha YM2149");
  strcat(info, ",\"ay\":1");
  if (tbuf[0]) json_field("timer", tbuf);
  strcat(info, ",\"channels\":3,\"subsongNames\":[");
  int any = 0;
  char name[128];
  for (int i = 0; i < subtunes; i++)
    if (sndh_tag_subtune_name(name, sizeof name, i + 1, sndh, sndh_size) && name[0]) { any = 1; break; }
  if (any) {
    for (int i = 0; i < subtunes && strlen(info) + 200 < sizeof info; i++) {
      name[0] = 0;
      sndh_tag_subtune_name(name, sizeof name, i + 1, sndh, sndh_size);
      strcat(info, i ? ",\"" : "\"");
      json_str(info, sizeof info - 4, name);
      strcat(info, "\"");
    }
  }
  strcat(info, "]}");
  return info;
}

const char *eng_error(void) { return err; }

void eng_close(void) {
  if (pp) psgplay_free(pp);
  pp = NULL;
  free(sndh); sndh = NULL; sndh_size = 0;
  free(tmp); tmp = NULL; tmp_cap = 0;
  free(dig); dig = NULL; dig_cap = 0;
  subtunes = 1; cur = 0; duration = 0; ended = 0;
}

EMSCRIPTEN_KEEPALIVE int eng_set_option(int key, double value) {
  int v = (int)value;
  if (key != 1 || v == opt_mix || v < 0 || v > 3) return 0;
  opt_mix = v;
  apply_mix();
  return 0;
}

/* AY view: the registers of the Atari ST's YM2149 (see ay_regs.h) */
EMSCRIPTEN_KEEPALIVE int eng_ay_regs(uint8_t *out) {
  if (!pp) return 0;
  const struct cf2149_module *m = &pp->machine.psg.cf2149;
  const uint8_t *r = m->state.regs.u8;
  int shape = r[13] & 15;
  ay_snap_put(out, r, shape, ay_env_level(shape, (int)m->state.env.wave), AY_YM, 2000000);
  return 1;
}

/* Channel 0-2 off/on; kept for the next subsongs */
EMSCRIPTEN_KEEPALIVE void eng_mute(int chip, int ch, int on) {
  if (chip != 0 || ch < 0 || ch > 2) return;
  if (on) muted |= 1 << ch;
  else muted &= ~(1 << ch);
}
