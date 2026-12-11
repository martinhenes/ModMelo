/*
 * AY view (src/renderer/renderer.js): what an AY-3-8910 / YM2149 engine reports with
 *   int eng_ay_regs(uint8_t *out)        -> number of chips, AY_SNAP bytes per chip
 *   void eng_mute(int chip, int ch, int on)  channel A/B/C (0-2) of a chip off/on
 *
 * Per chip: 0..13 registers R0..R13 (R13 the last envelope shape written), 14 envelope
 * level 0..31, 15 flags (AY_YM: a YM2149), 16..19 the chip's clock in Hz (little endian).
 */
#pragma once
#include <stdint.h>

#define AY_SNAP 20
#define AY_MAX_CHIPS 3
#define AY_YM 1

/* Envelope level (0..31) of a shape at step idx of its three 32-step segments (0..95) */
static inline int ay_env_level(int shape, int idx) {
  /* segments: 0 falling, 1 rising, 2 low, 3 high */
  static const uint8_t seg[16][3] = {
    {0, 2, 2}, {0, 2, 2}, {0, 2, 2}, {0, 2, 2}, {1, 2, 2}, {1, 2, 2}, {1, 2, 2}, {1, 2, 2},
    {0, 0, 0}, {0, 2, 2}, {0, 1, 0}, {0, 3, 3}, {1, 1, 1}, {1, 3, 3}, {1, 0, 1}, {1, 2, 2},
  };
  if (idx < 0) idx = 0;
  if (idx > 95) idx = 95;
  int s = seg[shape & 15][idx / 32], i = idx % 32;
  return s == 0 ? 31 - i : s == 1 ? i : s == 2 ? 0 : 31;
}

static inline void ay_snap_put(uint8_t *o, const uint8_t *regs14, int shape, int env, int flags, uint32_t clock) {
  for (int i = 0; i < 13; i++) o[i] = regs14[i];
  o[13] = (uint8_t)(shape & 15);
  o[14] = (uint8_t)(env < 0 ? 0 : env > 31 ? 31 : env);
  o[15] = (uint8_t)flags;
  o[16] = clock & 0xff;
  o[17] = (clock >> 8) & 0xff;
  o[18] = (clock >> 16) & 0xff;
  o[19] = (clock >> 24) & 0xff;
}
