#!/usr/bin/env bash
# BP SoundMon 1/2/3: C port of NostalgicPlayer's SoundMon player (MIT, Thomas Neumann),
# see LICENSE-NostalgicPlayer.txt. No library source to fetch: the replayer is soundmon.c.
source "$(dirname "$0")/../../common/build-common.sh"
EXTRA_EXPORTS=_eng_set_option link_engine soundmon "$NATIVE/engines/soundmon/soundmon.c"
