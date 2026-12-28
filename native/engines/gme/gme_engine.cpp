/* Game Music Emu engine (libgme 0.6.5, LGPL-2.1+): NSF/NSFE/GBS/GYM/HES/KSS/SAP/SPC/VGM/VGZ/AY. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <string>
#include <zlib.h>
#include <new>
#include <stddef.h>
#include <stdint.h>
#include <assert.h>
#include <limits.h>
#include "engine.h"
#include "ay_regs.h"
#include "gme.h"
/* The AY view reads the AY chip of a ZX Spectrum / Amstrad CPC .ay file: its members are private */
#define private public
#define protected public
#include "Ay_Emu.h"
#undef private
#undef protected

static Music_Emu *emu = NULL;
static uint8_t *filebuf = NULL;
static int filelen = 0;
static int rate = 48000;
static int cur = 0;
static int fade_start_ms = 0, fade_len_ms = 0; /* fade_start_ms 0 = no fade */
static double duration = 0;
static short *pcm = NULL;
static int pcm_cap = 0;
static std::string info;
static std::string err;
static int muted = 0;   /* voices switched off (bits), kept for the next subsongs */

static void apply_mutes(void) {
  if (emu) gme_mute_voices(emu, muted);
}

/* The AY chip, for .ay files */
static Ay_Emu *ay_emu(void) {
  return emu && gme_type(emu) == gme_ay_type ? static_cast<Ay_Emu *>(emu) : NULL;
}

static const int DEFAULT_FADE_MS = 8000;

/* Options (eng_set_option): 1 surround echo 0..1, 2 tempo 0.5..2, 3 accurate emulation 0/1,
   90 (OPT_LOOP, the same in every engine that has it) play on over the end: repeat one */
static const int OPT_LOOP = 90;
static int looping = 0;
enum { OPT_SURROUND = 1, OPT_TEMPO = 2, OPT_ACCURACY = 3, OPT_COUNT = 4 };
static double opts[OPT_COUNT] = { 0, 0, 1, 0 };

static void apply_live(void) {
  if (!emu) return;
  gme_set_stereo_depth(emu, opts[OPT_SURROUND]);
  gme_set_tempo(emu, opts[OPT_TEMPO] > 0 ? opts[OPT_TEMPO] : 1.0);
}

/* ---------- JSON helpers ---------- */

/* Length of a valid UTF-8 sequence starting at s, or 0 if invalid. */
static int utf8_len(const unsigned char *s) {
  unsigned char c = s[0];
  int n;
  unsigned int cp;
  if (c < 0xC2) return 0;
  if (c < 0xE0) { n = 2; cp = c & 0x1F; }
  else if (c < 0xF0) { n = 3; cp = c & 0x0F; }
  else if (c < 0xF5) { n = 4; cp = c & 0x07; }
  else return 0;
  for (int i = 1; i < n; i++) {
    if ((s[i] & 0xC0) != 0x80) return 0;
    cp = (cp << 6) | (s[i] & 0x3F);
  }
  if ((n == 3 && cp < 0x800) || (n == 4 && (cp < 0x10000 || cp > 0x10FFFF)) ||
      (cp >= 0xD800 && cp <= 0xDFFF)) return 0;
  return n;
}

static void json_str(std::string &dst, const char *s) {
  dst += '"';
  if (s) {
    const unsigned char *p = (const unsigned char *)s;
    while (*p) {
      unsigned char c = *p;
      if (c == '"' || c == '\\') { dst += '\\'; dst += (char)c; p++; }
      else if (c < 0x20 || c == 0x7F) {
        char b[8]; snprintf(b, sizeof b, "\\u%04x", c); dst += b; p++;
      } else if (c >= 0x80) {
        int n = utf8_len(p);
        if (n) { dst.append((const char *)p, n); p += n; }
        else { dst += '?'; p++; } /* Latin-1 / Shift-JIS bytes */
      } else { dst += (char)c; p++; }
    }
  }
  dst += '"';
}

static void json_kv(std::string &dst, const char *key, const char *val) {
  if (dst.size() > 1) dst += ',';
  json_str(dst, key);
  dst += ':';
  json_str(dst, val);
}

static int blank(const char *s) {
  if (!s) return 1;
  for (; *s; s++) if (*s != ' ' && *s != '\t') return 0;
  return 1;
}

/* ---------- playback ---------- */

static void apply_fade(void) {
  if (!emu || fade_start_ms <= 0) return;
  if (looping) {
    gme_set_fade_msecs(emu, 3 * 3600 * 1000, fade_len_ms);   /* never, as far as a listener goes */
    return;
  }
  /* after some passes of a repeat: the fade of the pass that plays now */
  int pass = fade_start_ms + fade_len_ms;
  gme_set_fade_msecs(emu, gme_tell(emu) / pass * pass + fade_start_ms, fade_len_ms);
}

