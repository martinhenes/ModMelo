// AAC-LC (FAAC), raw frames for an MP4 file: a = bitrate in kbit/s (whole stream)
#include "enc_common.h"
#include <stdbool.h>
#include <faac.h>

static faac_encoder *fe;
static int ch, fsamples, fill;
static float *frame;
static uint8_t *obuf;
static uint32_t ocap;

static int put(const float *in, uint32_t samples) {
  uint32_t n = 0;
  if (faac_encoder_encode(fe, in, samples, obuf, ocap, &n) != FAAC_OK) return -1;
  return n ? out_packet(obuf, n) : 0;
}

EMSCRIPTEN_KEEPALIVE int enc_open(int rate, int channels, int kbps, int unused1, int unused2) {
  bufs_free();
  faac_params p;
  faac_params_init(&p, sizeof p);
  ch = channels;
  p.sample_rate = rate;
  p.num_channels = ch;
  p.mpeg_version = FAAC_MPEG4;
  p.object_type = FAAC_OBJ_LOW;
  p.joint_mode = FAAC_JOINT_MS;
  p.use_tns = true;
  p.bit_rate = (uint32_t)kbps * 1000 / ch;
  p.output_format = FAAC_STREAM_RAW;
  p.input_format = FAAC_INPUT_FLOAT;
  p.rate_control = FAAC_RC_ABR;
  if (faac_encoder_open(&p, &fe) != FAAC_OK) return -1;
  faac_encoder_info info;
  memset(&info, 0, sizeof info);
  info.struct_size = sizeof info;
  if (faac_encoder_get_info(fe, &info) != FAAC_OK) return -2;
  fsamples = info.frame_samples;
  enc_priming = info.encoder_delay;
  ocap = info.max_output_bytes;
  obuf = malloc(ocap);
  frame = malloc((size_t)fsamples * ch * sizeof *frame);
  fill = 0;
  const uint8_t *asc;
  uint32_t len;
  if (faac_encoder_asc(fe, &asc, &len) != FAAC_OK || buf_write(&enc_cfg, asc, len)) return -3;
  return obuf && frame ? 0 : -4;
}

// FAAC takes float samples on the 16-bit scale
EMSCRIPTEN_KEEPALIVE int enc_write(const float *pcm, int frames) {
  while (frames > 0) {
    int n = fsamples - fill;
    if (n > frames) n = frames;
    float *d = frame + (size_t)fill * ch;
    for (int i = 0; i < n * ch; i++) d[i] = clampf(pcm[i]) * 32767.f;
    fill += n;
    pcm += (size_t)n * ch;
    frames -= n;
    if (fill == fsamples) {
      if (put(frame, fsamples * ch)) return -1;
      fill = 0;
    }
  }
  return 0;
}

EMSCRIPTEN_KEEPALIVE int enc_finish(void) {
  if (fill && put(frame, fill * ch)) return -1;
  fill = 0;
  for (int guard = 0; guard < 64; guard++) {
    uint32_t n = 0;
    if (faac_encoder_encode(fe, NULL, 0, obuf, ocap, &n) != FAAC_OK) return -1;
    if (!n) break;
    if (out_packet(obuf, n)) return -1;
  }
  return 0;
}

EMSCRIPTEN_KEEPALIVE void enc_close(void) {
  if (fe) faac_encoder_close(&fe);
  fe = NULL;
  free(frame);
  free(obuf);
  frame = NULL;
  obuf = NULL;
  bufs_free();
}
