/* FXM: Fuxoft AY Language, Frantisek Fuka's music bytecode for the ZX Spectrum 128 (1987-90).
   Format: github.com/fuxoft/fxmasm (MUSIC_FORMAT.md, opcodes in fxmasm.lua); behaviour as in
   the original Z80 playroutine (Sergey Bulba's Ay_Emul plays it the same way).

   File: "FXSM", the Z80 address A the data was compiled for, then the data that sits at A:
   three voice pointers and the voices. Each voice is a small program (notes, JUMP, CALL, LOOP,
   ENV = volume steps, VIB = period or semitone steps, TR = transpose…) run once per 50 Hz
   interrupt. The songs never end: the player is run until its whole state repeats, which
   gives the song's length and loop point exactly. When the voices loop at lengths that line up
   only after a long time, the song is as long as it takes every voice to come back to a state
   of its own it had before (each has played its part once). */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define FXM_STACK 16
#define FXM_MAX_TICKS (50 * 60 * 30)   /* no repeat within 30 minutes: stop there */
#define FXM_HASH_BITS 18

/* Periods of notes 1..84 (note 40 is C) */
static const uint16_t NOTES[84] = {
  0xfbf, 0xedc, 0xe07, 0xd3d, 0xc7f, 0xbcc, 0xb22, 0xa82, 0x9eb, 0x95d, 0x8d6, 0x857, 0x7df, 0x76e,
  0x703, 0x69f, 0x640, 0x5e6, 0x591, 0x541, 0x4f6, 0x4ae, 0x46b, 0x42c, 0x3f0, 0x3b7, 0x382, 0x34f,
  0x320, 0x2f3, 0x2c8, 0x2a1, 0x27b, 0x257, 0x236, 0x216, 0x1f8, 0x1dc, 0x1c1, 0x1a8, 0x190, 0x179,
  0x164, 0x150, 0x13d, 0x12c, 0x11b, 0x10b, 0xfc, 0xee, 0xe0, 0xd4, 0xc8, 0xbd, 0xb2, 0xa8, 0x9f,
  0x96, 0x8d, 0x85, 0x7e, 0x77, 0x70, 0x6a, 0x64, 0x5e, 0x59, 0x54, 0x4f, 0x4b, 0x47, 0x43, 0x3f,
  0x3b, 0x38, 0x35, 0x32, 0x2f, 0x2d, 0x2a, 0x28, 0x25, 0x23, 0x21
};

/* One voice. Only the fields here make up the player's state (compared to find the loop). */
typedef struct {
  uint16_t pc;           /* voice program */
  uint16_t env, env_at;  /* ENV data, the step playing */
  uint16_t vib, vib_at;  /* VIB data, the step playing */
  uint16_t tone;         /* period; 0 = rest */
  uint16_t stack[FXM_STACK];
  uint8_t sp;
  uint8_t wait;          /* interrupts left of the note */
  uint8_t vol, vol_wait; /* volume and interrupts left of it */
  uint8_t type;          /* TYPE: 8 tone, 1 noise, 0 both, 9 off (= mixer bits of the voice) */
  uint8_t note, tr;
  uint8_t legato, tied;  /* LEG+; the note after the first keeps its ENV */
  uint8_t semis;         /* VIB in TONE mode */
} Voice;

typedef struct {
  Voice v[3];
  uint8_t noise;
} State;

static uint8_t *mem;   /* the Z80's 64 KB with the data at its address */
static State st;

static uint8_t peek(uint16_t a) { return mem[a]; }
static uint16_t peek2(uint16_t a) { return (uint16_t)(mem[a] | mem[(uint16_t)(a + 1)] << 8); }
static uint16_t note_period(int n) { return NOTES[(n < 1 ? 1 : n > 84 ? 84 : n) - 1]; }

