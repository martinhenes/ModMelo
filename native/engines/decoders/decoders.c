/*
 * "decoders" engine: several plain audio codecs behind one engine.h interface,
 * dispatching on the file extension.
 *
 *   mp1 / mp2 / mp3 / mpa  minimp3 (CC0)           MPEG-1/2/2.5 Layer I/II/III
 *   wv                     WavPack 5.9.0 (BSD)     int / float / DSD-as-PCM, hybrid lossy
 *   spx                    Speex 1.2.1 + libogg    nb / wb / uwb, mono / stereo
 *   qoa                    QOA (MIT)
 *
 * Every codec is a streaming "source" producing interleaved stereo float frames at
 * the file's native rate (multichannel is downmixed to stereo). A shared windowed-
 * sinc resampler converts them to the sample rate requested in eng_open.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <math.h>
#include "engine.h"

#define MINIMP3_IMPLEMENTATION
#define MINIMP3_FLOAT_OUTPUT
#define MINIMP3_NO_SIMD
#define MINIMP3_NO_STDIO
#include "minimp3_ex.h"

#include "wavpack.h"

#include <ogg/ogg.h>
#include <speex/speex.h>
#include <speex/speex_header.h>
#include <speex/speex_stereo.h>
#include <speex/speex_callbacks.h>

#define QOA_IMPLEMENTATION
#define QOA_NO_STDIO
#include "qoa.h"

enum { C_NONE, C_MPEG, C_WV, C_SPX, C_QOA };

#define CHUNK 4096          /* frames per source read */
#define MAXCH 32

/* ------------------------------------------------------------------ state */
static int codec = C_NONE;
static uint8_t *file = NULL;
static size_t file_len = 0;
static int out_rate = 48000, in_rate = 0;
static int64_t total_in = -1;          /* frames at native rate, -1 = unknown */
static const char *err = "";
static char errbuf[256];

static struct {
  char title[512], artist[512], album[512], year[64], format[64];
  int bits, channels, bitrate;
} meta;
static char *info_json = NULL;

/* downmix gains per source channel */
static float gainL[MAXCH], gainR[MAXCH];
static int src_channels = 2;

static void set_err(const char *e) { snprintf(errbuf, sizeof errbuf, "%s", e); err = errbuf; }

static void copy_str(char *dst, size_t cap, const char *s, size_t n) {
  if (n >= cap) n = cap - 1;
  memcpy(dst, s, n);
  dst[n] = 0;
}

/* ------------------------------------------------------- stereo downmix */
/* WAVEFORMATEXTENSIBLE speaker bits */
static int default_mask(int nch) {
  switch (nch) {
    case 1: return 0x4;
    case 2: return 0x3;
    case 3: return 0x7;
    case 4: return 0x33;
    case 5: return 0x37;
    case 6: return 0x3f;
    case 7: return 0x70f;
    case 8: return 0x63f;
    default: return 0x63f;
  }
}

static void setup_downmix(int nch, int mask) {
  src_channels = nch;
  memset(gainL, 0, sizeof gainL);
  memset(gainR, 0, sizeof gainR);
  if (nch == 1) { gainL[0] = gainR[0] = 1; return; }
  if (nch == 2) { gainL[0] = 1; gainR[1] = 1; return; }
  if (!mask) mask = default_mask(nch);
  const float h = 0.7071f;
  int bit = 0;
  for (int c = 0; c < nch && c < MAXCH; c++) {
    while (bit < 32 && !(mask & (1u << bit))) bit++;
    float l, r;
    if (bit >= 32) { l = r = 0.5f; }           /* unassigned channel */
    else switch (bit) {
      case 0: l = 1; r = 0; break;              /* FL */
      case 1: l = 0; r = 1; break;              /* FR */
      case 3: l = r = 0; break;                 /* LFE */
      case 4: case 9: case 6: case 12: case 15: l = h; r = 0; break;   /* left side/back/top */
      case 5: case 10: case 7: case 14: case 17: l = 0; r = h; break;  /* right side/back/top */
      default: l = r = h; break;                /* centres */
    }
    gainL[c] = l; gainR[c] = r;
    bit++;
  }
  float sl = 0, sr = 0;
  for (int c = 0; c < nch && c < MAXCH; c++) { sl += gainL[c]; sr += gainR[c]; }
  float norm = sl > sr ? sl : sr;
  if (norm > 0)
    for (int c = 0; c < MAXCH; c++) { gainL[c] /= norm; gainR[c] /= norm; }
}

/* ------------------------------------------------------------ MPEG audio */
static mp3dec_ex_t *mp3 = NULL;
static float *mp3buf = NULL;

static int mpeg_open(void) {
  mp3 = calloc(1, sizeof *mp3);
  if (mp3dec_ex_open_buf(mp3, file, file_len, MP3D_SEEK_TO_SAMPLE) || !mp3->info.hz || !mp3->info.channels) {
    set_err("Not a valid MPEG audio file");
    return -1;
  }
  in_rate = mp3->info.hz;
  src_channels = mp3->info.channels;
  total_in = mp3->samples ? (int64_t)(mp3->samples / src_channels) : -1;
  mp3buf = malloc(sizeof(float) * CHUNK * 2);
  static const char *layers[] = { "", "I", "II", "III" };
  const char *ver = in_rate >= 32000 ? "MPEG-1" : in_rate >= 16000 ? "MPEG-2" : "MPEG-2.5";
  int layer = mp3->info.layer >= 1 && mp3->info.layer <= 3 ? mp3->info.layer : 3;
  snprintf(meta.format, sizeof meta.format, "%s Layer %s", ver, layers[layer]);
  meta.channels = src_channels;
  meta.bits = 0;
  if (total_in > 0) meta.bitrate = (int)(file_len * 8.0 / ((double)total_in / in_rate) / 1000 + 0.5);
  else meta.bitrate = mp3->info.bitrate_kbps;
  return 0;
}

