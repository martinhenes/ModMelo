/* AdPlug engine (AdLib / OPL2 / OPL3 music; github.com/adplug/adplug, LGPL-2.1)
   Uses the Nuked OPL3 emulator (CNemuopl) in stereo, or DOSBox / Ken Silverman's (option 1). Files are loaded through
   Emscripten's MEMFS so AdPlug's filename-based CFileProvider works unchanged.

   Companion files (instrument banks etc.): the app calls
     eng_close -> eng_set_filename("INTRO.ROL") -> eng_add_file(...) per companion -> eng_open
   Everything lives in /tune; lookups are case-insensitive (DOS file names). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <string>
#include <sys/stat.h>
#include <dirent.h>
#include <strings.h>
#include <binfile.h>
#include "engine.h"
#include "adplug.h"
#include "nemuopl.h"
#include "wemuopl.h"
#include "kemuopl.h"
#include "silentopl.h"

static const char *TUNE_DIR = "/tune";
static std::string path;          /* MEMFS path of the loaded file */
static std::string ext_s;
static Copl *opl = NULL;
/* Options: 1 OPL emulator: 0 Nuked OPL3 (exact), 1 DOSBox / Woody OPL3, 2 Ken Silverman's OPL2 */
static int opt_emu = 0;
static int cur_index = 0;    /* the app's subsong number (eng_start) */

/* Ken's emulator in stereo puts its first OPL2 left and the second right (a one-chip song
   would be left only): it runs mono and the samples are spread to both sides here */
static bool opl_mono = false;
static Copl *new_opl(int r) {
  opl_mono = opt_emu == 2;
  if (opt_emu == 1) return new CWemuopl(r, true, true);
  if (opt_emu == 2) return new CKemuopl(r, true, false);
  return new CNemuopl(r);
}
static CPlayer *player = NULL;
static int rate = 48000;
static int subsong = 0;      /* AdPlug subsong number (after remapping) */
static int def_sub = 0;      /* player's default subsong right after load */
static double duration = 0;
static int ended = 0;
static int last_tick = 0;    /* player->update() returned false */
/* Some players (Westwood ADL) report "end" on the very first tick when a song
   loops (all channels repeating). Such songs are treated as endless: update()'s
   result is ignored and playback stops after SILENCE_END seconds of silence. */
static int endless = 0;
static long long silent_run = 0;
static const double SILENCE_END = 4.0;
static double tick_left = 0;      /* samples left in the current player tick */
static short buf[4096 * 2];
static std::string info;
static std::string err;

static std::string song_name;     /* from eng_set_filename, "" = use song.<ext> */

/* File provider that falls back to a case-insensitive match in the same directory. */
class CProvider_CaseInsensitive : public CProvider_Filesystem {
public:
  binistream *open(std::string filename) const {
    binistream *f = CProvider_Filesystem::open(filename);
    if (f) return f;
    size_t slash = filename.find_last_of('/');
    std::string dir = slash == std::string::npos ? "." : filename.substr(0, slash);
    std::string base = slash == std::string::npos ? filename : filename.substr(slash + 1);
    DIR *d = opendir(dir.c_str());
    if (!d) return NULL;
    std::string match;
    while (struct dirent *e = readdir(d))
      if (strcasecmp(e->d_name, base.c_str()) == 0) { match = e->d_name; break; }
    closedir(d);
    if (match.empty()) return NULL;
    return CProvider_Filesystem::open(dir + "/" + match);
  }
};
static const CProvider_CaseInsensitive provider;

static bool valid_name(const char *n) {
  if (!n || !*n || strlen(n) > 200) return false;
  if (strchr(n, '/') || strchr(n, '\\') || strstr(n, "..")) return false;
  return strcmp(n, ".") != 0;
}

static void clear_dir() {
  DIR *d = opendir(TUNE_DIR);
  if (!d) return;
  std::string names[512]; int cnt = 0;
  while (struct dirent *e = readdir(d))
    if (strcmp(e->d_name, ".") && strcmp(e->d_name, "..") && cnt < 512) names[cnt++] = e->d_name;
  closedir(d);
  for (int i = 0; i < cnt; i++) remove((std::string(TUNE_DIR) + "/" + names[i]).c_str());
}

