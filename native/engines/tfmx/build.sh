#!/usr/bin/env bash
# libtfmxaudiodecoder (GPL-2+, Michael Schwendt): Hippel TFMX / COSO / FC / MCMD, Huelsbeck TFMX.
source "$(dirname "$0")/../../common/build-common.sh"
HERE="$NATIVE/engines/tfmx"
T="$SRC/libtfmxaudiodecoder/src"
EXPORTS="$EXPORTS,_eng_add_file,_eng_set_filename,_eng_set_option,_eng_reconfigure"
link_engine tfmx "$HERE/tfmx_engine.cpp" "$T"/*.cpp "$T"/Chris/*.cpp "$T"/Chris/DNS/*.cpp "$T"/Jochen/*.cpp \
  -I"$HERE" -I"$T" -I"$T/Chris" -I"$T/Jochen" -include cstdlib -sDEFAULT_TO_CXX=1 -Wno-deprecated-declarations -Wno-unused-result