static int mpeg_read(float *out, int max) {
  size_t n = mp3dec_ex_read(mp3, mp3buf, (size_t)max * src_channels) / src_channels;
  for (size_t i = 0; i < n; i++) {
    if (src_channels == 1) out[i * 2] = out[i * 2 + 1] = mp3buf[i];
    else { out[i * 2] = mp3buf[i * 2]; out[i * 2 + 1] = mp3buf[i * 2 + 1]; }
  }
  return (int)n;
}

static int mpeg_seek(int64_t frame) { return mp3dec_ex_seek(mp3, (uint64_t)frame * src_channels) ? -1 : 0; }

static void mpeg_close(void) {
  if (mp3) mp3dec_ex_close(mp3);
  free(mp3); mp3 = NULL;
  free(mp3buf); mp3buf = NULL;
}

/* ID3v2 / ID3v1 text tags for MPEG files */
static void latin1_to_utf8(char *dst, size_t cap, const uint8_t *s, size_t n) {
  size_t o = 0;
  for (size_t i = 0; i < n && s[i] && o + 3 < cap; i++) {
    if (s[i] < 0x80) dst[o++] = s[i];
    else { dst[o++] = 0xc0 | (s[i] >> 6); dst[o++] = 0x80 | (s[i] & 0x3f); }
  }
  dst[o] = 0;
}

static void utf16_to_utf8(char *dst, size_t cap, const uint8_t *s, size_t n, int be) {
  size_t o = 0, i = 0;
  if (n >= 2 && s[0] == 0xff && s[1] == 0xfe) { be = 0; i = 2; }
  else if (n >= 2 && s[0] == 0xfe && s[1] == 0xff) { be = 1; i = 2; }
  for (; i + 1 < n && o + 4 < cap; i += 2) {
    unsigned c = be ? (s[i] << 8 | s[i + 1]) : (s[i + 1] << 8 | s[i]);
    if (!c) break;
    if (c >= 0xd800 && c < 0xdc00 && i + 3 < n) {
      unsigned c2 = be ? (s[i + 2] << 8 | s[i + 3]) : (s[i + 3] << 8 | s[i + 2]);
      if (c2 >= 0xdc00 && c2 < 0xe000) { c = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00); i += 2; }
    }
    if (c < 0x80) dst[o++] = c;
    else if (c < 0x800) { dst[o++] = 0xc0 | (c >> 6); dst[o++] = 0x80 | (c & 0x3f); }
    else if (c < 0x10000) { dst[o++] = 0xe0 | (c >> 12); dst[o++] = 0x80 | ((c >> 6) & 0x3f); dst[o++] = 0x80 | (c & 0x3f); }
    else if (o + 5 < cap) { dst[o++] = 0xf0 | (c >> 18); dst[o++] = 0x80 | ((c >> 12) & 0x3f); dst[o++] = 0x80 | ((c >> 6) & 0x3f); dst[o++] = 0x80 | (c & 0x3f); }
  }
  dst[o] = 0;
}

static void id3_text(char *dst, size_t cap, const uint8_t *p, size_t n) {
  if (n < 1) return;
  int enc = p[0]; p++; n--;
  if (enc == 1) utf16_to_utf8(dst, cap, p, n, 0);
  else if (enc == 2) utf16_to_utf8(dst, cap, p, n, 1);
  else if (enc == 3) { size_t l = 0; while (l < n && p[l]) l++; copy_str(dst, cap, (const char *)p, l); }
  else latin1_to_utf8(dst, cap, p, n);
}

static void mpeg_tags(void) {
  const uint8_t *b = file;
  if (file_len > 10 && !memcmp(b, "ID3", 3) && b[3] >= 2 && b[3] <= 4) {
    int ver = b[3];
    size_t size = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
    size_t pos = 10, end = 10 + size;
    if (end > file_len) end = file_len;
    if (b[5] & 0x40 && ver >= 3) { /* extended header */
      size_t ext = ver == 4 ? (((b[10] & 0x7f) << 21) | ((b[11] & 0x7f) << 14) | ((b[12] & 0x7f) << 7) | (b[13] & 0x7f))
                            : ((size_t)b[10] << 24 | b[11] << 16 | b[12] << 8 | b[13]) + 4;
      pos += ext;
    }
    while (pos + (ver == 2 ? 6 : 10) <= end) {
      const uint8_t *f = b + pos;
      char id[5] = {0};
      size_t fs, hdr;
      if (ver == 2) { memcpy(id, f, 3); fs = f[3] << 16 | f[4] << 8 | f[5]; hdr = 6; }
      else {
        memcpy(id, f, 4);
        fs = ver == 4 ? (((f[4] & 0x7f) << 21) | ((f[5] & 0x7f) << 14) | ((f[6] & 0x7f) << 7) | (f[7] & 0x7f))
                      : ((size_t)f[4] << 24 | f[5] << 16 | f[6] << 8 | f[7]);
        hdr = 10;
      }
      if (!id[0] || pos + hdr + fs > end) break;
      const uint8_t *d = f + hdr;
      if (!strcmp(id, "TIT2") || !strcmp(id, "TT2")) id3_text(meta.title, sizeof meta.title, d, fs);
      else if (!strcmp(id, "TPE1") || !strcmp(id, "TP1")) id3_text(meta.artist, sizeof meta.artist, d, fs);
      else if (!strcmp(id, "TALB") || !strcmp(id, "TAL")) id3_text(meta.album, sizeof meta.album, d, fs);
      else if (!strcmp(id, "TYER") || !strcmp(id, "TDRC") || !strcmp(id, "TYE")) id3_text(meta.year, sizeof meta.year, d, fs);
      pos += hdr + fs;
    }
  }
  if (file_len > 128 && !memcmp(b + file_len - 128, "TAG", 3)) {
    const uint8_t *t = b + file_len - 128;
    if (!meta.title[0]) latin1_to_utf8(meta.title, sizeof meta.title, t + 3, 30);
    if (!meta.artist[0]) latin1_to_utf8(meta.artist, sizeof meta.artist, t + 33, 30);
    if (!meta.album[0]) latin1_to_utf8(meta.album, sizeof meta.album, t + 63, 30);
    if (!meta.year[0]) latin1_to_utf8(meta.year, sizeof meta.year, t + 93, 4);
  }
}