static const double MAX_LEN = 30.0 * 60.0;   /* seconds; longer = endless/unknown */

static void free_player() {
  delete player; player = NULL;
  delete opl; opl = NULL;
}

static const char *companion_hint(const std::string &e) {
  if (e == "rol") return " ROL files need the instrument bank standard.bnk from the song's folder.";
  if (e == "sci") return " Sierra SCI files need the patch file <first 3 letters of the song name>patch.003 (e.g. ICEPATCH.003) from the song's folder.";
  if (e == "ksm") return " KSM files need the instrument file insts.dat from the song's folder.";
  if (e == "mus" || e == "mdy" || e == "ims")
    return " AdLib MUS/IMS files need an instrument bank (<song>.snd/.tim/.tbr, timbres.snd, or <song>/implay/standard.bnk) from the song's folder.";
  if (e == "sng") return " Adlib Tracker 1.0 SNG files need <song>.ins from the song's folder.";
  return "";
}

static double measure(int sub);

extern "C" EMSCRIPTEN_KEEPALIVE void eng_set_filename(const char *name) {
  song_name = valid_name(name) ? name : "";
}

extern "C" EMSCRIPTEN_KEEPALIVE int eng_add_file(const char *name, const uint8_t *data, int size) {
  if (!valid_name(name) || size < 0 || (!data && size > 0)) { err = "Invalid companion file name"; return -1; }
  mkdir(TUNE_DIR, 0777);
  std::string p = std::string(TUNE_DIR) + "/" + name;
  FILE *f = fopen(p.c_str(), "wb");
  if (!f) { err = "Cannot write companion file to in-memory filesystem"; return -1; }
  if (size) fwrite(data, 1, size, f);
  fclose(f);
  return 0;
}

static void free_song() {
  free_player();
  if (!path.empty()) { remove(path.c_str()); path.clear(); }
  duration = 0;
  ended = 0;
  last_tick = 0;
  tick_left = 0;
  def_sub = 0;
}

int eng_open(const uint8_t *data, int size, const char *ext, int sample_rate) {
  free_song();   /* keep companion files and the file name set before eng_open */
  rate = sample_rate > 0 ? sample_rate : 48000;
  ext_s = ext ? ext : "";
  mkdir(TUNE_DIR, 0777);
  path = std::string(TUNE_DIR) + "/" + (!song_name.empty() ? song_name : "song." + (ext_s.empty() ? std::string("bin") : ext_s));
  FILE *f = fopen(path.c_str(), "wb");
  if (!f) { err = "Cannot write file to in-memory filesystem"; return -1; }
  fwrite(data, 1, size, f);
  fclose(f);

  opl = new_opl(rate);
  player = CAdPlug::factory(path, opl, CAdPlug::players, provider);
  if (!player) {
    err = std::string("AdPlug could not load this file (unknown or unsupported format).") + companion_hint(ext_s);
    free_player();
    remove(path.c_str());
    return -1;
  }
  /* Some formats (e.g. Westwood ADL) select a default subsong other than 0
     on load; expose it as index 0 so playback starts with the real song. */
  int n = eng_subsong_count();
  def_sub = (int)player->getsubsong();
  if (def_sub < 0 || def_sub >= n) def_sub = 0;
  /* If that subsong is empty (common in Westwood ADL), pick the first non-empty one. */
  if (n > 1 && measure(def_sub) == -2)
    for (int i = 0; i < n; i++)
      if (i != def_sub && measure(i) != -2) { def_sub = i; break; }
  return eng_start(0);
}

int eng_subsong_count(void) {
  if (!player) return 0;
  int n = (int)player->getsubsongs();
  return n < 1 ? 1 : n;
}

/* Silent OPL that notes whether any key-on was written. */
class CKeyOnOpl : public Copl {
public:
  bool keyon = false;
  void write(int reg, int val) { if ((reg & 0xF0) == 0xB0 && (reg & 0x0F) <= 8 && (val & 0x20)) keyon = true; }
  void init() {}
};

