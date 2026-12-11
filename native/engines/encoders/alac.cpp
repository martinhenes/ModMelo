// ALAC (Apple's encoder), raw packets of 4096 frames for an MP4 file: a = bits (16 / 24)
#include <emscripten/emscripten.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
extern "C" {
#include "enc_common.h"
}
#include "ALACEncoder.h"
#include "ALACAudioTypes.h"
#include "ALACBitUtilities.h"

static ALACEncoder *ae;
static AudioFormatDescription inFmt, outFmt;
static int ch, bits, fill;
static const int FRAMES = kALACDefaultFramesPerPacket;
static uint8_t *ibuf, *obuf;
static int obytes;

static int put(int frames) {
  int32_t n = frames * ch * (bits / 8);
  if (ae->Encode(inFmt, outFmt, ibuf, obuf, &n) != ALAC_noErr) return -1;
  return out_packet(obuf, n);
}

extern "C" {
EMSCRIPTEN_KEEPALIVE int enc_open(int rate, int channels, int b, int, int) {
  bufs_free();
  ch = channels;
  bits = b == 24 ? 24 : 16;
  memset(&inFmt, 0, sizeof inFmt);
  inFmt.mSampleRate = rate;
  inFmt.mFormatID = kALACFormatLinearPCM;
  inFmt.mFormatFlags = kALACFormatFlagIsSignedInteger | kALACFormatFlagIsPacked;
  inFmt.mBytesPerPacket = inFmt.mBytesPerFrame = ch * (bits / 8);
  inFmt.mFramesPerPacket = 1;
  inFmt.mChannelsPerFrame = ch;
  inFmt.mBitsPerChannel = bits;
  memset(&outFmt, 0, sizeof outFmt);
  outFmt.mSampleRate = rate;
  outFmt.mFormatID = kALACFormatAppleLossless;
  outFmt.mFormatFlags = bits == 24 ? 3 : 1; // kTestFormatFlag_24BitSourceData / _16Bit
  outFmt.mFramesPerPacket = FRAMES;
  outFmt.mChannelsPerFrame = ch;
  ae = new ALACEncoder;
  ae->SetFrameSize(FRAMES);
  if (ae->InitializeEncoder(outFmt) != ALAC_noErr) return -1;
  uint32_t size = ae->GetMagicCookieSize(ch);
  if (buf_reserve(&enc_cfg, size)) return -2;
  ae->GetMagicCookie(enc_cfg.p, &size);
  enc_cfg.len = size;
  ibuf = (uint8_t *)malloc((size_t)FRAMES * ch * 4);
  obytes = FRAMES * ch * 4 + kALACMaxEscapeHeaderBytes;
  obuf = (uint8_t *)malloc(obytes);
  fill = 0;
  return ibuf && obuf ? 0 : -3;
}

EMSCRIPTEN_KEEPALIVE int enc_write(const float *pcm, int frames) {
  const int bytes = bits / 8;
  while (frames > 0) {
    int n = FRAMES - fill;
    if (n > frames) n = frames;
    uint8_t *d = ibuf + (size_t)fill * ch * bytes;
    for (int i = 0; i < n * ch; i++) {
      const int32_t v = f2i(pcm[i], bits);
      for (int k = 0; k < bytes; k++) *d++ = (uint8_t)(v >> (8 * k)); // little-endian
    }
    fill += n;
    pcm += (size_t)n * ch;
    frames -= n;
    if (fill == FRAMES) {
      if (put(FRAMES)) return -1;
      fill = 0;
    }
  }
  return 0;
}

EMSCRIPTEN_KEEPALIVE int enc_finish(void) {
  if (fill && put(fill)) return -1;
  fill = 0;
  return 0;
}

EMSCRIPTEN_KEEPALIVE void enc_close(void) {
  delete ae;
  ae = nullptr;
  free(ibuf);
  free(obuf);
  ibuf = obuf = nullptr;
  bufs_free();
}
}
