/* Commodore 64 SID engine: libsidplayfp 3.1.2 + libresidfp 1.3.0 (GPL-2.0+).
   Emulation: reSIDfp (ReSIDfpBuilder); the bundled SIDLite is used only if
   reSIDfp cannot be set up. */
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "engine.h"
#include "sidplayfp/sidplayfp.h"
#include "sidplayfp/SidTune.h"
#include "sidplayfp/SidTuneInfo.h"
#include "sidplayfp/SidConfig.h"
#include "sidplayfp/SidInfo.h"
#include "builders/sidlite-builder/sidlite.h"
#include "builders/residfp-builder/residfp.h"

// Overridable for benchmarking: sampling method and forcing SIDLite.
#ifndef SID_SAMPLING
#  define SID_SAMPLING SidConfig::RESAMPLE_INTERPOLATE
#endif
#ifndef SID_FORCE_SIDLITE
#  define SID_FORCE_SIDLITE 0
#endif

namespace {

constexpr unsigned CYCLES = 5000;              // ~5 ms per emulation step
constexpr double MAX_SEEK_SECONDS = 15 * 60;   // bound for seek fast-forward (~45x realtime)

sidplayfp *engine = nullptr;
sidbuilder *builder = nullptr;
const char *emu_name = "";
SidTune *tune = nullptr;
std::vector<uint8_t> filedata;
std::vector<short> mixbuf;  // interleaved stereo int16 from the mixer
size_t mixlen = 0, mixpos = 0;
long long played = 0;  // frames delivered since subsong start
int rate = 48000;
int cur_sub = 0;
bool ended = false;
std::string err, info;

void set_error(const std::string &e) { err = e; }

bool is_rsid() {
  const SidTuneInfo *ti = tune ? tune->getInfo() : nullptr;
  return ti && (ti->compatibility() == SidTuneInfo::COMPATIBILITY_R64 ||
                ti->compatibility() == SidTuneInfo::COMPATIBILITY_BASIC);
}

std::string rsid_hint(const char *what) {
  std::string e = what ? what : "";
  if (is_rsid()) e = "RSID requires the C64 ROMs (" + e + ")";
  return e;
}

void free_engine() {
  if (engine) engine->load(nullptr);
  delete engine; engine = nullptr;
  delete builder; builder = nullptr;
}

/* Create the player with reSIDfp (or SIDLite) emulation. */
bool setup_engine(bool residfp) {
  free_engine();
  engine = new sidplayfp();
  if (residfp) {
    auto *b = new ReSIDfpBuilder("reSIDfp");  // filter curves left at library defaults
    builder = b;
    emu_name = "reSIDfp (libresidfp 1.3.0)";
  } else {
    builder = new SIDLiteBuilder("SIDLite");
    emu_name = "SIDLite (libsidplayfp 3.1.2)";
  }
  SidConfig cfg;
  cfg.frequency = (uint_least32_t)rate;
  cfg.samplingMethod = residfp ? SID_SAMPLING : SidConfig::INTERPOLATE;
  cfg.sidEmulation = builder;
  cfg.defaultC64Model = SidConfig::PAL;
  cfg.defaultSidModel = SidConfig::MOS6581;
  cfg.powerOnDelay = 0;  // fixed (default is random) -> deterministic restarts/seeks
  if (!engine->config(cfg)) { set_error(engine->error()); return false; }
  return true;
}

/* (Re)load the current subsong into the emulator. */
bool restart(int sub) {
  tune->selectSong(sub + 1);  // SID songs are 1-based
  if (!engine->load(tune)) { set_error(rsid_hint(engine->error())); return false; }
  for (unsigned i = 0; i < engine->installedSIDs(); i++) engine->filter(i, true);
  engine->initMixer(true);
  int need = engine->getBufSize(CYCLES);
  if (need < 2) need = 4096;
  mixbuf.assign(need + 16, 0);
  mixlen = mixpos = 0;
  played = 0;
  cur_sub = sub;
  ended = false;
  return true;
}

/* Run one emulation step; returns produced samples per chip or -1. */
int step(bool mix) {
  int n = engine->play(CYCLES);
  if (n < 0) { set_error(rsid_hint(engine->error())); ended = true; return -1; }
  if (mix) {
    mixlen = n > 0 ? engine->mix(mixbuf.data(), n) / 2 : 0;
    mixpos = 0;
  }
  return n;
}

void append_json_str(std::string &o, const char *s) {
  o += '"';
  for (const unsigned char *p = (const unsigned char *)(s ? s : ""); *p; p++) {
    unsigned c = *p;
    if (c == '"' || c == '\\') { o += '\\'; o += (char)c; }
    else if (c < 0x20) { char b[8]; snprintf(b, sizeof b, "\\u%04x", c); o += b; }
    else if (c >= 0x80) {  // SID header strings are Latin-1
      o += (char)(0xC0 | (c >> 6));
      o += (char)(0x80 | (c & 0x3F));
    } else o += (char)c;
  }
  o += '"';
}

std::string trim(const char *s) {
  std::string r = s ? s : "";
  while (!r.empty() && (r.back() == ' ' || r.back() == '\r' || r.back() == '\n')) r.pop_back();
  return r;
}

}  // namespace