int eng_open(const uint8_t *data, int size, const char *ext, int sample_rate) {
  eng_close();
  muted = 0;   /* every file starts with all voices on */
  rate = sample_rate > 0 ? sample_rate : 48000;
  if (!data || size < 4) { err = "File too small"; return -1; }
  filelen = size;
  filebuf = (uint8_t *)malloc(size);
  if (!filebuf) { err = "Out of memory"; return -1; }
  memcpy(filebuf, data, size);

  /* Identify by header magic first, then fall back to the extension. */
  gme_type_t type = gme_identify_extension(gme_identify_header(filebuf));
  if (!type && ext && *ext) type = gme_identify_extension(ext);
  if (!type) { err = "Unrecognized file format"; eng_close(); return -1; }

  emu = gme_new_emu(type, rate);
  if (!emu) { err = "Out of memory"; eng_close(); return -1; }
  gme_enable_accuracy(emu, opts[OPT_ACCURACY] != 0);
  gme_err_t e = gme_load_data(emu, filebuf, filelen);
  if (e) { err = e; eng_close(); return -1; }
  gme_ignore_silence(emu, 0);
  apply_live();
  if (gme_track_count(emu) < 1) { err = "File contains no tracks"; eng_close(); return -1; }
  return eng_start(0);
}

int eng_subsong_count(void) { return emu ? gme_track_count(emu) : 0; }

int eng_start(int sub) {
  if (!emu) return -1;
  if (sub < 0 || sub >= gme_track_count(emu)) sub = 0;
  cur = sub;
  fade_start_ms = fade_len_ms = 0;
  duration = 0;

  gme_info_t *ti = NULL;
  if (!gme_track_info(emu, &ti, sub) && ti) {
    int len = ti->length;
    if (len <= 0 && (ti->loop_length > 0 || ti->intro_length > 0)) {
      int intro = ti->intro_length > 0 ? ti->intro_length : 0;
      int loop = ti->loop_length > 0 ? ti->loop_length : 0;
      len = intro + 2 * loop;
    }
    if (len > 0) {
      fade_start_ms = len;
      fade_len_ms = ti->fade_length > 0 ? ti->fade_length : DEFAULT_FADE_MS;
      duration = (fade_start_ms + fade_len_ms) / 1000.0;
      /* A logged stream (VGM/GYM) without a loop simply stops at its length. */
      const char *x = gme_type_extension(gme_type(emu));
      if (ti->loop_length <= 0 && (!strcmp(x, "VGM") || !strcmp(x, "VGZ") || !strcmp(x, "GYM"))) {
        fade_len_ms = 500;
        duration = fade_start_ms / 1000.0;
      }
    }
    gme_free_info(ti);
  }

  gme_err_t e = gme_start_track(emu, sub);
  if (e && !gme_track_ended(emu)) { err = e; return -1; }
  apply_fade();
  return 0;
}

int eng_render(float *out, int frames) {
  if (!emu || frames <= 0) return 0;
  if (gme_track_ended(emu)) return 0;
  if (pcm_cap < frames * 2) {
    free(pcm);
    pcm_cap = frames * 2;
    pcm = (short *)malloc(pcm_cap * sizeof(short));
    if (!pcm) { pcm_cap = 0; err = "Out of memory"; return 0; }
  }
  gme_err_t e = gme_play(emu, frames * 2, pcm);
  if (e) { err = e; return 0; }
  for (int i = 0; i < frames * 2; i++) out[i] = pcm[i] / 32768.0f;
  return frames;
}

double eng_duration(void) { return duration; }

int eng_seek(double seconds) {
  if (!emu) return -1;
  if (seconds < 0) seconds = 0;
  gme_err_t e = gme_seek(emu, (int)(seconds * 1000.0));
  if (e) { err = e; return -1; }
  apply_fade(); /* seeking backwards restarts the track, which clears the fade */
  return 0;
}

/* ---------- metadata ---------- */

struct FormatDesc { const char *ext, *format, *system, *chip; };
static const FormatDesc formats[] = {
  { "AY",   "ZX Spectrum AY",   "ZX Spectrum",               "AY-3-8910" },
  { "GBS",  "Game Boy GBS",     "Game Boy",                  "DMG APU (LR35902)" },
  { "GYM",  "Sega GYM",         "Sega Genesis",              "YM2612 + SN76489" },
  { "HES",  "PC Engine HES",    "PC Engine / TurboGrafx-16", "HuC6280 PSG" },
  { "KSS",  "MSX KSS",          "MSX",                       "AY-3-8910 + Konami SCC" },
  { "NSF",  "Nintendo NSF",     "NES",                       "Ricoh 2A03" },
  { "NSFE", "Nintendo NSFE",    "NES",                       "Ricoh 2A03" },
  { "SAP",  "Atari SAP",        "Atari 8-bit",               "POKEY" },
  { "SPC",  "SNES SPC",         "SNES",                      "Sony SPC700 / S-DSP" },
  { "VGM",  "Sega VGM",         "Sega Master System",        "SN76489" },
  { "VGZ",  "Sega VGZ",         "Sega Master System",        "SN76489" },
};