/* ---------------------------------------------------------------- WavPack */
static WavpackContext *wpc = NULL;
static int64_t wv_pos = 0;
static int wv_float = 0, wv_bytes = 2;
static int32_t *wvbuf = NULL;

static int32_t mr_read(void *id, void *data, int32_t n) {
  (void)id;
  if (n < 0) return 0;
  if ((size_t)wv_pos >= file_len) return 0;
  if ((size_t)(wv_pos + n) > file_len) n = (int32_t)(file_len - wv_pos);
  memcpy(data, file + wv_pos, n);
  wv_pos += n;
  return n;
}
static int64_t mr_get_pos(void *id) { (void)id; return wv_pos; }
static int mr_set_abs(void *id, int64_t p) { (void)id; if (p < 0 || (size_t)p > file_len) return -1; wv_pos = p; return 0; }
static int mr_set_rel(void *id, int64_t d, int mode) {
  (void)id;
  int64_t base = mode == SEEK_SET ? 0 : mode == SEEK_CUR ? wv_pos : (int64_t)file_len;
  return mr_set_abs(id, base + d);
}
static int mr_push_back(void *id, int c) { (void)id; if (wv_pos > 0) wv_pos--; return c; }
static int64_t mr_get_length(void *id) { (void)id; return (int64_t)file_len; }
static int mr_can_seek(void *id) { (void)id; return 1; }

static WavpackStreamReader64 wv_reader = {
  mr_read, NULL, mr_get_pos, mr_set_abs, mr_set_rel, mr_push_back, mr_get_length, mr_can_seek, NULL, NULL
};

static int wv_reopen(char *e) {
  if (wpc) WavpackCloseFile(wpc);
  wv_pos = 0;
  wpc = WavpackOpenFileInputEx64(&wv_reader, (void *)1, NULL, e, OPEN_TAGS | OPEN_NORMALIZE | OPEN_DSD_AS_PCM, 0);
  return wpc ? 0 : -1;
}

static int wv_open(void) {
  char e[80] = "";
  if (wv_reopen(e)) { set_err(e[0] ? e : "Not a valid WavPack file"); return -1; }
  int nch = WavpackGetNumChannels(wpc);
  if (nch < 1) { set_err("WavPack: no channels"); return -1; }
  in_rate = (int)WavpackGetSampleRate(wpc);
  total_in = WavpackGetNumSamples64(wpc);
  if (total_in < 0) total_in = -1;
  int mode = WavpackGetMode(wpc);
  wv_float = (mode & MODE_FLOAT) != 0;
  wv_bytes = WavpackGetBytesPerSample(wpc);
  setup_downmix(nch, WavpackGetChannelMask(wpc));
  wvbuf = malloc(sizeof(int32_t) * CHUNK * nch);
  int dsd = (WavpackGetQualifyMode(wpc) & QMODE_DSD_AUDIO) != 0;
  meta.bits = WavpackGetBitsPerSample(wpc);
  meta.channels = nch;
  meta.bitrate = (int)(WavpackGetAverageBitrate(wpc, 0) / 1000 + 0.5);
  const char *lossy = (mode & MODE_LOSSLESS) ? "" : " lossy";
  if (dsd) snprintf(meta.format, sizeof meta.format, "WavPack DSD%s", lossy);
  else if (wv_float) snprintf(meta.format, sizeof meta.format, "WavPack %d-bit float%s", meta.bits, lossy);
  else snprintf(meta.format, sizeof meta.format, "WavPack %d-bit%s", meta.bits, lossy);
  WavpackGetTagItem(wpc, "Title", meta.title, sizeof meta.title);
  WavpackGetTagItem(wpc, "Artist", meta.artist, sizeof meta.artist);
  WavpackGetTagItem(wpc, "Album", meta.album, sizeof meta.album);
  WavpackGetTagItem(wpc, "Year", meta.year, sizeof meta.year);
  if (!meta.year[0]) WavpackGetTagItem(wpc, "Date", meta.year, sizeof meta.year);
  return 0;
}

static int64_t wv_gap = 0;   /* frames of silence to emit for a skipped damaged region */
static int wv_seek(int64_t frame);

static int wv_read(float *out, int max) {
  if (!wpc) return 0;
  if (wv_gap > 0) {
    int g = wv_gap > max ? max : (int)wv_gap;
    memset(out, 0, sizeof(float) * 2 * g);
    wv_gap -= g;
    return g;
  }
  int nch = src_channels;
  uint32_t n = WavpackUnpackSamples(wpc, wvbuf, max);
  if (n == 0 && total_in > 0 && (size_t)wv_pos < file_len) {
    /* damaged block before the end: resync further on, keeping the timeline with silence */
    int64_t cur = WavpackGetSampleIndex64(wpc), next = cur;
    while ((next += in_rate / 4) < total_in) {
      if (wv_seek(next) == 0 && WavpackGetSampleIndex64(wpc) == next) { wv_gap = next - cur; return wv_read(out, max); }
    }
    return 0;
  }
  float scale = wv_float ? 1.0f : 1.0f / (float)(1u << (wv_bytes * 8 - 1));
  for (uint32_t i = 0; i < n; i++) {
    const int32_t *s = wvbuf + (size_t)i * nch;
    float l = 0, r = 0;
    for (int c = 0; c < nch && c < MAXCH; c++) {
      float v;
      if (wv_float) memcpy(&v, &s[c], 4);
      else v = s[c] * scale;
      l += v * gainL[c];
      r += v * gainR[c];
    }
    out[i * 2] = l; out[i * 2 + 1] = r;
  }
  return (int)n;
}

