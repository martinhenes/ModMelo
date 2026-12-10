/* TFMX engine: Jochen Hippel's TFMX (incl. COSO, 7 voices, Future Composer, MCMD) and
   Chris Huelsbeck's TFMX, by Michael Schwendt's libtfmxaudiodecoder (GPL-2+).

   Huelsbeck TFMX often comes as two files (mdat.X + smpl.X, X.tfx + X.sam): the app passes
   the sample file with eng_add_file before eng_open (and the song's name with eng_set_filename).
   The library finds the pair by name, so with a sample file both are stored under names it
   always pairs ("mdat.tune" + "smpl.tune"), whatever they were called before. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <string>
#include <sys/stat.h>
#include <dirent.h>
#include <strings.h>
#include "engine.h"
#include "tfmxaudiodecoder.h"

static const char *DIR_ = "/tune";
static void *dec = NULL;
static int rate = 48000;
static int songs = 1;
static int ended = 0;
static double duration = 0;
static std::string song_name, path, info, err_s;
static std::string samples;   /* the companion sample file, if the app gave one */
static bool paired = false;
/* Options: 1 stereo separation 0..100 % (0 mono, 100 the Amiga's hard left/right; the library's
   default panning 75 is 50 %), 2 Amiga low-pass filter ("LED") 0/1 */
static double opt_pan = 50, opt_filter = 0;   /* stored as "mdat.tune": the library's name for it means nothing */
static int16_t *pcm = NULL;
static int pcm_cap = 0;

static bool valid_name(const char *n) {
  return n && *n && !strchr(n, '/') && !strchr(n, '\\') && strcmp(n, ".") && strcmp(n, "..") && strlen(n) < 200;
}

extern "C" EMSCRIPTEN_KEEPALIVE void eng_set_filename(const char *name) { song_name = valid_name(name) ? name : ""; }

extern "C" EMSCRIPTEN_KEEPALIVE int eng_add_file(const char *name, const uint8_t *data, int size) {
  if (!valid_name(name) || size < 0 || (!data && size > 0)) { err_s = "Invalid companion file name"; return -1; }
  samples.assign((const char *)data, (size_t)size);
  return 0;
}

static int write_file(const std::string &p, const void *data, size_t size) {
  FILE *f = fopen(p.c_str(), "wb");
  if (!f) return -1;
  if (size) fwrite(data, 1, size, f);
  fclose(f);
  return 0;
}

static void clear_dir() {
  DIR *d = opendir(DIR_);
  if (!d) return;
  struct dirent *e;
  while ((e = readdir(d))) {
    if (!strcmp(e->d_name, ".") || !strcmp(e->d_name, "..")) continue;
    remove((std::string(DIR_) + "/" + e->d_name).c_str());
  }
  closedir(d);
}

static int cur_sub;
static int start_song(int sub) {
  cur_sub = sub;
  if (!tfmxdec_reinit(dec, sub)) { err_s = "This subsong cannot be played"; return -1; }
  tfmxdec_mixer_init(dec, rate, 16, 2, 0, 50 + (int)(opt_pan / 2));   /* library: 50 middle .. 100 full */
  tfmxdec_set_filtering(dec, opt_filter != 0);
  tfmxdec_set_loop_mode(dec, 0);
  duration = tfmxdec_duration(dec) / 1000.0;
  ended = 0;
  return 0;
}

extern "C" int eng_open(const uint8_t *data, int size, const char *ext, int sample_rate) {
  if (dec) { tfmxdec_delete(dec); dec = NULL; }
  rate = sample_rate > 0 ? sample_rate : 48000;
  mkdir(DIR_, 0777);
  clear_dir();
  std::string e = ext ? ext : "";
  paired = !samples.empty();
  if (paired) {
    /* Dynamic Synthesizer pairs "dns." with "smp.", TFMX "mdat." with "smpl." */
    bool dns = e == "dns" || (song_name.size() > 4 && !strncasecmp(song_name.c_str(), "dns.", 4));
    path = std::string(DIR_) + (dns ? "/dns.tune" : "/mdat.tune");
    if (write_file(std::string(DIR_) + (dns ? "/smp.tune" : "/smpl.tune"), samples.data(), samples.size()) != 0) {
      err_s = "Cannot write the sample file to the in-memory filesystem";
      return -1;
    }
  } else {
    path = std::string(DIR_) + "/" + (!song_name.empty() ? song_name : "song." + (e.empty() ? std::string("tfx") : e));
  }
  samples.clear();   /* used up: a later song (even after a failed load) starts without it */
  if (write_file(path, data, size) != 0) { err_s = "Cannot write file to in-memory filesystem"; return -1; }
  dec = tfmxdec_new();
  if (!dec) { err_s = "Out of memory"; return -1; }
  /* The path lets the library find the sample file of a two-file TFMX song */
  tfmxdec_set_path(dec, path.c_str());
  if (!tfmxdec_init(dec, (void *)data, (uint32_t)size, 0)) {
    err_s = "Not a TFMX / Hippel / Future Composer file, or the sample file (smpl. / .sam) is missing";
    tfmxdec_delete(dec);
    dec = NULL;
    return -1;
  }
  songs = tfmxdec_songs(dec);
  if (songs < 1) songs = 1;
  return start_song(0);
}

