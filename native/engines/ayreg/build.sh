#!/usr/bin/env bash
# AY register dumps (ZX Spectrum .psg, .vtx) and Fuxoft AY Language (.fxm): own players on
# Ayumi (MIT) from pt3player; VTX unpacked with StSound's LH5 depacker (BSD-2).
source "$(dirname "$0")/../../common/build-common.sh"
P="$SRC/pt3player"
S="$SRC/StSound/StSoundLibrary"
EXTRA_EXPORTS=_eng_set_option,_eng_reconfigure,_eng_ay_regs,_eng_mute link_engine ayreg \
  "$NATIVE/engines/ayreg/ayreg_engine.c" "$NATIVE/engines/ayreg/fxm.c" "$P/ayumi.c" "$NATIVE/engines/ayreg/lzh.cpp" "$S/LZH/LzhLib.cpp" \
  -I"$P" -I"$S" -fno-exceptions -Wno-deprecated
