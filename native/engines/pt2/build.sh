#!/usr/bin/env bash
# pt2-clone v1.94 (ProTracker 2.3D replayer, 8bitbubsy) -> src/renderer/engines/pt2.js
# The playback core only (replayer, Paula/BLEP, filters, MOD loaders); GUI and SDL are
# stubbed (shim/, pt2_shim.c). Runs inside the tracker AudioWorklet, next to libopenmpt.
source "$(dirname "$0")/../../common/build-common.sh"
HERE="$NATIVE/engines/pt2"
P="$SRC/pt2-clone/src"
OBJ="$BUILD/pt2"
mkdir -p "$OBJ/modloaders"
SOURCES=(pt2_paula pt2_blep pt2_rcfilters pt2_tables pt2_structs pt2_audio pt2_downsample2x
  pt2_helpers pt2_module_loader modloaders/pt2_load_mod31 modloaders/pt2_load_mod15
  modloaders/pt2_pp_unpack modloaders/pt2_xpk_unpack)
OBJS=()
for s in "${SOURCES[@]}"; do
  emcc -O3 -w -DNDEBUG -I"$HERE/shim" -I"$P" -c "$P/$s.c" -o "$OBJ/$s.o"
  OBJS+=("$OBJ/$s.o")
done
for s in pt2_replayer_ext pt2_engine pt2_shim; do
  emcc -O3 -Wall -Wno-unused-function -DNDEBUG -I"$HERE/shim" -I"$P" -c "$HERE/$s.c" -o "$OBJ/$s.o"
  OBJS+=("$OBJ/$s.o")
done
# AudioWorkletGlobalScope has no fetch, atob, TextDecoder or performance: embed the wasm,
# decode it without atob, and keep the runtime to what the worklet offers
emcc -O3 "${OBJS[@]}" \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createPt2 \
  -sENVIRONMENT=shell -sSINGLE_FILE=1 -sALLOW_MEMORY_GROWTH=1 -sGROWABLE_ARRAYBUFFERS=0 \
  -sFILESYSTEM=1 -sFORCE_FILESYSTEM=1 \
  -sEXPORTED_FUNCTIONS=_pt2_open,_pt2_render,_pt2_position,_pt2_order,_pt2_pattern,_pt2_row,_pt2_speed,_pt2_bpm,_pt2_vu,_pt2_ended,_pt2_loop,_pt2_mute,_pt2_stereo,_pt2_model,_pt2_led,_pt2_vblank,_pt2_seek,_pt2_set_order_row,_pt2_duration,_pt2_cell,_pt2_info,_pt2_close,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32,UTF8ToString \
  -o "$OUT/pt2.js"
echo "built $OUT/pt2.js ($(wc -c < "$OUT/pt2.js" | tr -d ' ') bytes)"
