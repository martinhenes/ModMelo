#!/usr/bin/env bash
# BP SoundMon 1/2/3 -> src/renderer/engines/soundmon.js, the trk_* interface (trk_common.h),
# played in the tracker worklet. A C port of NostalgicPlayer's SoundMon player (MIT, Thomas
# Neumann), see LICENSE-NostalgicPlayer.txt. No library source to fetch: it is soundmon.c.
source "$(dirname "$0")/../../common/build-common.sh"
HERE="$NATIVE/engines/soundmon"
# AudioWorkletGlobalScope has no fetch, atob or TextDecoder: embed the wasm (as xmp.js)
emcc -O3 -Wall -DNDEBUG -I"$NATIVE/engines/trk" "$HERE/soundmon.c" \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createTrk \
  -sENVIRONMENT=shell -sSINGLE_FILE=1 -sALLOW_MEMORY_GROWTH=1 -sGROWABLE_ARRAYBUFFERS=0 \
  -sEXPORTED_FUNCTIONS=_trk_open,_trk_render,_trk_position,_trk_order,_trk_pattern,_trk_row,_trk_speed,_trk_tempo,_trk_voices,_trk_vu,_trk_mute,_trk_seek,_trk_set_order_row,_trk_duration,_trk_cell,_trk_info,_trk_set,_trk_close,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32,UTF8ToString \
  -o "$OUT/soundmon.js"
echo "built $OUT/soundmon.js ($(wc -c < "$OUT/soundmon.js" | tr -d ' ') bytes)"
