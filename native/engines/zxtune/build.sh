#!/usr/bin/env bash
# ZX Spectrum tracker modules (PT1, PT2, STC, STP, ASC, SQT, PSC, FTC, GTR, ST1, ST3): ZXTune
# (LGPL-3.0) reads them into AY register frames, played by the shared AY engine (ayreg_engine.c)
# on Ayumi (MIT). Only the parts of ZXTune those formats need are built.
source "$(dirname "$0")/../../common/build-common.sh"
P="$SRC/pt3player"
Z="$SRC/zxtune"
E="$NATIVE/engines"
B="$BUILD/zxtune"
mkdir -p "$B"
FORMATS="ascsoundmaster fasttracker globaltracker prosoundcreator protracker1 protracker2 soundtracker soundtracker3 soundtracker_compiled soundtrackerpro_compiled sqtracker_compiled"
PLAYERS="ascsoundmaster fasttracker globaltracker prosoundcreator protracker1 protracker2 soundtracker soundtrackerpro sqtracker aym_base_track aym_properties_helper freq_tables"
CPP=("$E/zxtune/zxtune.cpp")
CPP+=("$Z/3rdparty/fmt/src/format.cc")
for f in $FORMATS; do CPP+=("$Z/src/formats/chiptune/aym/$f.cpp"); done
for f in $PLAYERS; do CPP+=("$Z/src/module/players/aym/$f.cpp"); done
for f in formats/chiptune/common/{builder_meta_stub,container,metainfo} \
         module/players/{iterator,properties_helper,properties_meta,tracking} \
         binary/src/{container,crc,view} binary/format/{composite,expression,grammar,lexic_analysis,matching,scanning,static_expression,syntax} binary/format/full/factory \
         parameters/src/{container,convert} strings/src/{casing,encoding,optimize,sanitize,trim,format} tools/src/range_checker; do
  CPP+=("$Z/src/$f.cpp")
done
for f in "${CPP[@]}"; do
  o="$B/$(echo "${f#"$NATIVE/"}" | tr '/' '_' | sed 's/\.c[pc]*$/.o/')"
  [ "$o" -nt "$f" ] && continue
  echo "$f $o"
done | xargs -P 6 -L 1 sh -c 'em++ -std=c++20 -O3 -DNDEBUG -DNO_L10N -DNO_DEBUG_LOGS -DFMT_CONSTEVAL= -fexceptions -w -include "'"$E"'/zxtune/compat.h" -I"'"$Z"'/include" -I"'"$Z"'/src" -I"'"$Z"'" -I"'"$Z"'/3rdparty/fmt/include" -I"'"$NATIVE"'/common" -I"'"$E"'/zxtune" -c "$0" -o "$1"'
OBJ=()
for f in "${CPP[@]}"; do OBJ+=("$B/$(echo "${f#"$NATIVE/"}" | tr '/' '_' | sed 's/\.c[pc]*$/.o/')"); done
EXTRA_EXPORTS=_eng_set_option,_eng_reconfigure,_eng_ay_regs,_eng_mute link_engine zxtune \
  "$E/ayreg/ayreg_engine.c" "$P/ayumi.c" "${OBJ[@]}" -DWITH_ZXTUNE -I"$P" -I"$E/zxtune" -fexceptions -sDEFAULT_TO_CXX=1
