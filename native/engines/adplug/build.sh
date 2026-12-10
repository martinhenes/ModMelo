#!/usr/bin/env bash
# AdPlug 2.4 + libbinio 1.5 -> src/renderer/engines/adplug.js
source "$(dirname "$0")/../../common/build-common.sh"
# Extra exports for companion files (instrument banks etc.)
EXPORTS="$EXPORTS,_eng_add_file,_eng_set_filename,_eng_set_option,_eng_reconfigure"
A="$SRC/adplug/src"
B="$SRC/libbinio/src"
E="$NATIVE/engines/adplug"
O="$BUILD/adplug"
GEN="$O/include"
mkdir -p "$O" "$GEN"

# Generated headers (normally produced by autotools/cmake)
sed -e 's/@ENABLE_STRING@/1/' -e 's/@ENABLE_IOSTREAM@/1/' -e 's/@ISO_STDLIB@/1/' \
    -e 's/@WITH_MATH@/1/' -e 's/@TYPE_INT@/long long/' -e 's/@TYPE_FLOAT@/long double/' \
    "$B/binio.h.in" > "$GEN/binio.h.tmp"
cmp -s "$GEN/binio.h.tmp" "$GEN/binio.h" && rm "$GEN/binio.h.tmp" || mv "$GEN/binio.h.tmp" "$GEN/binio.h"
sed -e 's/@VERSION@/2.4/' "$A/version.h.in" > "$GEN/version.h.tmp"
cmp -s "$GEN/version.h.tmp" "$GEN/version.h" && rm "$GEN/version.h.tmp" || mv "$GEN/version.h.tmp" "$GEN/version.h"

# All library sources except hardware / disk-writer outputs
# (realopl = direct port I/O, analopl = realopl analyzer, diskopl = RAW file writer).
SOURCES=()
for f in "$A"/*.c "$A"/*.cpp; do
  case "$(basename "$f")" in realopl.cpp|analopl.cpp|diskopl.cpp) continue ;; esac
  SOURCES+=("$f")
done
SOURCES+=("$B/binio.cpp" "$B/binfile.cpp" "$B/binstr.cpp" "$B/binwrap.cpp" "$E/adplug_engine.cpp")

INCS="-I$GEN -I$A -I$B"
DEFS="-Dstricmp=strcasecmp"
WARN="-Wno-writable-strings -Wno-deprecated-register -Wno-register -Wno-unused-value -Wno-dangling-else -Wno-shift-negative-value -Wno-parentheses"

compile_one() {
  local f="$1" script="$2" o="$O/$(basename "${1%.*}").o" cc="emcc"
  [[ "$f" == *.cpp ]] && cc="em++ -std=c++17"
  if [[ ! -f "$o" || "$f" -nt "$o" || "$GEN/binio.h" -nt "$o" || "$script" -nt "$o" ]]; then
    $cc $CFLAGS_COMMON $INCS $DEFS $WARN -c "$f" -o "$o" >&2 || exit 255
  fi
  echo "$o"
}
export -f compile_one
export O GEN INCS DEFS WARN CFLAGS_COMMON

OBJS=$(printf '%s\n' "${SOURCES[@]}" | xargs -P "$(sysctl -n hw.ncpu 2>/dev/null || nproc)" -I{} bash -c 'compile_one "$@"' _ {} "$0")
# shellcheck disable=SC2086
link_engine adplug $OBJS -sFORCE_FILESYSTEM=1 -sDEFAULT_TO_CXX=1