/* One interrupt of a voice; regs gets its period, volume and the noise */
static int run_voice(int i, uint8_t *regs) {
  Voice *v = &st.v[i];
  int first = 0;   /* a new note: its first interrupt has the pure period */
  if (!--v->wait) {
    for (int guard = 0;; guard++) {
      if (guard > 4096) return -1;   /* a voice with no notes */
      uint8_t op = peek(v->pc++);
      switch (op) {
        case 0x80: v->pc = peek2(v->pc); continue;                                   /* JUMP */
        case 0x81: if (v->sp >= FXM_STACK) return -1;                                 /* CALL */
                   v->stack[v->sp++] = (uint16_t)(v->pc + 2); v->pc = peek2(v->pc); continue;
        case 0x82: if (v->sp + 2 > FXM_STACK) return -1;                              /* LOOP n */
                   v->stack[v->sp++] = peek(v->pc++); v->stack[v->sp++] = v->pc; continue;
        case 0x83: if (v->sp < 2) return -1;                                          /* NEXT */
                   if (--v->stack[v->sp - 2] & 0xff) v->pc = v->stack[v->sp - 1];
                   else v->sp -= 2;
                   continue;
        case 0x84: st.noise = peek(v->pc++); continue;                                /* NOISE */
        case 0x85: v->type = peek(v->pc++); continue;                                 /* TYPE */
        case 0x86: v->vib = peek2(v->pc); v->pc += 2; continue;                       /* VIB */
        case 0x87: v->env = peek2(v->pc); v->pc += 2; continue;                       /* ENV */
        case 0x88: v->tr = peek(v->pc++); continue;                                   /* TR */
        case 0x89: if (!v->sp) return -1; v->pc = v->stack[--v->sp]; continue;        /* RET */
        case 0x8a: v->legato = 1; v->tied = 0; continue;                              /* LEG+ */
        case 0x8b: v->legato = 0; v->tied = 0; continue;                              /* LEG- */
        case 0x8c: v->pc += 2; continue;              /* EXTERNAL_CALL: Z80 code, not run */
        case 0x8d: st.noise = (st.noise + peek(v->pc++)) & 31; continue;              /* NOISE+ */
        case 0x8e: v->tr += peek(v->pc++); continue;                                  /* TR+ */
        case 0x8f: if (v->sp >= FXM_STACK) return -1; v->stack[v->sp++] = v->tr; continue;
        case 0x90: if (!v->sp) return -1; v->tr = (uint8_t)v->stack[--v->sp]; continue;
      }
      if (op > 0x54) continue;   /* not a note: skipped */
      if (op) {
        v->note = (uint8_t)(op + v->tr);
        v->tone = note_period(v->note);
        v->semis = 0;
      } else {
        v->tone = 0;
      }
      v->wait = peek(v->pc++);
      v->vib_at = v->vib;
      first = 1;
      if (!v->tied) {
        v->tied = v->legato;
        v->env_at = v->env;
        v->vol = peek(v->env_at++);
        v->vol_wait = peek(v->env_at++);
        goto out;
      }
      break;
    }
  }
  /* ENV: volume, interrupts (pairs) or 50..65 = volume 0..15 for one interrupt */
  if (!--v->vol_wait) {
    for (int guard = 0;; guard++) {
      if (guard > 64) return -1;
      uint8_t s = peek(v->env_at++);
      if (s == 0x80) { v->env_at = peek2(v->env_at); continue; }
      if (s < 0x1e) { v->vol = s; v->vol_wait = peek(v->env_at++); }
      else { v->vol = (uint8_t)(s - 0x32); v->vol_wait = 1; }
      break;
    }
  }
  /* VIB: from the second interrupt of a note on, a step a interrupt */
  if (v->tone && !first) {
    for (int guard = 0;; guard++) {
      if (guard > 64) return -1;
      uint8_t s = peek(v->vib_at++);
      if (s == 0x80) { v->vib_at = peek2(v->vib_at); continue; }
      if (s == 0x82) { v->semis = 1; continue; }
      if (s == 0x83) { v->semis = 0; continue; }
      if (s == 0x84) { v->type ^= 9; continue; }
      if (!v->semis) v->tone = (uint16_t)(v->tone + (int8_t)s);
      else { v->note = (uint8_t)(v->note + s); v->tone = note_period(v->note); }
      break;
    }
  }
out:
  regs[6] = st.noise & 31;
  regs[8 + i] = v->tone ? v->vol & 15 : 0;
  regs[2 * i] = v->tone & 0xff;
  regs[2 * i + 1] = (v->tone >> 8) & 0x0f;
  return 0;
}

/* FNV-1a of a voice's state (its stack only up to its depth) */
#define MIX(p, n) for (size_t k = 0; k < (n); k++) h = (h ^ ((const uint8_t *)(p))[k]) * 1099511628211ULL
static uint64_t voice_hash(const Voice *v) {
  uint64_t h = 1469598103934665603ULL;
  MIX(&v->pc, sizeof v->pc); MIX(&v->env, 2); MIX(&v->env_at, 2); MIX(&v->vib, 2); MIX(&v->vib_at, 2);
  MIX(&v->tone, 2); MIX(&v->sp, 1); MIX(v->stack, v->sp * 2u); MIX(&v->wait, 1); MIX(&v->vol, 1);
  MIX(&v->vol_wait, 1); MIX(&v->type, 1); MIX(&v->note, 1); MIX(&v->tr, 1); MIX(&v->legato, 1);
  MIX(&v->tied, 1); MIX(&v->semis, 1);
  return h;
}

