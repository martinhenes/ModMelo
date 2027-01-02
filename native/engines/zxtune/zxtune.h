/* ZXTune as a reader of ZX Spectrum tracker modules (zxtune.cpp) for ayreg_engine.c */
#pragma once
#include <stdint.h>

#define ZX_MAX_FRAMES (50 * 60 * 120)   /* two hours at 50 Hz */

typedef struct {
  uint8_t *frames;   /* malloc: n_frames * 14 registers, R13 = 255 when it is not written */
  int n_frames;
  int loop;
  double hz;
  const char *format;
  char title[128], artist[128], tracker[128], comment[256];   /* UTF-8 */
} zx_song;

#ifdef __cplusplus
extern "C"
#endif
int zx_load(const uint8_t *data, int size, const char *ext, zx_song *song);
