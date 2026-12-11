#!/usr/bin/env bash
source "$(dirname "$0")/../../common/build-common.sh"
G="$SRC/game-music-emu/gme"
GME_SRCS=(
  Blip_Buffer Classic_Emu Data_Reader Dual_Resampler Effects_Buffer Fir_Resampler
  gme Gme_File M3u_Playlist Multi_Buffer Music_Emu
  Ay_Apu Ay_Cpu Ay_Emu
  Gb_Apu Gb_Cpu Gb_Oscs Gbs_Emu
  Gym_Emu Sms_Apu Ym2612_Nuked
  Hes_Apu Hes_Apu_Adpcm Hes_Cpu Hes_Emu
  Kss_Cpu Kss_Emu Kss_Scc_Apu
  Nes_Apu Nes_Cpu Nes_Fme7_Apu Nes_Namco_Apu Nes_Oscs Nes_Vrc6_Apu Nes_Fds_Apu Nes_Vrc7_Apu
  Nsf_Emu Nsfe_Emu
  Sap_Apu Sap_Cpu Sap_Emu
  Snes_Spc Spc_Cpu Spc_Dsp Spc_Emu Spc_Filter
  Vgm_Emu Vgm_Emu_Impl Ym2413_Emu
)
FILES=()
for f in "${GME_SRCS[@]}"; do FILES+=("$G/$f.cpp"); done
FILES+=("$G/ext/emu2413.c")
# gme_types.h (non-CMake default) enables every USE_GME_* emulator; Nuked OPN2 is CMake's default YM2612 core.
EXTRA_EXPORTS=_eng_set_option,_eng_reconfigure,_eng_ay_regs,_eng_mute link_engine gme "$NATIVE/engines/gme/gme_engine.cpp" "${FILES[@]}" -I"$G" \
  -DHAVE_ZLIB_H -DBLARGG_LITTLE_ENDIAN=1 -DVGM_YM2612_NUKED -DLIBGME_VISIBILITY -fwrapv \
  -sUSE_ZLIB=1 -sDEFAULT_TO_CXX=1 -Wno-deprecated-register -Wno-deprecated -Wno-unused-value