static int wv_seek(int64_t frame) {
  if (!wpc) return -1;
  wv_gap = 0;
  if (WavpackSeekSample64(wpc, frame)) return 0;
  /* after a failed seek the context is unusable: reopen and seek again */
  char e[80];
  if (wv_reopen(e)) return -1;
  return WavpackSeekSample64(wpc, frame) ? 0 : -1;
}

static void wv_close(void) {
  if (wpc) WavpackCloseFile(wpc);
  wpc = NULL;
  free(wvbuf); wvbuf = NULL;
}

/* ------------------------------------------------------------ Ogg Speex */
static struct {
  ogg_sync_state oy;
  ogg_stream_state os;
  int os_init;
  long serial;
  void *dec;
  SpeexBits bits;
  int bits_init;
  SpeexStereoState *stereo;
  int frame_size, nframes, channels, extra_headers, mode;
  int packet_count;
  int64_t skip;           /* decoded frames to drop at stream start */
  int64_t final_granule;  /* valid output frames (from last page), -1 unknown */
  int64_t produced;       /* frames returned so far (after skip) */
  int64_t decoded;        /* frames decoded so far */
  spx_int16_t *pcm;       /* one packet worth of frames, interleaved by channels */
  int pcm_len, pcm_pos;
  int eos;
  int header_bitrate;
} sx;

static int spx_is_header_page(ogg_page *og) {
  return og->body_len >= 8 && !memcmp(og->body, "Speex   ", 8);
}

/* (re)start decoding from the beginning of the file */
static int spx_reset(void) {
  if (sx.os_init) ogg_stream_clear(&sx.os);
  ogg_sync_clear(&sx.oy);
  if (sx.dec) speex_decoder_destroy(sx.dec);
  if (sx.bits_init) speex_bits_destroy(&sx.bits);
  if (sx.stereo) speex_stereo_state_destroy(sx.stereo);
  sx.dec = NULL; sx.stereo = NULL; sx.bits_init = 0; sx.os_init = 0;
  sx.serial = -1;
  sx.packet_count = 0;
  sx.produced = sx.decoded = 0;
  sx.pcm_len = sx.pcm_pos = 0;
  sx.eos = 0;
  ogg_sync_init(&sx.oy);
  char *buf = ogg_sync_buffer(&sx.oy, (long)file_len);
  memcpy(buf, file, file_len);
  ogg_sync_wrote(&sx.oy, (long)file_len);
  speex_bits_init(&sx.bits);
  sx.bits_init = 1;
  return 0;
}

static int spx_header(ogg_packet *op) {
  SpeexHeader *h = speex_packet_to_header((char *)op->packet, (int)op->bytes);
  if (!h) { set_err("Speex: cannot read header"); return -1; }
  if (h->mode < 0 || h->mode >= SPEEX_NB_MODES) { free(h); set_err("Speex: unknown mode"); return -1; }
  const SpeexMode *mode = speex_lib_get_mode(h->mode);
  if (h->speex_version_id > 1 || mode->bitstream_version != h->mode_bitstream_version) {
    free(h); set_err("Speex: unsupported bitstream version"); return -1;
  }
  sx.dec = speex_decoder_init(mode);
  if (!sx.dec) { free(h); set_err("Speex: decoder init failed"); return -1; }
  spx_int32_t enh = 1;
  speex_decoder_ctl(sx.dec, SPEEX_SET_ENH, &enh);
  spx_int32_t fs = 0;
  speex_decoder_ctl(sx.dec, SPEEX_GET_FRAME_SIZE, &fs);
  spx_int32_t rate = h->rate;
  speex_decoder_ctl(sx.dec, SPEEX_SET_SAMPLING_RATE, &rate);
  sx.frame_size = fs;
  sx.nframes = h->frames_per_packet > 0 ? h->frames_per_packet : 1;
  sx.channels = h->nb_channels == 2 ? 2 : 1;
  sx.extra_headers = h->extra_headers;
  sx.mode = h->mode;
  if (sx.channels == 2) {
    sx.stereo = speex_stereo_state_init();
    SpeexCallback cb;
    cb.callback_id = SPEEX_INBAND_STEREO;
    cb.func = speex_std_stereo_request_handler;
    cb.data = sx.stereo;
    speex_decoder_ctl(sx.dec, SPEEX_SET_HANDLER, &cb);
  }
  in_rate = h->rate;
  sx.header_bitrate = h->bitrate;
  free(h);
  free(sx.pcm);
  sx.pcm = malloc(sizeof(spx_int16_t) * sx.frame_size * sx.nframes * 2);
  return 0;
}