static uint32_t le32(const uint8_t *p) { return p[0] | (p[1] << 8) | (p[2] << 16) | ((uint32_t)p[3] << 24); }

/* NSF expansion-chip byte (offset 0x7B in NSF header; inside INFO chunk for NSFE). */
static std::string nes_chips(int bits) {
  std::string s = "Ricoh 2A03";
  if (bits & 0x01) s += " + VRC6";
  if (bits & 0x02) s += " + VRC7";
  if (bits & 0x04) s += " + FDS";
  if (bits & 0x08) s += " + MMC5";
  if (bits & 0x10) s += " + Namco 163";
  if (bits & 0x20) s += " + Sunsoft 5B";
  return s;
}

static int nsfe_chip_bits(void) {
  /* chunks: len(4) id(4) data; INFO data byte 7 = expansion bits */
  int pos = 4;
  while (pos + 8 <= filelen) {
    uint32_t len = le32(filebuf + pos);
    const uint8_t *id = filebuf + pos + 4;
    if (!memcmp(id, "INFO", 4)) return len > 7 && pos + 8 + 7 < filelen ? filebuf[pos + 8 + 7] : 0;
    if (!memcmp(id, "NEND", 4) || len > (uint32_t)filelen) break;
    pos += 8 + len;
  }
  return 0;
}

/* Read the first bytes of a VGM (decompressing VGZ) to learn which chips are clocked. */
static void vgm_chips(std::string &chip, std::string &system) {
  uint8_t hdr[0x40];
  int n = 0;
  if (filelen >= 2 && filebuf[0] == 0x1F && filebuf[1] == 0x8B) {
    z_stream zs;
    memset(&zs, 0, sizeof zs);
    if (inflateInit2(&zs, 16 + MAX_WBITS) != Z_OK) return;
    zs.next_in = filebuf; zs.avail_in = filelen;
    zs.next_out = hdr; zs.avail_out = sizeof hdr;
    int r = inflate(&zs, Z_SYNC_FLUSH);
    n = (r == Z_OK || r == Z_STREAM_END) ? (int)(sizeof hdr - zs.avail_out) : 0;
    inflateEnd(&zs);
  } else {
    n = filelen < (int)sizeof hdr ? filelen : (int)sizeof hdr;
    memcpy(hdr, filebuf, n);
  }
  if (n < 0x30 || memcmp(hdr, "Vgm ", 4)) return;
  uint32_t ver = le32(hdr + 0x08);
  uint32_t sn = le32(hdr + 0x0C), opll = le32(hdr + 0x10);
  uint32_t opn2 = ver >= 0x110 ? le32(hdr + 0x2C) : 0;
  if (ver < 0x110 && opll > 5000000) { opn2 = opll; opll = 0; } /* pre-1.10: YM2612 clock lived here */
  chip.clear();
  if (opn2) chip += "YM2612";
  if (sn) { if (!chip.empty()) chip += " + "; chip += "SN76489"; }
  if (opll) { if (!chip.empty()) chip += " + "; chip += "YM2413"; }
  if (opn2) system = "Sega Genesis";
  else if (opll) system = "Sega Master System (FM)";
  else system = "Sega Master System";
}

