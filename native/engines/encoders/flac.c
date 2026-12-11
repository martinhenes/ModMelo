// FLAC (libFLAC): a = compression level 0…8, b = bits per sample (16 / 24)
#include "enc_common.h"
#include "FLAC/stream_encoder.h"

static FLAC__StreamEncoder *enc;
static int bps;
static int32_t *ibuf;
static size_t icap;

static FLAC__StreamEncoderWriteStatus on_write(const FLAC__StreamEncoder *e, const FLAC__byte buffer[], size_t bytes, uint32_t samples, uint32_t frame, void *cd) {
  return out_write(buffer, bytes) ? FLAC__STREAM_ENCODER_WRITE_STATUS_FATAL_ERROR : FLAC__STREAM_ENCODER_WRITE_STATUS_OK;
}
static FLAC__StreamEncoderSeekStatus on_seek(const FLAC__StreamEncoder *e, FLAC__uint64 at, void *cd) {
  if (at > enc_out.len) return FLAC__STREAM_ENCODER_SEEK_STATUS_ERROR;
  enc_out.pos = (size_t)at;
  return FLAC__STREAM_ENCODER_SEEK_STATUS_OK;
}
static FLAC__StreamEncoderTellStatus on_tell(const FLAC__StreamEncoder *e, FLAC__uint64 *at, void *cd) {
  *at = enc_out.pos;
  return FLAC__STREAM_ENCODER_TELL_STATUS_OK;
}

EMSCRIPTEN_KEEPALIVE int enc_open(int rate, int channels, int level, int bits, int unused) {
  bufs_free();
  bps = bits == 24 ? 24 : 16;
  enc = FLAC__stream_encoder_new();
  if (!enc) return -1;
  FLAC__stream_encoder_set_verify(enc, false);
  FLAC__stream_encoder_set_channels(enc, channels);
  FLAC__stream_encoder_set_bits_per_sample(enc, bps);
  FLAC__stream_encoder_set_sample_rate(enc, rate);
  FLAC__stream_encoder_set_compression_level(enc, level < 0 ? 0 : level > 8 ? 8 : level);
  return FLAC__stream_encoder_init_stream(enc, on_write, on_seek, on_tell, NULL, NULL) == FLAC__STREAM_ENCODER_INIT_STATUS_OK ? 0 : -2;
}

EMSCRIPTEN_KEEPALIVE int enc_write(const float *pcm, int frames) {
  const size_t n = (size_t)frames * FLAC__stream_encoder_get_channels(enc);
  if (n > icap) {
    free(ibuf);
    ibuf = malloc(n * sizeof *ibuf);
    icap = ibuf ? n : 0;
    if (!ibuf) return -1;
  }
  for (size_t i = 0; i < n; i++) ibuf[i] = f2i(pcm[i], bps);
  return FLAC__stream_encoder_process_interleaved(enc, ibuf, frames) ? 0 : -1;
}

EMSCRIPTEN_KEEPALIVE int enc_finish(void) { return FLAC__stream_encoder_finish(enc) ? 0 : -1; }

EMSCRIPTEN_KEEPALIVE void enc_close(void) {
  if (enc) FLAC__stream_encoder_delete(enc);
  enc = NULL;
  free(ibuf);
  ibuf = NULL;
  icap = 0;
  bufs_free();
}