/* Vorbis-comment style packet: vendor, count, "KEY=value" entries (little endian lengths) */
static void spx_comments(const uint8_t *p, long n) {
  if (n < 8) return;
#define RD32(q) ((uint32_t)(q)[0] | (uint32_t)(q)[1] << 8 | (uint32_t)(q)[2] << 16 | (uint32_t)(q)[3] << 24)
  const uint8_t *end = p + n;
  uint32_t vlen = RD32(p); p += 4;
  if (vlen > (uint32_t)(end - p)) return;
  p += vlen;
  if (end - p < 4) return;
  uint32_t cnt = RD32(p); p += 4;
  for (uint32_t i = 0; i < cnt && end - p >= 4; i++) {
    uint32_t len = RD32(p); p += 4;
    if (len > (uint32_t)(end - p)) break;
    const char *c = (const char *)p;
    const char *eq = memchr(c, '=', len);
    if (eq) {
      size_t kl = eq - c, vl = len - kl - 1;
      const char *v = eq + 1;
      if (kl == 5 && !strncasecmp(c, "title", 5)) copy_str(meta.title, sizeof meta.title, v, vl);
      else if ((kl == 6 && !strncasecmp(c, "artist", 6)) || (kl == 6 && !strncasecmp(c, "author", 6))) {
        if (!meta.artist[0]) copy_str(meta.artist, sizeof meta.artist, v, vl);
      }
      else if (kl == 5 && !strncasecmp(c, "album", 5)) copy_str(meta.album, sizeof meta.album, v, vl);
      else if (kl == 4 && !strncasecmp(c, "date", 4)) copy_str(meta.year, sizeof meta.year, v, vl);
    }
    p += len;
  }
#undef RD32
}

/* next Speex packet from the logical stream; 1 = got one, 0 = end */
static int spx_next_packet(ogg_packet *op) {
  for (;;) {
    if (sx.os_init) {
      int r = ogg_stream_packetout(&sx.os, op);
      if (r == 1) return 1;
      if (r < 0) continue; /* hole in data: skip */
    }
    ogg_page og;
    int r = ogg_sync_pageout(&sx.oy, &og);
    if (r == 0) return 0;
    if (r < 0) continue;
    if (sx.serial == -1) {
      if (!ogg_page_bos(&og) || !spx_is_header_page(&og)) continue;
      sx.serial = ogg_page_serialno(&og);
      ogg_stream_init(&sx.os, sx.serial);
      sx.os_init = 1;
    }
    if (ogg_page_serialno(&og) != sx.serial) continue;
    ogg_stream_pagein(&sx.os, &og);
  }
}

/* decode next audio packet into sx.pcm; returns 0 at end */
static int spx_decode_packet(void) {
  ogg_packet op;
  while (!sx.eos && spx_next_packet(&op)) {
    int idx = sx.packet_count++;
    if (idx == 0) { if (!sx.dec && spx_header(&op)) return 0; continue; }
    if (idx == 1) continue;                     /* comments (parsed at open) */
    if (idx <= 1 + sx.extra_headers) continue;  /* extra headers */
    if (op.e_o_s) sx.eos = 1;
    speex_bits_read_from(&sx.bits, (char *)op.packet, (int)op.bytes);
    int got = 0;
    for (int j = 0; j < sx.nframes; j++) {
      spx_int16_t *o = sx.pcm + (size_t)got * sx.channels;
      int ret = speex_decode_int(sx.dec, &sx.bits, o);
      if (ret == -1 || ret == -2) break;
      if (speex_bits_remaining(&sx.bits) < 0) break;
      if (sx.channels == 2) speex_decode_stereo_int(o, sx.frame_size, sx.stereo);
      got += sx.frame_size;
    }
    if (!got) continue;
    int64_t start = sx.decoded;
    sx.decoded += got;
    sx.pcm_pos = 0;
    sx.pcm_len = got;
    if (start < sx.skip) { /* drop decoder/encoder lookahead */
      int64_t drop = sx.skip - start;
      if (drop >= got) { sx.pcm_len = 0; continue; }
      sx.pcm_pos = (int)drop;
    }
    return 1;
  }
  return 0;
}

static int spx_read(float *out, int max) {
  int done = 0;
  while (done < max) {
    if (sx.final_granule >= 0 && sx.produced >= sx.final_granule) break;
    if (sx.pcm_pos >= sx.pcm_len && !spx_decode_packet()) break;
    int n = sx.pcm_len - sx.pcm_pos;
    if (n > max - done) n = max - done;
    if (sx.final_granule >= 0 && sx.produced + n > sx.final_granule) n = (int)(sx.final_granule - sx.produced);
    const float k = 1.0f / 32768.0f;
    for (int i = 0; i < n; i++) {
      const spx_int16_t *s = sx.pcm + (size_t)(sx.pcm_pos + i) * sx.channels;
      out[(done + i) * 2] = s[0] * k;
      out[(done + i) * 2 + 1] = s[sx.channels - 1] * k;
    }
    sx.pcm_pos += n;
    sx.produced += n;
    done += n;
  }
  return done;
}

/* approximate seek: restart and decode+discard (Speex decodes far faster than realtime) */
static int spx_seek(int64_t frame) {
  spx_reset();
  static float tmp[CHUNK * 2];
  while (frame > 0) {
    int n = spx_read(tmp, frame > CHUNK ? CHUNK : (int)frame);
    if (n <= 0) break;
    frame -= n;
  }
  return 0;
}

