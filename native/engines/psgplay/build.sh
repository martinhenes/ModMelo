#!/usr/bin/env bash
# PSG play (Atari ST SNDH) by Fredrik Noring, GPL-2.0, github.com/frno7/psgplay (v1.0.1).
# Generated sources (M68000 opcode tables, embedded TOS ROM header, version header) are
# produced by natively built host tools into native/build/psgplay, never into the source tree.
source "$(dirname "$0")/../../common/build-common.sh"
P="$SRC/psgplay"
G="$BUILD/psgplay"
HOSTCC="${HOSTCC:-cc}"
mkdir -p "$G/include/m68k" "$G/lib/m68k" "$G/include/tos" "$G/include/psgplay"

# 1. M68000 opcode handler generator (Musashi m68kmake), built and run natively.
if [ ! -f "$G/lib/m68k/m68kops.c" ] || [ "$P/lib/m68k/m68k_in.c" -nt "$G/lib/m68k/m68kops.c" ]; then
  "$HOSTCC" -O2 -o "$G/m68kmake" "$P/lib/m68k/m68kmake.c"
  "$G/m68kmake" "$G/" "$P/lib/m68k/m68k_in.c"
fi

# 2. Embedded TOS ROM image (precompiled lib/tos/tos) as a C array (same as script/tos).
{
  echo 'static const uint8_t tos[] = {'
  od -A n -vt x1 < "$P/lib/tos/tos" | sed 's/\([0-9a-fA-F]\{2\}\)/0x\1,/g'
  echo '};'
} > "$G/include/tos/tos.h"

# 3. Version header (script/version needs a git checkout; pin it to the checked out tag).
VER=1.0.1
cat > "$G/include/psgplay/version.h" <<H
#ifndef PSGPLAY_VERSION_H
#define PSGPLAY_VERSION_H
#define PSGPLAY_VERSION_MAJOR 1
#define PSGPLAY_VERSION_MINOR 0
#define PSGPLAY_VERSION_PATCH 1
#define PSGPLAY_VERSION_FORMAT(major, minor, patch) (((major)<<16) | ((minor)<<8) | (patch))
#define PSGPLAY_VERSION_NUMBER PSGPLAY_VERSION_FORMAT(1, 0, 1)
#define PSGPLAY_VERSION "$VER"
static inline const char *psgplay_version(void) { return PSGPLAY_VERSION; }
#endif
H

L="$P/lib"
SOURCES=(
  "$L/psgplay/psgplay.c" "$L/psgplay/sndh.c" "$L/ice/ice.c"
  "$L/internal/bit.c" "$L/internal/fifo.c" "$L/internal/string.c"
  "$L/toslibc/lib/unicode-atari.c" "$L/toslibc/lib/unicode-utf8.c"
  "$L/atari/bus.c" "$L/atari/cpu.c" "$L/atari/dac.c" "$L/atari/device.c"
  "$L/atari/exception-vector.c" "$L/atari/fdc.c" "$L/atari/glue.c" "$L/atari/machine.c"
  "$L/atari/mfp.c" "$L/atari/mixer.c" "$L/atari/mmu.c" "$L/atari/mmu-trace.c"
  "$L/atari/psg.c" "$L/atari/ram.c" "$L/atari/rom.c" "$L/atari/shifter.c"
  "$L/atari/sound.c" "$L/atari/system-variable.c"
  "$L/cf2149/module/cf2149.c" "$L/cf68901/module/cf68901.c" "$L/cf300588/module/cf300588-sound.c"
  "$G/lib/m68k/m68kops.c" "$L/m68k/m68kcpu.c"
)
EXTRA_EXPORTS=_eng_set_option,_eng_ay_regs,_eng_mute link_engine psgplay "$NATIVE/engines/psgplay/psgplay.c" "${SOURCES[@]}" \
  -D_GNU_SOURCE -I"$G/include" -I"$P/include" -I"$L/toslibc/include" \
  -I"$L/cf2149/include" -I"$L/cf68901/include" -I"$L/cf300588/include" \
  -Wno-unused-function -sSTACK_SIZE=1MB
