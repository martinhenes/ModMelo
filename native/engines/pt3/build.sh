#!/usr/bin/env bash
# PT3 (ZX Spectrum Pro Tracker 3 / Vortex Tracker II): Volutar's pt3player + Ayumi (MIT).
source "$(dirname "$0")/../../common/build-common.sh"
P="$SRC/pt3player"
EXTRA_EXPORTS=_eng_set_option,_eng_reconfigure,_eng_ay_regs,_eng_mute link_engine pt3 "$NATIVE/engines/pt3/pt3_engine.c" "$P/ayumi.c" -I"$P" -Wno-pointer-arith -Wno-incompatible-pointer-types -Wno-unused-variable -Wno-parentheses -Wno-dangling-else
