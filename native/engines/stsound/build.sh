#!/usr/bin/env bash
# StSound (Atari ST YM files) by Arnaud Carre (BSD-2), github.com/arnaud-carre/StSound.
source "$(dirname "$0")/../../common/build-common.sh"
S="$SRC/StSound/StSoundLibrary"
EXTRA_EXPORTS=_eng_set_option,_eng_ay_regs,_eng_mute link_engine stsound "$NATIVE/engines/stsound/stsound.cpp" \
  "$S/digidrum.cpp" "$S/LZH/LzhLib.cpp" "$S/Ym2149Ex.cpp" "$S/Ymload.cpp" "$S/YmMusic.cpp" "$S/YmUserInterface.cpp" \
  -I"$S" -fno-exceptions -Wno-deprecated -Wno-writable-strings -Wno-c++11-narrowing -Wno-parentheses -sDEFAULT_TO_CXX=1