const char *eng_info(void) {
  if (!emu) return "{}";
  const char *ext = gme_type_extension(gme_type(emu));
  if (!strcmp(ext, "VGM") && filebuf[0] == 0x1F && filebuf[1] == 0x8B) ext = "VGZ";
  const FormatDesc *fd = NULL;
  for (size_t i = 0; i < sizeof formats / sizeof formats[0]; i++)
    if (!strcmp(formats[i].ext, ext)) fd = &formats[i];

  std::string format = fd ? fd->format : ext;
  std::string system = fd ? fd->system : gme_type_system(gme_type(emu));
  std::string chip = fd ? fd->chip : "";
  if (!strcmp(ext, "NSF") && filelen > 0x7B) chip = nes_chips(filebuf[0x7B]);
  else if (!strcmp(ext, "NSFE")) chip = nes_chips(nsfe_chip_bits());
  else if (!strcmp(ext, "VGM") || !strcmp(ext, "VGZ")) vgm_chips(chip, system);

  gme_info_t *ti = NULL;
  gme_track_info(emu, &ti, cur);

  info = "{";
  if (ti) {
    const char *title = !blank(ti->song) ? ti->song : ti->game;
    json_kv(info, "title", title);
    json_kv(info, "game", ti->game);
    json_kv(info, "artist", ti->author);
    json_kv(info, "copyright", ti->copyright);
    json_kv(info, "comment", ti->comment);
    json_kv(info, "dumper", ti->dumper);
    /* VGM/GYM tags name the actual machine (Master System, Game Gear, Mega Drive...). */
    if (!blank(ti->system) && (!strcmp(ext, "VGM") || !strcmp(ext, "VGZ") || !strcmp(ext, "GYM")))
      system = ti->system;
  } else {
    json_kv(info, "title", "");
    json_kv(info, "artist", "");
    json_kv(info, "copyright", "");
    json_kv(info, "comment", "");
  }
  json_kv(info, "format", format.c_str());
  json_kv(info, "system", system.c_str());
  json_kv(info, "chip", chip.c_str());
  char b[64];
  snprintf(b, sizeof b, ",\"channels\":%d,\"ay\":%d", gme_voice_count(emu), ay_emu() ? 1 : 0);
  info += b;
  if (ti) gme_free_info(ti);

  /* Per-track names (only if at least one track has its own name). */
  int count = gme_track_count(emu);
  std::string names = "[";
  int any = 0;
  for (int i = 0; i < count; i++) {
    gme_info_t *t = NULL;
    const char *nm = "";
    if (!gme_track_info(emu, &t, i) && t && !blank(t->song)) { nm = t->song; any = 1; }
    if (i) names += ',';
    json_str(names, nm);
    if (t) gme_free_info(t);
  }
  names += "]";
  info += ",\"subsongNames\":";
  info += any ? names : "[]";
  info += "}";
  return info.c_str();
}

const char *eng_error(void) { return err.c_str(); }

/* Set an option; 1 = it takes eng_reconfigure() to apply to the loaded song */
extern "C" EMSCRIPTEN_KEEPALIVE int eng_set_option(int key, double value) {
  if (key == OPT_LOOP) {
    if (looping != (value != 0)) { looping = value != 0; apply_fade(); }
    return 2;
  }
  if (key <= 0 || key >= OPT_COUNT || opts[key] == value) return 0;
  opts[key] = value;
  if (!emu) return 0;
  if (key == OPT_ACCURACY) return 1;
  apply_live();
  return 0;
}

/* Set the emulator up again (accuracy) and restart the subsong; the app seeks back */
extern "C" EMSCRIPTEN_KEEPALIVE int eng_reconfigure(void) {
  if (!emu || !filebuf) return -1;
  gme_type_t type = gme_type(emu);
  gme_delete(emu);
  emu = gme_new_emu(type, rate);
  if (!emu) { err = "Out of memory"; return -1; }
  gme_enable_accuracy(emu, opts[OPT_ACCURACY] != 0);
  gme_err_t e = gme_load_data(emu, filebuf, filelen);
  if (e) { err = e; return -1; }
  gme_ignore_silence(emu, 0);
  apply_live();
  apply_mutes();
  return eng_start(cur);
}

/* AY view: the registers of the AY chip of an .ay file (see ay_regs.h) */
extern "C" EMSCRIPTEN_KEEPALIVE int eng_ay_regs(uint8_t *out) {
  Ay_Emu *a = ay_emu();
  if (!a) return 0;
  Ay_Apu &apu = a->apu;
  int i = apu.env.pos + 48;   /* 16-step segments: 0..47 */
  if (i < 0) i = 0;
  if (i > 47) i = 47;
  int env = apu.env.wave ? ay_env_level(apu.regs[13], (i / 16) * 32 + (i % 16) * 2 + 1) : 0;
  ay_snap_put(out, apu.regs, apu.regs[13], env, 0, a->cpc_mode ? 1000000 : 1773450);
  return 1;
}

/* Voice (0-2 the AY channels, 3 the beeper of an .ay file) off/on */
extern "C" EMSCRIPTEN_KEEPALIVE void eng_mute(int chip, int voice, int on) {
  if (chip != 0 || voice < 0 || voice > 7) return;
  if (on) muted |= 1 << voice;
  else muted &= ~(1 << voice);
  apply_mutes();
}

void eng_close(void) {
  if (emu) gme_delete(emu);
  emu = NULL;
  free(filebuf); filebuf = NULL; filelen = 0;
  free(pcm); pcm = NULL; pcm_cap = 0;
  duration = 0;
  fade_start_ms = fade_len_ms = 0;
  cur = 0;
}
