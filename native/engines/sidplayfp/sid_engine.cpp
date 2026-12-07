/* Commodore 64 SID engine: libsidplayfp 3.1.2 + libresidfp 1.3.0 (GPL-2.0+).
   Emulation, picked with eng_set_option(OPT_EMU): reSIDfp (ReSIDfpBuilder, default),
   the classic reSID 1.0 from VICE (ReSIDBuilder, ported from libsidplayfp 2.9.0, see
   resid-builder/) or the light SIDLite. SIDLite is also the fallback when the chosen
   emulation cannot be set up.

   Options (eng_set_option): the SID model and C64 clock (automatic = as the tune says),
   filter, digi boost, sampling quality, reSIDfp's filter curves and combined waveforms,
   reSID's 6581 filter bias. eng_set_option() returns 1 when the option needs
   eng_reconfigure() (a C64 restart; the app then seeks back), 0 when applied at once. */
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
#include "resid-builder/resid.h"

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

enum { EMU_RESIDFP = 0, EMU_RESID = 1, EMU_SIDLITE = 2 };
enum {
  OPT_EMU = 0, OPT_MODEL = 1, OPT_CLOCK = 2, OPT_FILTER = 3, OPT_DIGIBOOST = 4, OPT_SAMPLING = 5,
  OPT_F6581_CURVE = 6, OPT_F8580_CURVE = 7, OPT_F6581_RANGE = 8, OPT_CWS = 9, OPT_BIAS = 10, OPT_COUNT
};
// Defaults: reSIDfp, model/clock as the tune says (6581/PAL when it does not), filter on,
// no digi boost, resampling, filter curves at the library's 0.5, average waveforms, no bias
double opts[OPT_COUNT] = { EMU_RESIDFP, 0, 0, 1, 0, 1, 0.5, 0.5, 0.5, 0, 0 };
int emu_used = EMU_RESIDFP;
bool muted[3][4] = {};  // SID chip x voice (3 = samples), kept across restarts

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

SidConfig::sid_cw_t cws_of(double v) {
  return v >= 2 ? SidConfig::STRONG : v >= 1 ? SidConfig::WEAK : SidConfig::AVERAGE;
}

/* Options that change a running emulation without a restart */
void apply_live() {
  if (!builder) return;
  if (emu_used == EMU_RESIDFP) {
    auto *b = static_cast<ReSIDfpBuilder *>(builder);
    b->filter6581Curve(opts[OPT_F6581_CURVE]);
    b->filter8580Curve(opts[OPT_F8580_CURVE]);
    b->filter6581Range(opts[OPT_F6581_RANGE]);
    b->combinedWaveformsStrength(cws_of(opts[OPT_CWS]));
  } else if (emu_used == EMU_RESID) {
    static_cast<ReSIDBuilder *>(builder)->bias(opts[OPT_BIAS]);
  }
  if (engine && tune)
    for (unsigned i = 0; i < engine->installedSIDs(); i++) engine->filter(i, opts[OPT_FILTER] != 0);
}

/* Create the player with the given emulation */
bool setup_engine(int emu) {
  free_engine();
  engine = new sidplayfp();
  emu_used = emu;
  if (emu == EMU_RESIDFP) {
    auto *b = new ReSIDfpBuilder("reSIDfp");
    b->filter6581Curve(opts[OPT_F6581_CURVE]);
    b->filter8580Curve(opts[OPT_F8580_CURVE]);
    b->filter6581Range(opts[OPT_F6581_RANGE]);
    b->combinedWaveformsStrength(cws_of(opts[OPT_CWS]));
    builder = b;
    emu_name = "reSIDfp (libresidfp 1.3.0)";
  } else if (emu == EMU_RESID) {
    auto *b = new ReSIDBuilder("reSID");
    b->bias(opts[OPT_BIAS]);
    builder = b;
    emu_name = "reSID 1.0 (VICE)";
  } else {
    builder = new SIDLiteBuilder("SIDLite");
    emu_name = "SIDLite (libsidplayfp 3.1.2)";
  }
  SidConfig cfg;
  cfg.frequency = (uint_least32_t)rate;
  cfg.samplingMethod = emu == EMU_SIDLITE ? SidConfig::INTERPOLATE
    : opts[OPT_SAMPLING] != 0 ? SidConfig::RESAMPLE_INTERPOLATE : SidConfig::INTERPOLATE;
  cfg.sidEmulation = builder;
  const int clock = (int)opts[OPT_CLOCK], model = (int)opts[OPT_MODEL];
  cfg.defaultC64Model = clock == 2 ? SidConfig::NTSC : SidConfig::PAL;
  cfg.forceC64Model = clock != 0;
  cfg.defaultSidModel = model == 2 ? SidConfig::MOS8580 : SidConfig::MOS6581;
  cfg.forceSidModel = model != 0;
  cfg.digiBoost = opts[OPT_DIGIBOOST] != 0;
  cfg.powerOnDelay = 0;  // fixed (default is random) -> deterministic restarts/seeks
  if (!engine->config(cfg)) { set_error(engine->error()); return false; }
  return true;
}

