/*
 * Common interface implemented by every native player compiled to WebAssembly.
 * The app's Worker (src/renderer/chip.worker.js) talks only to these functions.
 *
 * Audio is interleaved stereo float32 (-1..1) at the sample rate given to eng_open.
 * Subsongs are 0-based. All strings are UTF-8 and owned by the engine.
 */
#pragma once
#include <stdint.h>
#include <emscripten/emscripten.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Load a file from memory. ext is the lowercase extension without dot ("sid").
   Returns 0 on success, negative on error (eng_error() then describes it). */
EMSCRIPTEN_KEEPALIVE int eng_open(const uint8_t *data, int size, const char *ext, int sample_rate);

/* Number of subsongs (>= 1). */
EMSCRIPTEN_KEEPALIVE int eng_subsong_count(void);

/* Select and restart a subsong. Returns 0 on success. */
EMSCRIPTEN_KEEPALIVE int eng_start(int subsong);

/* Render up to `frames` stereo frames into out (2*frames floats).
   Returns frames written; 0 means the (sub)song has ended. */
EMSCRIPTEN_KEEPALIVE int eng_render(float *out, int frames);

/* Length of the current subsong in seconds; 0 = unknown / endless
   (the app then applies its own time limit). */
EMSCRIPTEN_KEEPALIVE double eng_duration(void);

/* Seek in the current subsong. Returns 0 on success, -1 if unsupported. */
EMSCRIPTEN_KEEPALIVE int eng_seek(double seconds);

/* JSON object with metadata, e.g.
   {"title":"","artist":"","copyright":"","format":"Commodore 64 PSID",
    "system":"C64","chip":"MOS 6581","channels":3,"comment":"","subsongNames":[]} */
EMSCRIPTEN_KEEPALIVE const char *eng_info(void);

/* Human readable description of the last error. */
EMSCRIPTEN_KEEPALIVE const char *eng_error(void);

/* Free everything. */
EMSCRIPTEN_KEEPALIVE void eng_close(void);

#ifdef __cplusplus
}
#endif