/* The whole state: the three voices and the noise */
static uint64_t state_hash(const uint64_t *vh) {
  uint64_t h = 1469598103934665603ULL;
  MIX(vh, 3 * sizeof *vh);
  MIX(&st.noise, 1);
  return h;
}
#undef MIX

/* Open addressing table of hashes (0 = empty) -> the tick they were first seen at */
typedef struct { uint64_t *keys; int32_t *ticks; } Seen;
#define SEEN_MASK ((1u << FXM_HASH_BITS) - 1)
static int seen_alloc(Seen *t) {
  t->keys = (uint64_t *)calloc((size_t)1 << FXM_HASH_BITS, sizeof(uint64_t));
  t->ticks = (int32_t *)malloc(sizeof(int32_t) << FXM_HASH_BITS);
  return t->keys && t->ticks ? 0 : -1;
}
static void seen_free(Seen *t) { free(t->keys); free(t->ticks); }
/* The tick h was seen at, else -1 (and h is remembered as seen at tick n) */
static int seen(Seen *t, uint64_t h, int n) {
  h |= 1;
  uint32_t slot = (uint32_t)(h >> 20) & SEEN_MASK;
  while (t->keys[slot] && t->keys[slot] != h) slot = (slot + 1) & SEEN_MASK;
  if (t->keys[slot] == h) return t->ticks[slot];
  t->keys[slot] = h;
  t->ticks[slot] = n;
  return -1;
}

/* Runs the song into frames (14 registers each, R13 = 255: FXM never uses the envelope).
   *loop is the frame the song repeats from, -1 when it did not repeat within the limit.
   Returns 0, or -1 with *err set. */
int fxm_render(const uint8_t *d, int size, uint8_t **out, int *n_out, int *loop, const char **err) {
  *out = NULL; *n_out = 0; *loop = -1;
  if (size < 13 || memcmp(d, "FXSM", 4)) { *err = "Not an FXM file"; return -1; }
  mem = (uint8_t *)calloc(65536, 1);
  Seen all = { 0 }, one[3] = { { 0 } };
  int voice_end[3] = { -1, -1, -1 };   /* the tick each voice first came back to an earlier state */
  uint8_t *frames = (uint8_t *)malloc((size_t)FXM_MAX_TICKS * 14);
  int rc = -1, n = 0, ok = seen_alloc(&all) == 0;
  for (int i = 0; i < 3; i++) ok = ok && seen_alloc(&one[i]) == 0;
  if (!mem || !ok || !frames) { *err = "Out of memory"; goto done; }
  uint16_t base = (uint16_t)(d[4] | d[5] << 8);
  for (int i = 6; i < size; i++) mem[(uint16_t)(base + i - 6)] = d[i];

  memset(&st, 0, sizeof st);
  for (int i = 0; i < 3; i++) {
    st.v[i].pc = peek2((uint16_t)(base + 2 * i));
    st.v[i].wait = 1;
    st.v[i].type = 8;
  }
  uint8_t regs[14] = { 0 };
  for (; n < FXM_MAX_TICKS; n++) {
    /* the state before frame n: seen before? then frame n repeats that frame */
    uint64_t vh[3];
    for (int i = 0; i < 3; i++) {
      vh[i] = voice_hash(&st.v[i]);
      if (voice_end[i] < 0 && seen(&one[i], vh[i], n) >= 0) voice_end[i] = n;
    }
    int at = seen(&all, state_hash(vh), n);
    if (at >= 0) { *loop = at; break; }

    for (int i = 0; i < 3; i++)
      if (run_voice(i, regs) != 0) { *loop = -1; goto stop; }
    regs[7] = (uint8_t)((st.v[2].type << 2 | st.v[1].type << 1 | st.v[0].type) & 0x3f);
    uint8_t *f = frames + n * 14;
    memcpy(f, regs, 13);
    f[11] = f[12] = 0;
    f[13] = 255;
  }
stop:
  if (!n) { *err = "This FXM file has no music"; goto done; }
  if (*loop < 0 && voice_end[0] > 0 && voice_end[1] > 0 && voice_end[2] > 0) {
    int end = voice_end[0];
    if (voice_end[1] > end) end = voice_end[1];
    if (voice_end[2] > end) end = voice_end[2];
    n = end;
    *loop = 0;
  }
  *out = (uint8_t *)realloc(frames, (size_t)n * 14);
  if (!*out) *out = frames;
  frames = NULL;
  *n_out = n;
  rc = 0;
done:
  free(frames);
  seen_free(&all);
  for (int i = 0; i < 3; i++) seen_free(&one[i]);
  free(mem);
  mem = NULL;
  return rc;
}
