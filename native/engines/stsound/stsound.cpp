/* StSound engine: Atari ST YM files (YM2..YM6, MIX, YMT), Arnaud Carre's StSoundLibrary (BSD-2). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "engine.h"
#include "ay_regs.h"
#include "StSoundLibrary.h"
/* The AY view reads the player's chip and frame data: their members are private */
#define private public
#include "YmMusic.h"
#undef private

static YMMUSIC *mus = NULL;
static uint8_t *filebuf = NULL;
static int filelen = 0;
static int rate = 48000;
static int ended = 0;
static double duration = 0;
static ymsample *mono = NULL;
static int mono_cap = 0;
static char info[2048];
static const char *err = "";
/* Options: 1 StSound's low-pass filter (on by default in the library) */
static double opt_lowpass = 1;
/* AY view: channels switched off (bits A, B, C) and the song's frames as loaded */
static int muted = 0;
static uint8_t *frames_orig = NULL;
static long frames_len = 0;

static CYmMusic *player(void) { return (CYmMusic *)mus; }

/* Register-frame songs (YM2..YM6) have the AY registers; MIX and YM tracker songs do not */
static int has_regs(void) {
  CYmMusic *p = player();
  return p && p->pDataStream && p->songType >= YM_V2 && p->songType < YM_VMAX && p->streamInc >= 14;
}

/* A muted channel: its volume, envelope and effects (digidrum, SID voice) taken out of
   every frame of a copy of the song as it was loaded */
static void apply_mutes(void) {
  if (!has_regs()) return;
  CYmMusic *p = player();
  long len = (long)p->nbFrame * p->streamInc;
  if (!frames_orig) {
    if (!muted) return;
    frames_orig = (uint8_t *)malloc(len);
    if (!frames_orig) return;
    memcpy(frames_orig, p->pDataStream, len);
    frames_len = len;
  }
  if (frames_len != len) return;
  memcpy(p->pDataStream, frames_orig, len);
  if (!muted) return;
  int v5 = p->songType >= YM_V5;
  for (long f = 0; f < len; f += p->streamInc) {
    uint8_t *r = p->pDataStream + f;
    for (int ch = 0; ch < 3; ch++) {
      if (!(muted >> ch & 1)) continue;
      r[8 + ch] &= 0xe0;
      if (v5) {
        if (((r[1] >> 4) & 3) == ch + 1) r[1] &= 0x0f;
        if (((r[3] >> 4) & 3) == ch + 1) r[3] &= 0x0f;
      }
      if (ch == 2 && p->songType == YM_V2) r[10] = 0; /* MADMAX digidrum on channel C */
    }
  }
}

/* Option 90: play on over the end, from the loop frame of the file (repeat one) */
static int looping = 0;

/* (Re)create the player from the stored file; StSound keeps pointers into the block, so pass a copy. */
static int load(void) {
  if (mus) ymMusicDestroy(mus);
  mus = ymMusicCreateWithRate(rate);
  if (!mus) { err = "Out of memory"; return -1; }
  if (!ymMusicLoadMemory(mus, filebuf, (ymu32)filelen)) {
    const char *e = ymMusicGetLastError(mus);
    static char ebuf[256];
    snprintf(ebuf, sizeof ebuf, "Not a YM file%s%s", e ? ": " : "", e ? e : "");
    err = ebuf;
    ymMusicDestroy(mus);
    mus = NULL;
    return -1;
  }
  ymMusicSetLoopMode(mus, looping ? YMTRUE : YMFALSE);
  ymMusicSetLowpassFiler(mus, opt_lowpass != 0 ? YMTRUE : YMFALSE);
  ymMusicPlay(mus);
  ended = 0;
  free(frames_orig);   /* a new copy of the frames: keep the mutes */
  frames_orig = NULL;
  apply_mutes();
  return 0;
}

extern "C" int eng_open(const uint8_t *data, int size, const char *ext, int sample_rate) {
  eng_close();
  muted = 0;   /* every file starts with all channels on */
  rate = sample_rate > 0 ? sample_rate : 48000;
  filelen = size;
  filebuf = (uint8_t *)malloc(size);
  if (!filebuf) { err = "Out of memory"; return -1; }
  memcpy(filebuf, data, size);
  if (load() != 0) { free(filebuf); filebuf = NULL; return -1; }
  ymMusicInfo_t mi;
  ymMusicGetInfo(mus, &mi);
  duration = mi.musicTimeInMs / 1000.0;
  return 0;
}

extern "C" int eng_subsong_count(void) { return mus ? 1 : 0; }

extern "C" int eng_start(int sub) {
  (void)sub;
  if (!filebuf) return -1;
  return load();
}

extern "C" int eng_render(float *out, int frames) {
  if (!mus || ended) return 0;
  if (frames > mono_cap) {
    free(mono);
    mono_cap = frames;
    mono = (ymsample *)malloc(sizeof(ymsample) * mono_cap);
  }
  /* Render in chunks of at most one 50 Hz frame so the end is detected close to the real end. */
  int chunk = rate / 50, done = 0;
  while (done < frames) {
    if (ymMusicIsOver(mus)) { ended = 1; break; }
    int n = frames - done < chunk ? frames - done : chunk;
    if (!ymMusicCompute(mus, mono + done, n)) { ended = 1; break; }
    done += n;
  }
  for (int i = 0; i < done; i++) {
    float v = mono[i] / 32768.0f;
    out[i * 2] = v;
    out[i * 2 + 1] = v;
  }
  return done;
}

