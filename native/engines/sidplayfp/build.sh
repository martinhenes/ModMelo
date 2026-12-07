#!/usr/bin/env bash
# libsidplayfp 3.1.2 + libresidfp 1.3.0 + reSID 1.0 (C64 SID) -> src/renderer/engines/sidplayfp.js
# Emulation: reSIDfp (ReSIDfpBuilder), reSID (resid-builder/, ported from libsidplayfp 2.9.0)
# or the bundled SIDLite, chosen by the app (eng_set_option).
# Builds from clean checkouts of both pins: configure-generated headers live in gen/.
source "$(dirname "$0")/../../common/build-common.sh"
HERE="$NATIVE/engines/sidplayfp"
L="$SRC/libsidplayfp/src"
R="$SRC/libresidfp/src"
GEN="$HERE/gen"
OBJ="$BUILD/sidplayfp"
mkdir -p "$OBJ" "$GEN"

# psiddrv.bin / sidplayer{1,2}.bin are normally assembled by xa65 at build time.
# xa_mini.py is a small stand-in assembler producing the same o65 objects.
for f in psiddrv sidtune/sidplayer1 sidtune/sidplayer2; do
  b="$GEN/$(basename "$f").bin"
  if [ ! -s "$b" ] || [ "$L/$f.a65" -nt "$b" ] || [ "$HERE/tools/xa_mini.py" -nt "$b" ]; then
    python3 "$HERE/tools/xa_mini.py" "$L/$f.a65" "$b"
  fi
done

# libsidplayfp core + SIDLite builder (src/Makefile.am, without utils/STILview)
SIDPLAYFP_SOURCES=(
  EventScheduler.cpp player.cpp psiddrv.cpp reloc65.cpp simpleMixer.cpp sidemu.cpp
  c64/c64.cpp c64/mmu.cpp c64/VIC_II/mos656x.cpp c64/CPU/mos6510.cpp c64/CPU/mos6510debug.cpp
  c64/CIA/interrupt.cpp c64/CIA/mos652x.cpp c64/CIA/SerialPort.cpp c64/CIA/timer.cpp c64/CIA/tod.cpp
  sidplayfp/sidplayfp.cpp sidplayfp/sidbuilder.cpp sidplayfp/SidConfig.cpp sidplayfp/SidInfo.cpp
  sidplayfp/SidTune.cpp sidplayfp/SidTuneInfo.cpp
  sidtune/MUS.cpp sidtune/p00.cpp sidtune/prg.cpp sidtune/PSID.cpp sidtune/SidTuneBase.cpp sidtune/SidTuneTools.cpp
  builders/sidlite-builder/sidlite-builder.cpp builders/sidlite-builder/sidlite-emu.cpp
  builders/sidlite-builder/sidlite/ADSR.cpp builders/sidlite-builder/sidlite/Filter.cpp
  builders/sidlite-builder/sidlite/SID.cpp builders/sidlite-builder/sidlite/WavGen.cpp
)
# libsidplayfp reSIDfp builder (compiled when RESIDFP_SUPPORT / HAVE_RESIDFP)
RESIDFP_BUILDER_SOURCES=(
  builders/residfp-builder/residfp-builder.cpp builders/residfp-builder/residfp-emu.cpp
)
# libresidfp (Makefile.am src_libresidfp_la_SOURCES; tests skipped)
RESIDFP_SOURCES=(
  Dac.cpp EnvelopeGenerator.cpp ExternalFilter.cpp Filter.cpp Filter6581.cpp Filter8580.cpp
  FilterModelConfig.cpp FilterModelConfig6581.cpp FilterModelConfig8580.cpp
  Integrator6581.cpp Integrator8580.cpp OpAmp.cpp SID.cpp Spline.cpp State.cpp
  WaveformCalculator.cpp WaveformGenerator.cpp resample/SincResampler.cpp version.cc
  residfp/residfp.cpp
)

# reSID 1.0 as kept in VICE (pin "resid"): siddefs.h from its template, wave tables
# from the .dat files (what its Makefile does with samp2src.pl)
RS="$SRC/resid"
RGEN="$GEN/resid"
mkdir -p "$RGEN"
sed -e 's/@RESID_INLINING@/1/' -e 's/@RESID_INLINE@/inline/' -e 's/@RESID_BRANCH_HINTS@/1/' \
    -e 's/@NEW_8580_FILTER@/0/' -e 's/@HAVE_BOOL@/1/' -e 's/@HAVE_BUILTIN_EXPECT@/1/' -e 's/@HAVE_LOG1P@/1/' \
    "$RS/siddefs.h.in" > "$RGEN/siddefs.h"
