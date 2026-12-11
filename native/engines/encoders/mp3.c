// MP3 (LAME): a = 0 CBR / 1 VBR, b = CBR bitrate in kbit/s, c = VBR quality V0…V9
#include "enc_common.h"
#include "lame.h"

static lame_t gf;
static unsigned char *mbuf;
static int mcap;

static int room(int frames) {
  const int need = frames + frames / 4 + 7200;
  if (need <= mcap) return 0;
  free(mbuf);
  mbuf = malloc(need);
  mcap = mbuf ? need : 0;
  return mbuf ? 0 : -1;
}

EMSCRIPTEN_KEEPALIVE int enc_open(int rate, int channels, int vbr, int kbps, int quality) {
  bufs_free();
  gf = lame_init();
  if (!gf) return -1;
  lame_set_num_channels(gf, channels);
  lame_set_in_samplerate(gf, rate);
  lame_set_out_samplerate(gf, rate);
  lame_set_mode(gf, channels == 2 ? JOINT_STEREO : MONO);
  lame_set_quality(gf, 2); // the slower, better psychoacoustics (-q 2)
  if (vbr) {
    lame_set_VBR(gf, vbr_default);
    lame_set_VBR_quality(gf, (float)(quality < 0 ? 0 : quality > 9 ? 9 : quality));
  } else {
    lame_set_VBR(gf, vbr_off);
    lame_set_brate(gf, kbps);
  }
  lame_set_bWriteVbrTag(gf, 1); // Xing/LAME "Info" frame: length and gapless data
  return lame_init_params(gf) < 0 ? -2 : 0;
}

EMSCRIPTEN_KEEPALIVE int enc_write(const float *pcm, int frames) {
  if (room(frames)) return -1;
  const int n = lame_encode_buffer_interleaved_ieee_float(gf, pcm, frames, mbuf, mcap);
  return n < 0 ? n : out_write(mbuf, n);
}

EMSCRIPTEN_KEEPALIVE int enc_finish(void) {
  if (room(0)) return -1;
  int n = lame_encode_flush(gf, mbuf, mcap);
  if (n < 0 || out_write(mbuf, n)) return -1;
  // the first frame was written as a placeholder for the tag
  unsigned char tag[2880];
  const size_t t = lame_get_lametag_frame(gf, tag, sizeof tag);
  if (t > 0 && t <= enc_out.len) memcpy(enc_out.p, tag, t);
  return 0;
}

EMSCRIPTEN_KEEPALIVE void enc_close(void) {
  if (gf) lame_close(gf);
  gf = NULL;
  free(mbuf);
  mbuf = NULL;
  mcap = 0;
  bufs_free();
}
