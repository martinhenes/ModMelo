#!/usr/bin/env bash
# libxmp 4.7.4 (MIT) -> src/renderer/engines/xmp.js, the trk_* interface (trk_common.h).
# Full player with the Paula (A500) simulator and the ProWizard loaders; no depackers
# (they need temporary files). Runs inside the tracker AudioWorklet.
source "$(dirname "$0")/../../common/build-common.sh"
HERE="$NATIVE/engines/trk"
X="$SRC/libxmp"
OBJ="$BUILD/xmp"
mkdir -p "$OBJ"
DEFS="-DLIBXMP_STATIC -DLIBXMP_NO_DEPACKERS -DHAVE_ROUND -DHAVE_POWF -DHAVE_FNMATCH -DHAVE_UMASK -DHAVE_MKSTEMP"
OBJS=()
# The source lists of libxmp's own Makefiles (the folders hold files that are not built)
objs() { awk -v v="$2" '$1==v && $2=="=" {on=1; $1=$2=""} on {c=sub(/\\$/,""); print; if(!c) on=0}' "$1" | tr ' \t' '\n\n' | grep '\.o$' | sed 's/\.o$/.c/'; }
FILES=()
for c in $(objs "$X/src/Makefile" SRC_OBJS); do FILES+=("$X/src/$c"); done
for c in $(objs "$X/src/loaders/Makefile" LOADERS_OBJS) $(objs "$X/src/loaders/Makefile" LOADERS); do FILES+=("$X/src/loaders/$c"); done
for c in $(objs "$X/src/loaders/prowizard/Makefile" PROWIZ_OBJS); do FILES+=("$X/src/loaders/prowizard/$c"); done
for f in "${FILES[@]}"; do
  o="$OBJ/$(echo "${f#$X/src/}" | tr / _ | sed 's/\.c$/.o/')"
  if [ ! -f "$o" ] || [ "$f" -nt "$o" ]; then
    emcc -O3 -w -DNDEBUG $DEFS -I"$X/include" -I"$X/src" -c "$f" -o "$o"
  fi
  OBJS+=("$o")
done
emcc -O3 -Wall -DNDEBUG $DEFS -I"$X/include" -I"$HERE" -c "$HERE/xmp_engine.c" -o "$OBJ/xmp_engine.o"
OBJS+=("$OBJ/xmp_engine.o")
# AudioWorkletGlobalScope has no fetch, atob or TextDecoder: embed the wasm (as pt2.js)
emcc -O3 "${OBJS[@]}" \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createTrk \
  -sENVIRONMENT=shell -sSINGLE_FILE=1 -sALLOW_MEMORY_GROWTH=1 -sGROWABLE_ARRAYBUFFERS=0 \
  -sEXPORTED_FUNCTIONS=_trk_open,_trk_render,_trk_position,_trk_order,_trk_pattern,_trk_row,_trk_speed,_trk_tempo,_trk_voices,_trk_vu,_trk_mute,_trk_seek,_trk_set_order_row,_trk_duration,_trk_cell,_trk_info,_trk_set,_trk_close,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32,UTF8ToString \
  -o "$OUT/xmp.js"
echo "built $OUT/xmp.js ($(wc -c < "$OUT/xmp.js" | tr -d ' ') bytes)"
