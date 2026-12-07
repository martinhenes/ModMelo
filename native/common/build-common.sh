# Sourced by native/engines/*/build.sh. Provides $EMFLAGS and link_engine.
set -euo pipefail
NATIVE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$NATIVE/src"
OUT="$NATIVE/../src/renderer/engines"
BUILD="$NATIVE/build"
mkdir -p "$OUT" "$BUILD"
CFLAGS_COMMON="-O3 -I$NATIVE/common -DNDEBUG"
EXPORTS="_eng_open,_eng_subsong_count,_eng_start,_eng_render,_eng_duration,_eng_seek,_eng_info,_eng_error,_eng_close,_malloc,_free"
# link_engine <name> <objects/sources...> [-- extra flags]
link_engine() {
  local name="$1"; shift
  emcc $CFLAGS_COMMON "$@" \
    -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createEngine \
    -sENVIRONMENT=worker,node -sSINGLE_FILE=1 -sALLOW_MEMORY_GROWTH=1 \
    -sEXPORTED_FUNCTIONS="$EXPORTS${EXTRA_EXPORTS:+,$EXTRA_EXPORTS}" \
    -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32,UTF8ToString,stringToUTF8,lengthBytesUTF8 \
    -o "$OUT/$name.js"
  echo "built $OUT/$name.js ($(wc -c < "$OUT/$name.js" | tr -d ' ') bytes)"
}