/* (Re)load the current subsong into the emulator. */
bool restart(int sub) {
  tune->selectSong(sub + 1);  // SID songs are 1-based
  if (!engine->load(tune)) { set_error(rsid_hint(engine->error())); return false; }
  for (unsigned i = 0; i < engine->installedSIDs(); i++) {
    engine->filter(i, opts[OPT_FILTER] != 0);
    for (unsigned v = 0; v < 4 && i < 3; v++) engine->mute(i, v, muted[i][v]);  // true = muted
  }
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
  const int emu = SID_FORCE_SIDLITE ? EMU_SIDLITE : (int)opts[OPT_EMU];
  if (emu != EMU_SIDLITE) {
    ok = setup_engine(emu) && restart(start);
    if (!ok) residfp_err = err;
  }
  if (!ok) {  // fallback: built-in SIDLite
    ok = setup_engine(EMU_SIDLITE) && restart(start);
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
  info += ",\"subsongNames\":[]";
  // For the SID view: the tune's addresses and sizes, chips, speed
  char hex[16];
  auto addr = [&](const char *key, unsigned v) {
    snprintf(hex, sizeof hex, "%u", v);
    info += ",\""; info += key; info += "\":"; info += hex;
  };
  addr("loadAddr", ti->loadAddr());
  addr("initAddr", ti->initAddr());
  addr("playAddr", ti->playAddr());
  addr("dataLen", ti->dataFileLen());
  addr("c64Len", ti->c64dataLen());
  const char *compat = "C64";
  switch (ti->compatibility()) {
    case SidTuneInfo::COMPATIBILITY_PSID: compat = "PSID"; break;
    case SidTuneInfo::COMPATIBILITY_R64: compat = "R64"; break;
    case SidTuneInfo::COMPATIBILITY_BASIC: compat = "BASIC"; break;
    default: break;
  }
  info += ",\"compat\":\""; info += compat; info += "\"";
  info += ",\"speed\":\""; info += ti->songSpeed() == SidTuneInfo::SPEED_VBI ? "VBI" : "CIA"; info += "\"";
  // the chips that play: address and model (the forced one, else the tune's; 6581 when it does not say)
  const int force = (int)opts[OPT_MODEL];
  info += ",\"chips\":[";
  for (int i = 0; i < sids && i < 3; i++) {
    unsigned base = ti->sidChipBase(i);
    if (!base) base = i == 0 ? 0xD400 : 0;
    const SidTuneInfo::model_t m = ti->sidModel(i);
    const char *model = force == 2 ? "8580" : force == 1 ? "6581" : m == SidTuneInfo::SIDMODEL_8580 ? "8580" : "6581";
    snprintf(hex, sizeof hex, "%u", base);
    if (i) info += ',';
    info += "{\"addr\":"; info += hex; info += ",\"model\":\""; info += model; info += "\"}";
  }
  info += "]";
  const int clk = (int)opts[OPT_CLOCK];
  info += ",\"clockUsed\":\"";
  info += clk == 2 ? "NTSC" : clk == 1 ? "PAL" : ti->clockSpeed() == SidTuneInfo::CLOCK_NTSC ? "NTSC" : "PAL";
  info += "\"}";
  return info.c_str();
}

const char *eng_error(void) { return err.c_str(); }

/* Set an option (OPT_*). Returns 1 when it takes eng_reconfigure() to apply to the
   tune that is loaded, 0 when it applied at once (or nothing is loaded). */
EMSCRIPTEN_KEEPALIVE int eng_set_option(int key, double value) {
  if (key < 0 || key >= OPT_COUNT) return 0;
  if (opts[key] == value) return 0;
  opts[key] = value;
  if (!engine || !tune) return 0;
  switch (key) {
    case OPT_FILTER: case OPT_F6581_CURVE: case OPT_F8580_CURVE: case OPT_F6581_RANGE: case OPT_CWS: case OPT_BIAS:
      apply_live();
      return 0;
    default:
      return 1;
  }
}

/* The registers of each SID as last written ($D400-$D41F of every chip, 32 bytes each)
   into out (room for 3 chips); returns the number of chips */
EMSCRIPTEN_KEEPALIVE int eng_sid_regs(uint8_t *out) {
  if (!engine || !tune) return 0;
  int n = 0;
  for (unsigned i = 0; i < engine->installedSIDs() && i < 3; i++, n++)
    if (!engine->getSidStatus(i, out + i * 32)) memset(out + i * 32, 0, 32);
  return n;
}

/* Mute a voice (0-2) or the samples (3) of a SID chip; kept for the next subsongs */
EMSCRIPTEN_KEEPALIVE void eng_mute(int sid, int voice, int on) {
  if (sid < 0 || sid >= 3 || voice < 0 || voice > 3) return;
  muted[sid][voice] = on != 0;
  if (engine && tune) engine->mute((unsigned)sid, (unsigned)voice, on != 0);
}

/* Set the emulation up again with the options and restart the current subsong
   (the app seeks back to where it was) */
EMSCRIPTEN_KEEPALIVE int eng_reconfigure(void) {
  if (!tune) return -1;
  bool ok = setup_engine((int)opts[OPT_EMU]) && restart(cur_sub);
  if (!ok) ok = setup_engine(EMU_SIDLITE) && restart(cur_sub);
  return ok ? 0 : -1;
}

void eng_close(void) {
  memset(muted, 0, sizeof muted);
  free_engine();
  delete tune; tune = nullptr;
  filedata.clear();
  mixbuf.clear();
  mixlen = mixpos = 0;
  ended = false;
}

}  // extern "C"