static int spx_open(void) {
  memset(&sx, 0, sizeof sx);
  sx.final_granule = -1;
  ogg_sync_init(&sx.oy);
  spx_reset();
  /* pre-scan: header, comments, start skip and final granule position */
  ogg_packet op;
  if (!spx_next_packet(&op)) { set_err("Not an Ogg Speex file"); return -1; }
  if (spx_header(&op)) return -1;
  if (spx_next_packet(&op)) spx_comments(op.packet, op.bytes);
  spx_int32_t lookahead = 0;
  speex_decoder_ctl(sx.dec, SPEEX_GET_LOOKAHEAD, &lookahead);
  /* scan pages of our stream */
  ogg_sync_state oy;
  ogg_sync_init(&oy);
  char *buf = ogg_sync_buffer(&oy, (long)file_len);
  memcpy(buf, file, file_len);
  ogg_sync_wrote(&oy, (long)file_len);
  ogg_page og;
  int64_t packets = 0, enc_skip = -1, last_granule = -1;
  int r;
  while ((r = ogg_sync_pageout(&oy, &og)) != 0) {
    if (r < 0 || ogg_page_serialno(&og) != sx.serial) continue;
    packets += ogg_page_packets(&og);
    int64_t g = ogg_page_granulepos(&og);
    int64_t audio = packets - 2 - sx.extra_headers;
    if (g > 0 && audio > 0) {
      if (enc_skip < 0 && !ogg_page_eos(&og)) enc_skip = audio * sx.nframes * sx.frame_size - g;
      last_granule = g;
    }
  }
  ogg_sync_clear(&oy);
  if (enc_skip < 0 || enc_skip > (int64_t)sx.frame_size * sx.nframes * 4) enc_skip = 0;
  sx.skip = enc_skip + lookahead;
  sx.final_granule = last_granule;
  total_in = last_granule > 0 ? last_granule : -1;
  meta.bitrate = sx.header_bitrate > 0 ? (sx.header_bitrate + 500) / 1000 : 0;
  if (meta.bitrate <= 0 && total_in > 0) meta.bitrate = (int)(file_len * 8.0 / ((double)total_in / in_rate) / 1000 + 0.5);
  static const char *names[] = { "narrowband", "wideband", "ultra-wideband" };
  snprintf(meta.format, sizeof meta.format, "Speex %s", names[sx.mode]);
  meta.channels = sx.channels;
  meta.bits = 0;
  src_channels = sx.channels;
  spx_reset();
  return 0;
}

static void spx_close(void) {
  if (sx.os_init) ogg_stream_clear(&sx.os);
  ogg_sync_clear(&sx.oy);
  if (sx.dec) speex_decoder_destroy(sx.dec);
  if (sx.bits_init) speex_bits_destroy(&sx.bits);
  if (sx.stereo) speex_stereo_state_destroy(sx.stereo);
  free(sx.pcm);
  memset(&sx, 0, sizeof sx);
}

/* ------------------------------------------------------------------ QOA */
static qoa_desc qd;
static uint32_t *qoa_frames = NULL;   /* byte offset of each frame */
static int qoa_nframes = 0, qoa_cur = 0;
static short *qoa_pcm = NULL;
static int qoa_len = 0, qoa_pos = 0;

static int qoa_open_file(void) {
  if (file_len < QOA_MIN_FILESIZE || file_len > 0xffffffffu) { set_err("Not a QOA file"); return -1; }
  unsigned int p = qoa_decode_header(file, (int)file_len, &qd);
  if (!p) { set_err("Not a QOA file"); return -1; }
  /* index frames; "streaming" files (samples == 0) take channels/rate from the first frame */
  int cap = 64;
  qoa_frames = malloc(sizeof(uint32_t) * cap);
  int64_t samples = 0;
  while (p + 8 <= file_len) {
    const uint8_t *f = file + p;
    int ch = f[0];
    unsigned rate = f[1] << 16 | f[2] << 8 | f[3];
    unsigned fsamp = f[4] << 8 | f[5];
    unsigned fsize = f[6] << 8 | f[7];
    if (!ch || !rate || fsize < 8 || p + fsize > file_len) break;
    if (qoa_nframes == 0) { qd.channels = ch; qd.samplerate = rate; }
    if (qoa_nframes == cap) { cap *= 2; qoa_frames = realloc(qoa_frames, sizeof(uint32_t) * cap); }
    qoa_frames[qoa_nframes++] = p;
    samples += fsamp;
    p += fsize;
  }
  if (!qoa_nframes || !qd.channels || qd.channels > QOA_MAX_CHANNELS) { set_err("QOA: no frames"); return -1; }
  if (!qd.samples) qd.samples = (unsigned)samples;
  in_rate = qd.samplerate;
  total_in = qd.samples;
  setup_downmix(qd.channels, 0);
  qoa_pcm = malloc(sizeof(short) * QOA_FRAME_LEN * qd.channels);
  snprintf(meta.format, sizeof meta.format, "QOA");
  meta.bits = 16;
  meta.channels = qd.channels;
  meta.bitrate = total_in > 0 ? (int)(file_len * 8.0 / ((double)total_in / in_rate) / 1000 + 0.5) : 0;
  return 0;
}

static int qoa_decode_next(void) {
  if (qoa_cur >= qoa_nframes) return 0;
  uint32_t off = qoa_frames[qoa_cur++];
  unsigned int flen = 0;
  if (!qoa_decode_frame(file + off, (unsigned)(file_len - off), &qd, qoa_pcm, &flen)) return 0;
  qoa_len = flen;
  qoa_pos = 0;
  return 1;
}

static int qoa_read(float *out, int max) {
  int done = 0, nch = qd.channels;
  const float k = 1.0f / 32768.0f;
  while (done < max) {
    if (qoa_pos >= qoa_len && !qoa_decode_next()) break;
    int n = qoa_len - qoa_pos;
    if (n > max - done) n = max - done;
    for (int i = 0; i < n; i++) {
      const short *s = qoa_pcm + (size_t)(qoa_pos + i) * nch;
      float l = 0, r = 0;
      for (int c = 0; c < nch; c++) { l += s[c] * gainL[c]; r += s[c] * gainR[c]; }
      out[(done + i) * 2] = l * k;
      out[(done + i) * 2 + 1] = r * k;
    }
    qoa_pos += n;
    done += n;
  }
  return done;
}

