#!/usr/bin/env bash
source "$(dirname "$0")/../../common/build-common.sh"
H="$SRC/hivelytracker/hvl2wav"
link_engine hively "$NATIVE/engines/hively/hively.c" "$H/replay.c" -I"$H" -Wno-pointer-sign
