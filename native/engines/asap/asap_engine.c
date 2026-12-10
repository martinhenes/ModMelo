/* ASAP engine: Atari 8-bit music (SAP incl. type D digimusic, CMC, MPT, RMT, TMC, ...),
   Piotr Fusik's ASAP (GPL-2+), the reference player for these formats. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "engine.h"
#include "asap.h"

static ASAP *asap = NULL;
static const ASAPInfo *ai = NULL;
static int rate = 44100;
static int cur = 0;
static int ended = 0;
static double duration = 0;
static int16_t *pcm = NULL;
static int pcm_cap = 0;
static char info[4096];
static const char *err = "";
/* Options: 1 end the song after this many seconds of silence (0 = off) */
static double opt_silence = 0;

static int start_song(int sub) {
  ASAP_DetectSilence(asap, (int)opt_silence);
  /* -1: the song's own length (or endless, the app then applies its limit) */
  if (!ASAP_PlaySong(asap, sub, -1)) { err = "This subsong cannot be played"; return -1; }
  cur = sub;
  int ms = ASAPInfo_GetDuration(ai, sub);
  duration = ms > 0 ? ms / 1000.0 : 0;
  ended = 0;
  return 0;
}

int eng_open(const uint8_t *data, int size, const char *ext, int sample_rate) {
  eng_close();
  rate = sample_rate > 0 ? sample_rate : 44100;
  asap = ASAP_New();
  if (!asap) { err = "Out of memory"; return -1; }
  ASAP_SetSampleRate(asap, rate);
  /* ASAP picks the format by the file name's extension */
  char name[32];
  snprintf(name, sizeof name, "song.%s", ext && *ext ? ext : "sap");
  if (!ASAP_Load(asap, name, data, size)) {
    err = "Not an Atari 8-bit music file ASAP can play";
    ASAP_Delete(asap);
    asap = NULL;
    return -1;
  }
  ai = ASAP_GetInfo(asap);
  int def = ASAPInfo_GetDefaultSong(ai);
  return start_song(def >= 0 ? def : 0);
}

int eng_subsong_count(void) { return asap ? ASAPInfo_GetSongs(ai) : 0; }

int eng_start(int sub) {
  if (!asap) return -1;
  if (sub < 0 || sub >= ASAPInfo_GetSongs(ai)) sub = 0;
  return start_song(sub);
}

int eng_render(float *out, int frames) {
  if (!asap || ended) return 0;
  if (frames > pcm_cap) {
    free(pcm);
    pcm_cap = frames;
    pcm = (int16_t *)malloc(sizeof(int16_t) * 2 * pcm_cap);
  }
  int stereo = ASAPInfo_GetChannels(ai) == 2;
  int bytes_per_frame = stereo ? 4 : 2;
  int got = ASAP_Generate(asap, (uint8_t *)pcm, frames * bytes_per_frame, ASAPSampleFormat_S16_L_E) / bytes_per_frame;
  if (got <= 0) { ended = 1; return 0; }
  if (stereo) {
    for (int i = 0; i < got * 2; i++) out[i] = pcm[i] / 32768.0f;
  } else {
    for (int i = got - 1; i >= 0; i--) { float v = pcm[i] / 32768.0f; out[i * 2] = v; out[i * 2 + 1] = v; }
  }
  if (got < frames) ended = 1;
  return got;
}

double eng_duration(void) { return duration; }

int eng_seek(double seconds) {
  if (!asap) return -1;
  if (seconds < 0) seconds = 0;
  if (duration > 0 && seconds >= duration) { ended = 1; return 0; }
  if (!ASAP_Seek(asap, (int)(seconds * 1000))) return -1;
  ended = 0;
  return 0;
}

static void json_str(const char *key, const char *s) {
  if (!s || !*s) return;
  size_t o = strlen(info);
  o += snprintf(info + o, sizeof info - o, ",\"%s\":\"", key);
  for (; *s && o + 8 < sizeof info; s++) {
    unsigned char c = *s;
    if (c == '"' || c == '\\') { info[o++] = '\\'; info[o++] = c; }
    else if (c < 0x20) continue;
    else info[o++] = c;   /* ASAP returns UTF-8 */
  }
  if (o + 2 < sizeof info) info[o++] = '"';
  info[o] = 0;
}

const char *eng_info(void) {
  snprintf(info, sizeof info, "{\"system\":\"Atari 8-bit\",\"chip\":\"POKEY\"");
  if (asap) {
    json_str("title", ASAPInfo_GetTitle(ai));
    json_str("artist", ASAPInfo_GetAuthor(ai));
    json_str("year", ASAPInfo_GetDate(ai));
    const char *ext = ASAPInfo_GetOriginalModuleExt(ai);
    const char *desc = ext ? ASAPInfo_GetExtDescription(ext) : NULL;
    json_str("format", desc ? desc : "Atari 8-bit SAP");
    size_t o = strlen(info);
    snprintf(info + o, sizeof info - o, ",\"channels\":%d,\"startSong\":%d}", ASAPInfo_GetChannels(ai) * 4, ASAPInfo_GetDefaultSong(ai));
  } else {
    strcat(info, "}");
  }
  return info;
}

const char *eng_error(void) { return err; }

EMSCRIPTEN_KEEPALIVE int eng_set_option(int key, double value) {
  if (key != 1 || opt_silence == value) return 0;
  opt_silence = value;
  return asap ? 1 : 0;
}

/* Restart the subsong with the options (the app seeks back) */
EMSCRIPTEN_KEEPALIVE int eng_reconfigure(void) { return asap ? start_song(cur) : -1; }

void eng_close(void) {
  if (asap) { ASAP_Delete(asap); asap = NULL; }
  ai = NULL;
  free(pcm); pcm = NULL; pcm_cap = 0;
  duration = 0; ended = 0; cur = 0;
}