static int qoa_seek(int64_t frame) {
  int fi = (int)(frame / QOA_FRAME_LEN);
  qoa_len = qoa_pos = 0;
  if (fi >= qoa_nframes) { qoa_cur = qoa_nframes; return 0; }
  qoa_cur = fi;
  if (qoa_decode_next()) {
    qoa_pos = (int)(frame - (int64_t)fi * QOA_FRAME_LEN);
    if (qoa_pos > qoa_len) qoa_pos = qoa_len;
  }
  return 0;
}

static void qoa_close_file(void) {
  free(qoa_frames); qoa_frames = NULL;
  free(qoa_pcm); qoa_pcm = NULL;
  qoa_nframes = qoa_cur = qoa_len = qoa_pos = 0;
}

/* ------------------------------------------------------- source dispatch */
static int src_read(float *out, int max) {
  switch (codec) {
    case C_MPEG: return mpeg_read(out, max);
    case C_WV: return wv_read(out, max);
    case C_SPX: return spx_read(out, max);
    case C_QOA: return qoa_read(out, max);
  }
  return 0;
}

static int src_seek(int64_t frame) {
  switch (codec) {
    case C_MPEG: return mpeg_seek(frame);
    case C_WV: return wv_seek(frame);
    case C_SPX: return spx_seek(frame);
    case C_QOA: return qoa_seek(frame);
  }
  return -1;
}

/* ------------------------------------------------ windowed-sinc resampler */
#define RS_ZC 16      /* zero crossings per side */
#define RS_RES 512    /* table points per zero crossing */
static float rs_tab[RS_ZC * RS_RES + 2];
static double rs_cut = 1.0;   /* cutoff as a fraction of the input Nyquist */
static int rs_half = 0;       /* input taps per side */
static int resampling = 0;

static float *ib = NULL;      /* input frames (stereo) */
static int ib_cap = 0, ib_len = 0;
static int64_t ib_start = 0;  /* absolute input frame of ib[0] */
static int src_eof = 0;
static int64_t out_pos = 0;   /* output frames produced */

static double bessel_i0(double x) {
  double s = 1, t = 1;
  for (int k = 1; k < 30; k++) { t *= (x / (2 * k)) * (x / (2 * k)); s += t; }
  return s;
}

static void rs_init(void) {
  resampling = in_rate != out_rate;
  ib_len = 0; ib_start = 0; src_eof = 0; out_pos = 0;
  if (!resampling) return;
  const double beta = 8.6;
  const double i0b = bessel_i0(beta);
  for (int i = 0; i <= RS_ZC * RS_RES + 1; i++) {
    double x = (double)i / RS_RES;
    if (x >= RS_ZC) { rs_tab[i] = 0; continue; }
    double s = x == 0 ? 1.0 : sin(M_PI * x) / (M_PI * x);
    double r = x / RS_ZC;
    rs_tab[i] = (float)(s * bessel_i0(beta * sqrt(1 - r * r)) / i0b);
  }
  double ratio = (double)out_rate / in_rate;
  rs_cut = (ratio < 1 ? ratio : 1.0) * 0.96;
  rs_half = (int)ceil(RS_ZC / rs_cut) + 1;
  ib_cap = 2 * rs_half + 2 * CHUNK + 16;
  free(ib); ib = malloc(sizeof(float) * 2 * ib_cap);
}

/* make input frames [lo, hi) available in ib (as far as the stream has them) */
static void rs_fill(int64_t lo, int64_t hi) {
  if (lo > ib_start) {
    int64_t drop = lo - ib_start;
    if (drop >= ib_len) { ib_start += ib_len; ib_len = 0; }
    else {
      memmove(ib, ib + drop * 2, sizeof(float) * 2 * (ib_len - drop));
      ib_len -= (int)drop;
      ib_start = lo;
    }
  }
  while (!src_eof && ib_start + ib_len < hi) {
    int room = ib_cap - ib_len;
    if (room <= 0) break;
    int n = src_read(ib + (size_t)ib_len * 2, room > CHUNK ? CHUNK : room);
    if (n <= 0) { src_eof = 1; break; }
    ib_len += n;
    if (ib_start + ib_len <= lo) { ib_start += ib_len; ib_len = 0; }
  }
}

static int rs_render(float *out, int frames) {
  const double step = (double)in_rate / out_rate;
  const float cut = (float)rs_cut;
  int done = 0;
  while (done < frames) {
    double t = (double)out_pos * step;
    int64_t i0 = (int64_t)floor(t);
    if (total_in >= 0 && i0 >= total_in) break;
    rs_fill(i0 - rs_half + 1, i0 + rs_half + 1);
    if (src_eof && i0 >= ib_start + ib_len) break;
    float l = 0, r = 0;
    int k = 0;
    for (int64_t j = i0 - rs_half + 1; j <= i0 + rs_half; j++, k++) {
      int64_t idx = j - ib_start;
      if (idx < 0 || idx >= ib_len) continue;
      double x = fabs(t - (double)j) * cut * RS_RES;
      int xi = (int)x;
      if (xi >= RS_ZC * RS_RES) continue;
      float fr = (float)(x - xi);
      float w = (rs_tab[xi] + (rs_tab[xi + 1] - rs_tab[xi]) * fr) * cut;
      l += ib[idx * 2] * w;
      r += ib[idx * 2 + 1] * w;
    }
    out[done * 2] = l;
    out[done * 2 + 1] = r;
    out_pos++;
    done++;
  }
  return done;
}