extern "C" {

int eng_open(const uint8_t *data, int size, const char *ext, int sample_rate) {
  eng_close();
  err.clear();
  if (!data || size <= 0) { set_error("Empty file"); return -1; }
  rate = sample_rate > 0 ? sample_rate : 48000;
  filedata.assign(data, data + size);

  tune = new SidTune(filedata.data(), (uint_least32_t)filedata.size());
  if (!tune->getStatus()) {
    set_error(std::string("Unsupported file: ") + tune->statusString());
    eng_close();
    return -1;
  }
  const SidTuneInfo *ti = tune->getInfo();
  if (ti->compatibility() == SidTuneInfo::COMPATIBILITY_BASIC) {
    set_error("RSID requires the C64 ROMs (BASIC ROM not available)");
    eng_close();
    return -2;
  }

  int start = (int)ti->startSong() - 1;
  if (start < 0 || start >= (int)ti->songs()) start = 0;
  std::string residfp_err;
  bool ok = false;
  if (!SID_FORCE_SIDLITE) {
    ok = setup_engine(true) && restart(start);
    if (!ok) residfp_err = err;
  }
  if (!ok) {  // fallback: built-in SIDLite
    ok = setup_engine(false) && restart(start);
    if (!ok) {
      std::string e = residfp_err.empty() ? err : residfp_err + "; " + err;
      eng_close(); err = e; return -4;
    }
  }
  // Probe one step so RSID tunes that crash without ROMs report an error now.
  if (step(true) < 0) { std::string e = err; eng_close(); err = e; return -5; }
  return 0;
}

int eng_subsong_count(void) {
  return tune ? (int)tune->getInfo()->songs() : 0;
}

int eng_start(int sub) {
  if (!tune || !engine) return -1;
  if (sub < 0 || sub >= eng_subsong_count()) sub = 0;
  return restart(sub) ? 0 : -1;
}

int eng_render(float *out, int frames) {
  if (!engine || ended) return 0;
  int done = 0;
  int empty_steps = 0;
  while (done < frames) {
    if (mixpos >= mixlen) {
      if (step(true) < 0) break;
      if (mixlen == 0) { if (++empty_steps > 1000) break; continue; }
    }
    size_t n = mixlen - mixpos;
    if (n > (size_t)(frames - done)) n = frames - done;
    const short *src = mixbuf.data() + mixpos * 2;
    float *dst = out + done * 2;
    for (size_t i = 0; i < n * 2; i++) dst[i] = src[i] * (1.0f / 32768.0f);
    mixpos += n;
    done += (int)n;
  }
  played += done;
  return done;
}

double eng_duration(void) { return 0; }  // SID tunes have no length

int eng_seek(double seconds) {
  if (!tune || !engine) return -1;
  if (seconds < 0) seconds = 0;
  if (seconds > MAX_SEEK_SECONDS) seconds = MAX_SEEK_SECONDS;
  long long target = (long long)(seconds * rate);
  // Emulation can only run forwards: restart for backward seeks, otherwise
  // continue from the current position.
  if (target < played || ended) {
    if (!restart(cur_sub)) return -1;
  }
  long long skip = target - played;
  // drop what is already mixed
  long long avail = (long long)(mixlen - mixpos);
  if (skip <= avail) { mixpos += (size_t)skip; played = target; return 0; }
  skip -= avail;
  mixlen = mixpos = 0;
  // fast-forward without mixing, keep the last step to land exactly on target
  const long long margin = (long long)rate / 100 + 64;  // > samples per step
  while (skip > margin) {
    int n = step(false);
    if (n < 0) return -1;
    skip -= n;
  }
  while (skip > 0) {
    if (step(true) < 0) return -1;
    if ((long long)mixlen > skip) { mixpos = (size_t)skip; skip = 0; }
    else { skip -= (long long)mixlen; mixlen = mixpos = 0; }
  }
  played = target;
  return 0;
}

const char *eng_info(void) {
  if (!tune) return "{}";
  const SidTuneInfo *ti = tune->getInfo();
  std::string fmt = "Commodore 64";
  if (filedata.size() >= 6 && (!memcmp(filedata.data(), "PSID", 4) || !memcmp(filedata.data(), "RSID", 4))) {
    fmt += ' ';
    fmt.append((const char *)filedata.data(), 4);
    fmt += " v" + std::to_string(filedata[5]);
  } else if (ti->formatString()) {
    std::string f = ti->formatString();  // e.g. "C64 Sidplayer format (MUS)"
    if (f.compare(0, 4, "C64 ") == 0) f.erase(0, 4);
    fmt += " " + f;
  }

  const char *chip = "MOS 6581";
  switch (ti->sidModel(0)) {
    case SidTuneInfo::SIDMODEL_8580: chip = "MOS 8580"; break;
    case SidTuneInfo::SIDMODEL_ANY: chip = "MOS 6581/8580"; break;
    default: break;
  }
  const char *clock = "PAL";
  switch (ti->clockSpeed()) {
    case SidTuneInfo::CLOCK_NTSC: clock = "NTSC"; break;
    case SidTuneInfo::CLOCK_ANY: clock = "PAL/NTSC"; break;
    default: break;
  }
  int sids = ti->sidChips() > 0 ? ti->sidChips() : 1;

  std::string comment;
  for (unsigned i = 0; i < ti->numberOfCommentStrings(); i++) {
    if (!comment.empty()) comment += "\n";
    comment += trim(ti->commentString(i));
  }

  info = "{\"title\":";
  append_json_str(info, ti->numberOfInfoStrings() > 0 ? trim(ti->infoString(0)).c_str() : "");
  info += ",\"artist\":";
  append_json_str(info, ti->numberOfInfoStrings() > 1 ? trim(ti->infoString(1)).c_str() : "");
  info += ",\"copyright\":";
  append_json_str(info, ti->numberOfInfoStrings() > 2 ? trim(ti->infoString(2)).c_str() : "");
  info += ",\"format\":";
  append_json_str(info, fmt.c_str());
  info += ",\"system\":\"Commodore 64\",\"chip\":";
  append_json_str(info, chip);
  info += ",\"clock\":";
  append_json_str(info, clock);
  info += ",\"sids\":" + std::to_string(sids);
  info += ",\"channels\":" + std::to_string(3 * sids);
  info += ",\"startSong\":" + std::to_string(ti->startSong() > 0 ? ti->startSong() - 1 : 0);
  info += ",\"emulation\":";
  append_json_str(info, emu_name);
  info += ",\"comment\":";
  append_json_str(info, comment.c_str());
  info += ",\"subsongNames\":[]}";
  return info.c_str();
}

const char *eng_error(void) { return err.c_str(); }

void eng_close(void) {
  free_engine();
  delete tune; tune = nullptr;
  filedata.clear();
  mixbuf.clear();
  mixlen = mixpos = 0;
  ended = false;
}

}  // extern "C"