for d in "$RS"/wave*.dat; do
  n="$(basename "$d" .dat)"
  [ -s "$RGEN/$n.h" ] && [ "$RGEN/$n.h" -nt "$d" ] || perl "$RS/samp2src.pl" "$n" "$d" "$RGEN/$n.h"
done
RESID_SOURCES=(dac.cc envelope.cc extfilt.cc filter.cc pot.cc sid.cc version.cc voice.cc wave.cc)
RESID_BUILDER_SOURCES=(resid-builder.cpp resid-emu.cpp)

BASE=(-O3 -std=c++23 -DNDEBUG -fwasm-exceptions -Wno-deprecated-declarations)
# Separate include sets: libresidfp and SIDLite both have SID.h / Filter.h.
SIDPLAYFP_FLAGS=("${BASE[@]}" -DHAVE_CONFIG_H -DHAVE_RESIDFP=1 -I"$GEN" -I"$L" -I"$L/sidplayfp" -I"$NATIVE/common")
BUILDER_FLAGS=("${BASE[@]}" -DHAVE_CONFIG_H -DHAVE_RESIDFP=1 -I"$GEN" -I"$L" -I"$R")
RESIDFP_FLAGS=("${BASE[@]}" -I"$GEN" -I"$R")
ENGINE_FLAGS=("${BASE[@]}" -DHAVE_CONFIG_H -DHAVE_RESIDFP=1 -I"$GEN" -I"$L" -I"$HERE" -I"$NATIVE/common")
# reSID's headers (sid.h, filter.h…) only in its own include sets
RESID_FLAGS=(-O3 -std=c++17 -DNDEBUG -fwasm-exceptions -w -DVERSION='"1.0-VICE"' -I"$RGEN" -I"$RS")
RESID_BUILDER_FLAGS=("${BASE[@]}" -DHAVE_CONFIG_H -I"$GEN" -I"$L" -I"$RGEN" -I"$RS")

newest_gen="$(ls -t "$GEN"/*.h "$GEN"/*/*.h "$GEN"/*.bin | head -1)"
pids=(); objs=()
# compile <prefix> <srcdir> <flags-array-name> <sources...>
compile() {
  local prefix="$1" dir="$2" flagsvar="$3[@]"; shift 3
  local s o
  for s in "$@"; do
    o="$OBJ/$prefix$(echo "$s" | tr '/' '_' | sed -E 's/\.(cpp|cc)$/.o/')"
    objs+=("$o")
    if [ ! -f "$o" ] || [ "$dir/$s" -nt "$o" ] || [ "$0" -nt "$o" ] || [ "$newest_gen" -nt "$o" ]; then
      em++ "${!flagsvar}" -c "$dir/$s" -o "$o" & pids+=($!)
    fi
  done
}
compile "" "$L" SIDPLAYFP_FLAGS "${SIDPLAYFP_SOURCES[@]}"
compile "" "$L" BUILDER_FLAGS "${RESIDFP_BUILDER_SOURCES[@]}"
compile "residfp_" "$R" RESIDFP_FLAGS "${RESIDFP_SOURCES[@]}"
compile "resid_" "$RS" RESID_FLAGS "${RESID_SOURCES[@]}"
compile "residb_" "$HERE/resid-builder" RESID_BUILDER_FLAGS "${RESID_BUILDER_SOURCES[@]}"
for p in ${pids[@]+"${pids[@]}"}; do wait "$p" || { echo "compile failed" >&2; exit 1; }; done

em++ "${ENGINE_FLAGS[@]}" -c "$HERE/sid_engine.cpp" -o "$OBJ/sid_engine.o"
# no pthreads: sync_thread.c runs libresidfp's table-building std::threads synchronously
emcc -O3 -c "$HERE/sync_thread.c" -o "$OBJ/sync_thread.o"
EXTRA_EXPORTS=_eng_set_option,_eng_reconfigure,_eng_sid_regs,_eng_mute link_engine sidplayfp "$OBJ/sid_engine.o" "$OBJ/sync_thread.o" "${objs[@]}" -fwasm-exceptions -sDEFAULT_TO_CXX