/* --------------------------------------------------------------- engine */
static int ext_codec(const char *ext) {
  if (!ext) return C_NONE;
  if (!strcmp(ext, "mp1") || !strcmp(ext, "mp2") || !strcmp(ext, "mp3") || !strcmp(ext, "mpa") ||
      !strcmp(ext, "m2a") || !strcmp(ext, "mpga")) return C_MPEG;
  if (!strcmp(ext, "wv")) return C_WV;
  if (!strcmp(ext, "spx")) return C_SPX;
  if (!strcmp(ext, "qoa")) return C_QOA;
  return C_NONE;
}

int eng_open(const uint8_t *data, int size, const char *ext, int sample_rate) {
  eng_close();
  err = "";
  memset(&meta, 0, sizeof meta);
  out_rate = sample_rate > 0 ? sample_rate : 48000;
  codec = ext_codec(ext);
  if (codec == C_NONE) { set_err("Unsupported file extension"); return -1; }
  if (!data || size <= 0) { set_err("Empty file"); codec = C_NONE; return -1; }
  file = malloc(size);
  memcpy(file, data, size);
  file_len = size;
  setup_downmix(2, 0);
  int rc = -1;
  switch (codec) {
    case C_MPEG: rc = mpeg_open(); if (!rc) mpeg_tags(); break;
    case C_WV: rc = wv_open(); break;
    case C_SPX: rc = spx_open(); break;
    case C_QOA: rc = qoa_open_file(); break;
  }
  if (rc || in_rate <= 0) {
    if (!err[0]) set_err("Cannot decode file");
    eng_close();
    return -1;
  }
  return eng_start(0);
}

int eng_subsong_count(void) { return codec == C_NONE ? 0 : 1; }

int eng_start(int subsong) {
  (void)subsong;
  if (codec == C_NONE) return -1;
  rs_init();
  return src_seek(0);
}

int eng_render(float *out, int frames) {
  if (codec == C_NONE || frames <= 0) return 0;
  if (resampling) return rs_render(out, frames);
  int done = 0;
  while (done < frames) {
    int n = src_read(out + (size_t)done * 2, frames - done);
    if (n <= 0) break;
    done += n;
  }
  out_pos += done;
  return done;
}

double eng_duration(void) {
  if (codec == C_NONE || total_in <= 0 || in_rate <= 0) return 0;
  return (double)total_in / in_rate;
}

int eng_seek(double seconds) {
  if (codec == C_NONE) return -1;
  if (seconds < 0) seconds = 0;
  int64_t target = (int64_t)(seconds * out_rate + 0.5);
  out_pos = target;
  if (!resampling) return src_seek(target) ? -1 : 0;
  int64_t start = (int64_t)floor((double)target * in_rate / out_rate) - rs_half;
  if (start < 0) start = 0;
  ib_len = 0;
  ib_start = start;
  src_eof = 0;
  return src_seek(start) ? -1 : 0;
}

/* JSON string writer: escapes quotes/backslashes/control chars, replaces invalid UTF-8 */
static size_t json_put(char *dst, size_t o, size_t cap, const char *s) {
  const unsigned char *p = (const unsigned char *)s;
  while (*p && o + 8 < cap) {
    unsigned c = *p;
    if (c == '"' || c == '\\') { dst[o++] = '\\'; dst[o++] = c; p++; }
    else if (c < 0x20) { o += snprintf(dst + o, cap - o, "\\u%04x", c); p++; }
    else if (c < 0x80) { dst[o++] = c; p++; }
    else {
      int n = (c & 0xe0) == 0xc0 ? 2 : (c & 0xf0) == 0xe0 ? 3 : (c & 0xf8) == 0xf0 ? 4 : 0;
      int ok = n > 0;
      for (int i = 1; ok && i < n; i++) if ((p[i] & 0xc0) != 0x80) ok = 0;
      if (ok) { memcpy(dst + o, p, n); o += n; p += n; }
      else { /* treat stray byte as Latin-1 */
        dst[o++] = 0xc0 | (c >> 6); dst[o++] = 0x80 | (c & 0x3f); p++;
      }
    }
  }
  dst[o] = 0;
  return o;
}

static size_t json_field(char *dst, size_t o, size_t cap, const char *key, const char *val, int comma) {
  o += snprintf(dst + o, cap - o, "%s\"%s\":\"", comma ? "," : "", key);
  o = json_put(dst, o, cap, val);
  o += snprintf(dst + o, cap - o, "\"");
  return o;
}

const char *eng_info(void) {
  if (codec == C_NONE) return "{}";
  const size_t cap = 8192;
  free(info_json);
  info_json = malloc(cap);
  size_t o = snprintf(info_json, cap, "{");
  o = json_field(info_json, o, cap, "title", meta.title, 0);
  o = json_field(info_json, o, cap, "artist", meta.artist, 1);
  o = json_field(info_json, o, cap, "album", meta.album, 1);
  o = json_field(info_json, o, cap, "year", meta.year, 1);
  o = json_field(info_json, o, cap, "format", meta.format, 1);
  o = json_field(info_json, o, cap, "system", "", 1);
  snprintf(info_json + o, cap - o, ",\"sampleRate\":%d,\"bitsPerSample\":%d,\"channels\":%d,\"bitrate\":%d}",
           in_rate, meta.bits, meta.channels, meta.bitrate);
  return info_json;
}

const char *eng_error(void) { return err; }

void eng_close(void) {
  switch (codec) {
    case C_MPEG: mpeg_close(); break;
    case C_WV: wv_close(); break;
    case C_SPX: spx_close(); break;
    case C_QOA: qoa_close_file(); break;
  }
  codec = C_NONE;
  free(file); file = NULL; file_len = 0;
  free(ib); ib = NULL; ib_cap = ib_len = 0;
  free(info_json); info_json = NULL;
  in_rate = 0; total_in = -1; out_pos = 0; resampling = 0;
}