/* Emulate a subsong without audio, using a second player instance.
   Returns the length in seconds, 0 if unknown/endless (> MAX_LEN),
   -1 if the player reports "end" on the first tick although notes were
   started (a looping song, see `endless`), -2 if the subsong is empty. */
static double measure(int sub) {
  CKeyOnOpl kopl;
  CPlayer *p = CAdPlug::factory(path, &kopl, CAdPlug::players, provider);
  if (!p) return 0;
  p->rewind(sub);
  double t = 0;
  bool playing = true;
  int ticks = 0;
  while (t < MAX_LEN) {
    playing = p->update();
    ticks++;
    float r = p->getrefresh();
    t += 1.0 / (r > 0 ? r : 70.0f);
    if (!playing) break;
  }
  delete p;
  if (!playing && ticks <= 1) return kopl.keyon ? -1 : -2;
  return (playing || t >= MAX_LEN) ? 0 : t;
}

int eng_start(int sub) {
  if (!player) return -1;
  if (sub < 0 || sub >= eng_subsong_count()) sub = 0;
  cur_index = sub;
  /* index 0 -> default subsong, others keep their order skipping the default */
  subsong = sub == 0 ? def_sub : (sub <= def_sub ? sub - 1 : sub);
  duration = measure(subsong);
  endless = duration == -1;
  if (duration < 0) duration = 0;
  silent_run = 0;
  player->rewind(subsong);
  ended = 0;
  last_tick = 0;
  tick_left = 0;
  return 0;
}

int eng_render(float *out, int frames) {
  if (!player || ended) return 0;
  int done = 0;
  while (done < frames) {
    if (tick_left < 1) {
      if (last_tick) { ended = 1; break; }
      if (!player->update() && !endless) last_tick = 1;   /* still render this final tick */
      float r = player->getrefresh();
      tick_left += rate / (r > 0 ? r : 70.0f);
    }
    int n = (int)tick_left;
    if (n > frames - done) n = frames - done;
    if (n > 4096) n = 4096;
    opl->update(buf, n);
    if (opl_mono) {
      /* mono -> stereo, from the end (Ken's level is then about Nuked's) */
      for (int i = n - 1; i >= 0; i--) {
        buf[i * 2] = buf[i];
        buf[i * 2 + 1] = buf[i];
      }
    }
    int loud = 0;
    for (int i = 0; i < n * 2; i++) { out[done * 2 + i] = buf[i] / 32768.0f; loud |= buf[i] > 2 || buf[i] < -2; }
    if (endless) {
      silent_run = loud ? 0 : silent_run + n;
      if (silent_run > SILENCE_END * rate) ended = 1;
    }
    tick_left -= n;
    done += n;
    if (ended) break;
  }
  return done;
}

double eng_duration(void) { return duration; }

int eng_seek(double seconds) {
  if (!player) return -1;
  player->rewind(subsong);
  double t = 0;
  ended = 0;
  last_tick = 0;
  tick_left = 0;
  silent_run = 0;
  while (t < seconds) {
    if (!player->update() && !endless) { last_tick = 1; break; }
    float r = player->getrefresh();
    t += 1.0 / (r > 0 ? r : 70.0f);
  }
  return 0;
}

