// Ogg Opus (libopus): a = bitrate in kbit/s, b = 1 VBR / 0 CBR. The rate is one Opus takes
// (48 / 24 / 16 / 12 / 8 kHz); granule positions always count 48 kHz samples (RFC 7845).
#include "enc_common.h"
#include "ogg_out.h"
#include <opus.h>

static OpusEncoder *oe;
static ogg_stream_state os;
static int ch, rate, fsize, fill, mul, preskip;
static int64_t in48, coded48, packetno;
static float *frame;
static unsigned char pkt[4000];

static void le16(unsigned char *p, int v) { p[0] = v & 255; p[1] = (v >> 8) & 255; }
static void le32(unsigned char *p, uint32_t v) { le16(p, v & 0xffff); le16(p + 2, v >> 16); }

static int emit(const unsigned char *d, int n, int64_t granule, int eos) {
  ogg_packet op = { (unsigned char *)d, n, packetno == 0, eos, granule, packetno };
  packetno++;
  ogg_stream_packetin(&os, &op);
  return ogg_pages(&os, packetno <= 2 || eos);
}

static int code_frame(int eos) {
  const int n = opus_encode_float(oe, frame, fsize, pkt, sizeof pkt);
  if (n < 0) return -1;
  coded48 += (int64_t)fsize * mul;
  fill = 0;
  int64_t g = coded48;
  if (eos) g = preskip + in48; // end trimming: the decoder drops the padding
  return emit(pkt, n, g, eos);
}

EMSCRIPTEN_KEEPALIVE int enc_open(int r, int channels, int kbps, int vbr, int unused) {
  bufs_free();
  int err = 0;
  ch = channels;
  rate = r;
  mul = 48000 / rate;
  fsize = rate / 50; // 20 ms
  oe = opus_encoder_create(rate, ch, OPUS_APPLICATION_AUDIO, &err);
  if (!oe || err != OPUS_OK) return -1;
  opus_encoder_ctl(oe, OPUS_SET_BITRATE(kbps * 1000));
  opus_encoder_ctl(oe, OPUS_SET_VBR(vbr ? 1 : 0));
  opus_encoder_ctl(oe, OPUS_SET_COMPLEXITY(10));
  opus_int32 la = 0;
  opus_encoder_ctl(oe, OPUS_GET_LOOKAHEAD(&la));
  preskip = la * mul;
  frame = calloc((size_t)fsize * ch, sizeof *frame);
  fill = 0;
  in48 = coded48 = packetno = 0;
  ogg_stream_init(&os, 0x4d6f644d);
  unsigned char head[19];
  memcpy(head, "OpusHead", 8);
  head[8] = 1;
  head[9] = ch;
  le16(head + 10, preskip);
  le32(head + 12, rate);
  le16(head + 16, 0);
  head[18] = 0;
  const char *vendor = opus_get_version_string();
  const int vl = (int)strlen(vendor);
  unsigned char tags[8 + 4 + 256 + 4];
  memcpy(tags, "OpusTags", 8);
  le32(tags + 8, vl);
  memcpy(tags + 12, vendor, vl);
  le32(tags + 12 + vl, 0);
  return emit(head, sizeof head, 0, 0) || emit(tags, 16 + vl, 0, 0) ? -2 : 0;
}

EMSCRIPTEN_KEEPALIVE int enc_write(const float *pcm, int frames) {
  in48 += (int64_t)frames * mul;
  while (frames > 0) {
    int n = fsize - fill;
    if (n > frames) n = frames;
    memcpy(frame + (size_t)fill * ch, pcm, (size_t)n * ch * sizeof *frame);
    fill += n;
    pcm += (size_t)n * ch;
    frames -= n;
    if (fill == fsize && code_frame(0)) return -1;
  }
  return 0;
}

EMSCRIPTEN_KEEPALIVE int enc_finish(void) {
  // pad with silence until the pre-skip and every input sample are coded
  do {
    memset(frame + (size_t)fill * ch, 0, (size_t)(fsize - fill) * ch * sizeof *frame);
    fill = fsize;
    const int last = coded48 + (int64_t)fsize * mul >= preskip + in48;
    if (code_frame(last)) return -1;
    if (last) break;
  } while (1);
  return ogg_pages(&os, 1);
}

EMSCRIPTEN_KEEPALIVE void enc_close(void) {
  if (oe) opus_encoder_destroy(oe);
  oe = NULL;
  ogg_stream_clear(&os);
  free(frame);
  frame = NULL;
  bufs_free();
}