extern "C" double eng_duration(void) { return duration; }

extern "C" int eng_seek(double seconds) {
  if (!mus) return -1;
  if (seconds < 0) seconds = 0;
  if (load() != 0) return -1;
  ymu32 ms = (ymu32)(seconds * 1000.0);
  if (ms == 0) return 0;
  if (ymMusicIsSeekable(mus)) {
    if (duration > 0 && seconds >= duration) { ended = 1; return 0; }
    ymMusicSeek(mus, ms);
    return 0;
  }
  /* Not seekable: render and discard (bounded to 30 minutes). */
  double target = seconds < 1800 ? seconds : 1800;
  long left = (long)(target * rate);
  ymsample tmp[4096];
  while (left > 0 && !ymMusicIsOver(mus)) {
    int n = left > 4096 ? 4096 : (int)left;
    ymMusicCompute(mus, tmp, n);
    left -= n;
  }
  if (ymMusicIsOver(mus)) ended = 1;
  return 0;
}

static void json_str(char *dst, size_t cap, const char *s) {
  size_t o = strlen(dst);
  if (!s) return;
  for (; *s && o + 8 < cap; s++) {
    unsigned char c = *s;
    if (c == '"' || c == '\\') { dst[o++] = '\\'; dst[o++] = c; }
    else if (c < 0x20) { o += snprintf(dst + o, cap - o, "\\u%04x", c); }
    else if (c >= 0x80) { dst[o++] = '?'; } /* Atari ST charset, not UTF-8 */
    else dst[o++] = c;
  }
  dst[o] = 0;
}

static void json_field(const char *key, const char *val, int first) {
  size_t o = strlen(info);
  snprintf(info + o, sizeof info - o, "%s\"%s\":\"", first ? "" : ",", key);
  json_str(info, sizeof info - 2, val);
  strcat(info, "\"");
}

extern "C" const char *eng_info(void) {
  if (!mus) return "{}";
  ymMusicInfo_t mi;
  ymMusicGetInfo(mus, &mi);
  /* "YM 6" -> "YM6", "YM 3b (loop)" -> "YM3b (loop)" */
  char fmt[64] = "";
  const char *t = mi.pSongType ? mi.pSongType : "YM";
  if (!strncmp(t, "YM ", 3)) snprintf(fmt, sizeof fmt, "YM%s", t + 3);
  else snprintf(fmt, sizeof fmt, "%s", t);
  const char *author = mi.pSongAuthor && strcmp(mi.pSongAuthor, "Unknown") ? mi.pSongAuthor : "";
  const char *title = mi.pSongName && strcmp(mi.pSongName, "Unknown") ? mi.pSongName : "";
  strcpy(info, "{");
  json_field("title", title, 1);
  json_field("artist", author, 0);
  json_field("copyright", "", 0);
  json_field("comment", mi.pSongComment, 0);
  json_field("format", fmt, 0);
  json_field("player", mi.pSongPlayer, 0);
  size_t o = strlen(info);
  snprintf(info + o, sizeof info - o,
    ",\"system\":\"Atari ST\",\"ay\":%d,\"chip\":\"Yamaha YM2149\",\"channels\":3,\"subsongNames\":[]}", has_regs());
  return info;
}

extern "C" const char *eng_error(void) { return err; }

extern "C" void eng_close(void) {
  if (mus) ymMusicDestroy(mus);
  mus = NULL;
  free(filebuf); filebuf = NULL;
  filelen = 0;
  free(mono); mono = NULL; mono_cap = 0;
  free(frames_orig); frames_orig = NULL; frames_len = 0;
  duration = 0;
  ended = 0;
}

extern "C" EMSCRIPTEN_KEEPALIVE int eng_set_option(int key, double value) {
  if (key == 90) {
    looping = value != 0;
    if (mus) ymMusicSetLoopMode(mus, looping ? YMTRUE : YMFALSE);
    return 2;
  }
  if (key != 1 || opt_lowpass == value) return 0;
  opt_lowpass = value;
  if (mus) ymMusicSetLowpassFiler(mus, opt_lowpass != 0 ? YMTRUE : YMFALSE);
  return 0;
}

/* AY view: the registers of the chip (see ay_regs.h) */
extern "C" EMSCRIPTEN_KEEPALIVE int eng_ay_regs(uint8_t *out) {
  if (!has_regs()) return 0;
  CYm2149Ex &c = player()->ymChip;
  uint8_t r[14];
  for (int i = 0; i < 14; i++) r[i] = (uint8_t)c.registers[i];
  int e = c.envData[c.envShape & 15][c.envPhase & 1][(c.envPos >> 27) & 31]; /* 0..15 */
  ay_snap_put(out, r, c.registers[13], e * 2 + (e ? 1 : 0), AY_YM, c.internalClock);
  return 1;
}

/* Channel 0-2 off/on (from the next frame); kept for the next subsongs */
extern "C" EMSCRIPTEN_KEEPALIVE void eng_mute(int chip, int ch, int on) {
  if (chip != 0 || ch < 0 || ch > 2) return;
  if (on) muted |= 1 << ch;
  else muted &= ~(1 << ch);
  apply_mutes();
}
