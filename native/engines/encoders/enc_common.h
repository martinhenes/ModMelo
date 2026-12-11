/*
  Shared by the export encoders (src/renderer/engines/enc-*.js). Every module has the same
  C interface, driven by tracker-render.worker.js:

    enc_open(rate, channels, a, b, c)   0 = ok; a/b/c are the format's own settings
    enc_write(float *interleaved, frames)
    enc_finish()                        flushes; the whole file (or the raw packets) is then in
    enc_data() / enc_size()             the output buffer
    enc_packets() / enc_packet_sizes()  raw codecs (AAC, ALAC): one entry per packet in enc_data
    enc_config() / enc_config_size()    AudioSpecificConfig / ALAC magic cookie
    enc_delay()                         priming samples (AAC)
    enc_close()
*/
#ifndef ENC_COMMON_H
#define ENC_COMMON_H
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <emscripten/emscripten.h>

typedef struct { uint8_t *p; size_t len, cap, pos; } EncBuf;
static EncBuf enc_out, enc_sizes, enc_cfg;
static int enc_priming;

static int buf_reserve(EncBuf *b, size_t need) {
  if (need <= b->cap) return 0;
  size_t cap = b->cap ? b->cap : 65536;
  while (cap < need) cap *= 2;
  uint8_t *p = (uint8_t *)realloc(b->p, cap);
  if (!p) return -1;
  b->p = p;
  b->cap = cap;
  return 0;
}
// Writes at the current position (FLAC seeks back to fill in STREAMINFO)
static int buf_write(EncBuf *b, const void *d, size_t n) {
  if (buf_reserve(b, b->pos + n)) return -1;
  memcpy(b->p + b->pos, d, n);
  b->pos += n;
  if (b->pos > b->len) b->len = b->pos;
  return 0;
}
static int out_write(const void *d, size_t n) { return buf_write(&enc_out, d, n); }
static int out_packet(const void *d, size_t n) {
  uint32_t s = (uint32_t)n;
  return buf_write(&enc_out, d, n) || buf_write(&enc_sizes, &s, 4);
}
static void bufs_free(void) {
  free(enc_out.p);
  free(enc_sizes.p);
  free(enc_cfg.p);
  memset(&enc_out, 0, sizeof enc_out);
  memset(&enc_sizes, 0, sizeof enc_sizes);
  memset(&enc_cfg, 0, sizeof enc_cfg);
  enc_priming = 0;
}
static inline float clampf(float v) { return v > 1.f ? 1.f : v < -1.f ? -1.f : v; }
// float (-1…1) -> signed integer of `bits` bits
static inline int32_t f2i(float v, int bits) {
  const double scale = (double)(1u << (bits - 1));
  double x = (double)clampf(v) * scale;
  x = x < 0 ? x - 0.5 : x + 0.5;
  if (x > scale - 1) x = scale - 1;
  if (x < -scale) x = -scale;
  return (int32_t)x;
}

EMSCRIPTEN_KEEPALIVE uint8_t *enc_data(void) { return enc_out.p; }
EMSCRIPTEN_KEEPALIVE int enc_size(void) { return (int)enc_out.len; }
EMSCRIPTEN_KEEPALIVE int enc_packets(void) { return (int)(enc_sizes.len / 4); }
EMSCRIPTEN_KEEPALIVE uint32_t *enc_packet_sizes(void) { return (uint32_t *)enc_sizes.p; }
EMSCRIPTEN_KEEPALIVE uint8_t *enc_config(void) { return enc_cfg.p; }
EMSCRIPTEN_KEEPALIVE int enc_config_size(void) { return (int)enc_cfg.len; }
EMSCRIPTEN_KEEPALIVE int enc_delay(void) { return enc_priming; }
#endif
