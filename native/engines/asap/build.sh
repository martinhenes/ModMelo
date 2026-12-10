#!/usr/bin/env bash
# ASAP 8.0.1 (GPL-2+, Piotr Fusik): Atari 8-bit POKEY music, SAP incl. type D.
source "$(dirname "$0")/../../common/build-common.sh"
A="$SRC/asap"
EXTRA_EXPORTS=_eng_set_option,_eng_reconfigure link_engine asap "$NATIVE/engines/asap/asap_engine.c" "$A/asap.c" -I"$A" -Wno-unused-variable