extern "C" int eng_subsong_count(void) { return dec ? songs : 0; }

extern "C" int eng_start(int sub) {
  if (!dec) return -1;
  if (sub < 0 || sub >= songs) sub = 0;
  return start_song(sub);
}

extern "C" int eng_render(float *out, int frames) {
  if (!dec || ended) return 0;
  if (frames > pcm_cap) {
    free(pcm);
    pcm_cap = frames;
    pcm = (int16_t *)malloc(sizeof(int16_t) * 2 * pcm_cap);
  }
  /* Small steps so the song end lands close to where it really is */
  int done = 0, step = rate / 50;
  while (done < frames) {
    if (tfmxdec_song_end(dec)) { ended = 1; break; }
    int n = frames - done < step ? frames - done : step;
    tfmxdec_buffer_fill(dec, pcm + done * 2, (uint32_t)n * 4);
    done += n;
  }
  for (int i = 0; i < done * 2; i++) out[i] = pcm[i] / 32768.0f;
  return done;
}

extern "C" double eng_duration(void) { return duration; }

extern "C" int eng_seek(double seconds) {
  if (!dec) return -1;
  if (seconds < 0) seconds = 0;
  if (duration > 0 && seconds >= duration) { ended = 1; return 0; }
  tfmxdec_seek(dec, (int32_t)(seconds * 1000));
  ended = 0;
  return 0;
}

static void add_str(std::string &o, const char *key, const char *v) {
  if (!v || !*v) return;
  o += ",\""; o += key; o += "\":\"";
  for (const unsigned char *s = (const unsigned char *)v; *s; s++) {
    if (*s == '"' || *s == '\\') { o += '\\'; o += (char)*s; }
    else if (*s < 0x20) continue;
    else if (*s >= 0x80) o += '?';   /* Amiga charset, not UTF-8 */
    else o += (char)*s;
  }
  o += '"';
}

extern "C" const char *eng_info(void) {
  info = "{\"system\":\"Amiga\",\"chip\":\"Paula\"";
  if (dec) {
    /* Most of these formats store no title: the library makes one from the file name,
       which is only worth showing when the app gave the real name */
    const char *title = tfmxdec_get_title(dec);
    add_str(info, "title", title && *title ? title : !song_name.empty() && !paired ? tfmxdec_get_name(dec) : NULL);
    add_str(info, "artist", tfmxdec_get_artist(dec));
    add_str(info, "comment", tfmxdec_get_game(dec));
    add_str(info, "format", tfmxdec_format_name(dec));
    info += ",\"channels\":" + std::to_string(tfmxdec_voices(dec));
  }
  info += "}";
  return info.c_str();
}

extern "C" const char *eng_error(void) { return err_s.c_str(); }

extern "C" EMSCRIPTEN_KEEPALIVE int eng_set_option(int key, double value) {
  if (key == 1 && opt_pan != value) { opt_pan = value; return dec ? 1 : 0; }
  if (key == 2 && opt_filter != value) {
    opt_filter = value;
    if (dec) tfmxdec_set_filtering(dec, opt_filter != 0);
  }
  return 0;
}

/* Panning is set when the mixer starts: restart the subsong (the app seeks back) */
extern "C" EMSCRIPTEN_KEEPALIVE int eng_reconfigure(void) { return dec ? start_song(cur_sub) : -1; }

extern "C" void eng_close(void) {
  if (dec) { tfmxdec_delete(dec); dec = NULL; }
  clear_dir();          /* the next song starts without this one's sample file */
  song_name.clear();
  samples.clear();
  free(pcm); pcm = NULL; pcm_cap = 0;
  duration = 0; ended = 0; songs = 1;
}
