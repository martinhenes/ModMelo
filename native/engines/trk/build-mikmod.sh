#!/usr/bin/env bash
# libmikmod 3.3.16 (LGPL 2+) -> src/renderer/engines/mikmod.js, the trk_* interface
# (trk_common.h). Software mixer only (the "nosound" driver); runs in the tracker AudioWorklet.
source "$(dirname "$0")/../../common/build-common.sh"
HERE="$NATIVE/engines/trk"
M="$SRC/mikmod/libmikmod"
OBJ="$BUILD/mikmod"
mkdir -p "$OBJ"
DEFS="-DMIKMOD_BUILD -DMIKMOD_STATIC -DHAVE_LIMITS_H -DHAVE_FCNTL_H -DHAVE_UNISTD_H -DHAVE_STRSTR -DHAVE_SNPRINTF -DHAVE_STDINT_H -DHAVE_INTTYPES_H"
OBJS=()
for f in "$M"/playercode/*.c "$M"/loaders/*.c "$M"/mmio/*.c "$M"/depackers/*.c "$M"/drivers/drv_nos.c "$M"/posix/strcasecmp.c; do
  o="$OBJ/$(basename "${f%.c}").o"
  if [ ! -f "$o" ] || [ "$f" -nt "$o" ]; then
    emcc -O3 -w -DNDEBUG $DEFS -I"$M/include" -c "$f" -o "$o"
  fi
  OBJS+=("$o")
done
emcc -O3 -Wall -DNDEBUG $DEFS -I"$M/include" -I"$HERE" -c "$HERE/mikmod_engine.c" -o "$OBJ/mikmod_engine.o"
OBJS+=("$OBJ/mikmod_engine.o")
emcc -O3 "${OBJS[@]}" \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createTrk \
  -sENVIRONMENT=shell -sSINGLE_FILE=1 -sALLOW_MEMORY_GROWTH=1 -sGROWABLE_ARRAYBUFFERS=0 \
  -sEXPORTED_FUNCTIONS=_trk_open,_trk_render,_trk_position,_trk_order,_trk_pattern,_trk_row,_trk_speed,_trk_tempo,_trk_voices,_trk_vu,_trk_mute,_trk_seek,_trk_set_order_row,_trk_duration,_trk_cell,_trk_info,_trk_set,_trk_close,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32,UTF8ToString \
  -o "$OUT/mikmod.js"
echo "built $OUT/mikmod.js ($(wc -c < "$OUT/mikmod.js" | tr -d ' ') bytes)"
