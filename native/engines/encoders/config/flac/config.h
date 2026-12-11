/* libFLAC for wasm32 (hand-written; the encoder side only, no Ogg, no threads, no SIMD) */
#define CPU_IS_BIG_ENDIAN 0
#define CPU_IS_LITTLE_ENDIAN 1
#define WORDS_BIGENDIAN 0
#define ENABLE_64_BIT_WORDS 0
#define FLAC__HAS_OGG 0
#define FLAC__NO_ASM 1
#define FLAC__ALIGN_MALLOC_DATA 1
#define HAVE_STDINT_H 1
#define HAVE_INTTYPES_H 1
#define HAVE_LROUND 1
#define PACKAGE_VERSION "1.5.0"
#define HAVE_FSEEKO 1