/* JSON string; DOS strings are CP437 — map bytes >= 0x80 via CP437 -> Unicode. */
static const unsigned short cp437[128] = {
  0xC7,0xFC,0xE9,0xE2,0xE4,0xE0,0xE5,0xE7,0xEA,0xEB,0xE8,0xEF,0xEE,0xEC,0xC4,0xC5,
  0xC9,0xE6,0xC6,0xF4,0xF6,0xF2,0xFB,0xF9,0xFF,0xD6,0xDC,0xA2,0xA3,0xA5,0x20A7,0x192,
  0xE1,0xED,0xF3,0xFA,0xF1,0xD1,0xAA,0xBA,0xBF,0x2310,0xAC,0xBD,0xBC,0xA1,0xAB,0xBB,
  0x2591,0x2592,0x2593,0x2502,0x2524,0x2561,0x2562,0x2556,0x2555,0x2563,0x2551,0x2557,0x255D,0x255C,0x255B,0x2510,
  0x2514,0x2534,0x252C,0x251C,0x2500,0x253C,0x255E,0x255F,0x255A,0x2554,0x2569,0x2566,0x2560,0x2550,0x256C,0x2567,
  0x2568,0x2564,0x2565,0x2559,0x2558,0x2552,0x2553,0x256B,0x256A,0x2518,0x250C,0x2588,0x2584,0x258C,0x2590,0x2580,
  0x3B1,0xDF,0x393,0x3C0,0x3A3,0x3C3,0xB5,0x3C4,0x3A6,0x398,0x3A9,0x3B4,0x221E,0x3C6,0x3B5,0x2229,
  0x2261,0xB1,0x2265,0x2264,0x2320,0x2321,0xF7,0x2248,0xB0,0x2219,0xB7,0x221A,0x207F,0xB2,0x25A0,0xA0
};

static std::string json_str(const std::string &s) {
  /* trim trailing spaces/NULs common in fixed-size DOS fields */
  size_t len = s.size();
  while (len && (s[len - 1] == ' ' || s[len - 1] == 0)) len--;
  size_t start = 0;
  while (start < len && s[start] == ' ') start++;
  std::string o = "\"";
  char tmp[8];
  for (size_t i = start; i < len; i++) {
    unsigned char c = s[i];
    if (c == 0) break;
    if (c == '"' || c == '\\') { o += '\\'; o += (char)c; }
    else if (c == '\n') o += "\\n";
    else if (c == '\r') o += "\\r";
    else if (c == '\t') o += "\\t";
    else if (c < 0x20 || c == 0x7f) { snprintf(tmp, sizeof tmp, "\\u%04x", c); o += tmp; }
    else if (c >= 0x80) {
      unsigned u = cp437[c - 0x80];
      if (u < 0x800) { o += (char)(0xC0 | (u >> 6)); o += (char)(0x80 | (u & 0x3F)); }
      else { o += (char)(0xE0 | (u >> 12)); o += (char)(0x80 | ((u >> 6) & 0x3F)); o += (char)(0x80 | (u & 0x3F)); }
    }
    else o += (char)c;
  }
  return o + "\"";
}

const char *eng_info(void) {
  if (!player) return "{}";
  char tmp[160];
  info = "{\"title\":" + json_str(player->gettitle());
  info += ",\"artist\":" + json_str(player->getauthor());
  info += ",\"comment\":" + json_str(player->getdesc());
  info += ",\"format\":" + json_str(player->gettype());
  snprintf(tmp, sizeof tmp,
    ",\"system\":\"PC (AdLib)\",\"chip\":\"Yamaha OPL2/OPL3\",\"instruments\":%u,\"subsongs\":%d}",
    player->getinstruments(), eng_subsong_count());
  info += tmp;
  return info.c_str();
}

const char *eng_error(void) { return err.c_str(); }

void eng_close(void) {
  free_song();
  clear_dir();          /* drop companion files so the next song starts clean */
  song_name.clear();
}

extern "C" EMSCRIPTEN_KEEPALIVE int eng_set_option(int key, double value) {
  int v = (int)value;
  if (key != 1 || v == opt_emu || v < 0 || v > 2) return 0;
  opt_emu = v;
  return player ? 1 : 0;
}

/* A new emulator: load the song into it again, same subsong (the app seeks back) */
extern "C" EMSCRIPTEN_KEEPALIVE int eng_reconfigure(void) {
  if (!player || path.empty()) return -1;
  int keep_def = def_sub, sub = cur_index;
  free_player();
  opl = new_opl(rate);
  player = CAdPlug::factory(path, opl, CAdPlug::players, provider);
  if (!player) { err = "AdPlug could not load this file again"; free_player(); return -1; }
  def_sub = keep_def;
  return eng_start(sub);
}
