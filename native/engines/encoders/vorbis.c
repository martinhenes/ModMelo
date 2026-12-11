// Ogg Vorbis (libvorbis): a = quality -1…10 (×10 of vorbis_encode_init_vbr's -0.1…1.0)
#include "enc_common.h"
#include "ogg_out.h"
#include <vorbis/vorbisenc.h>

static ogg_stream_state os;
static vorbis_info vi;
static vorbis_comment vc;
static vorbis_dsp_state vd;
static vorbis_block vb;
static int ch, opened;

static int drain(void) {
  ogg_packet op;
  while (vorbis_analysis_blockout(&vd, &vb) == 1) {
    vorbis_analysis(&vb, NULL);
    vorbis_bitrate_addblock(&vb);
    while (vorbis_bitrate_flushpacket(&vd, &op)) {
      ogg_stream_packetin(&os, &op);
      if (ogg_pages(&os, 0)) return -1;
    }
  }
  return 0;
}

EMSCRIPTEN_KEEPALIVE int enc_open(int rate, int channels, int quality, int unused1, int unused2) {
  bufs_free();
  ch = channels;
  vorbis_info_init(&vi);
  float q = quality < -1 ? -0.1f : quality > 10 ? 1.f : quality / 10.f;
  if (vorbis_encode_init_vbr(&vi, ch, rate, q)) return -1;
  vorbis_comment_init(&vc);
  vorbis_analysis_init(&vd, &vi);
  vorbis_block_init(&vd, &vb);
  opened = 1;
  ogg_stream_init(&os, 0x4d6f644d);
  ogg_packet h, hc, hb;
  vorbis_analysis_headerout(&vd, &vc, &h, &hc, &hb);
  ogg_stream_packetin(&os, &h);
  ogg_stream_packetin(&os, &hc);
  ogg_stream_packetin(&os, &hb);
  return ogg_pages(&os, 1);
}

EMSCRIPTEN_KEEPALIVE int enc_write(const float *pcm, int frames) {
  float **b = vorbis_analysis_buffer(&vd, frames);
  for (int i = 0; i < frames; i++)
    for (int c = 0; c < ch; c++) b[c][i] = pcm[i * ch + c];
  vorbis_analysis_wrote(&vd, frames);
  return drain();
}

EMSCRIPTEN_KEEPALIVE int enc_finish(void) {
  vorbis_analysis_wrote(&vd, 0);
  if (drain()) return -1;
  return ogg_pages(&os, 1);
}

EMSCRIPTEN_KEEPALIVE void enc_close(void) {
  if (opened) {
    ogg_stream_clear(&os);
    vorbis_block_clear(&vb);
    vorbis_dsp_clear(&vd);
    vorbis_comment_clear(&vc);
    vorbis_info_clear(&vi);
  }
  opened = 0;
  bufs_free();
}
