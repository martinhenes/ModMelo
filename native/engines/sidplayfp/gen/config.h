/* Hand-written replacement for the autotools-generated src/config.h
   (libsidplayfp 3.1.2, Emscripten/wasm32 target, no hardware builders). */
#ifndef SIDPLAYFP_WASM_CONFIG_H
#define SIDPLAYFP_WASM_CONFIG_H
#define PACKAGE "libsidplayfp"
#define PACKAGE_NAME "libsidplayfp"
#define PACKAGE_TARNAME "libsidplayfp"
#define PACKAGE_VERSION "3.1.2"
#define PACKAGE_STRING "libsidplayfp 3.1.2"
#define PACKAGE_URL "https://github.com/libsidplayfp/libsidplayfp/"
#define PACKAGE_BUGREPORT ""
#define VERSION "3.1.2"
/* sidcxx11.h derives HAVE_CXX20/17/14/11 from this */
#define HAVE_CXX23 1
#define HAVE_STRCASECMP 1
#define HAVE_STRNCASECMP 1
#define HAVE_INT8_T 1
#define HAVE_UINT8_T 1
#define HAVE_INT16_T 1
#define HAVE_UINT16_T 1
#define HAVE_INT32_T 1
#define HAVE_UINT32_T 1
#define SIZEOF_SHORT 2
#define SIZEOF_INT 4
#define SHLIBEXT ".so"
/* WORDS_BIGENDIAN undefined: wasm32 is little endian */
#endif
