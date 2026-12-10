#!/usr/bin/env bash
source "$(dirname "$0")/../../common/build-common.sh"
H="$SRC/hivelytracker/hvl2wav"
EXTRA_EXPORTS=_eng_set_option,_eng_reconfigure link_engine hively "$NATIVE/engines/hively/hively.c" "$H/replay.c" -I"$H" -Wno-pointer-sign
