#!/usr/bin/env bash
# "decoders" engine: MPEG Layer I/II/III (minimp3), WavPack, Ogg Speex, QOA.
# Hand-written config headers for libogg / libspeex live in ./config.
source "$(dirname "$0")/../../common/build-common.sh"
D="$NATIVE/engines/decoders"
WV="$SRC/WavPack"
SPX="$SRC/speex"
OGG="$SRC/ogg"

# WavPack decoder (encoder-side pack*.c and the CLI file opener are not needed)
WV_SRC=$(cd "$WV/src" && ls common_utils.c decorr_utils.c entropy_utils.c extra1.c extra2.c \
  open_legacy.c open_raw.c open_utils.c read_words.c tag_utils.c tags.c unpack.c unpack3.c \
  unpack3_open.c unpack3_seek.c unpack_dsd.c unpack_floats.c unpack_seek.c unpack_utils.c write_words.c | sed "s|^|$WV/src/|")

# libspeex (minus test programs and the unused Vorbis psy model / FFTs)
SPX_SRC=$(ls "$SPX"/libspeex/*.c | grep -v -E '/(testenc.*|vorbis_psy|kiss_fft|kiss_fftr|smallft|fftwrap)\.c$')

link_engine decoders "$D/decoders.c" $WV_SRC $SPX_SRC "$OGG/src/bitwise.c" "$OGG/src/framing.c" \
  -DHAVE_CONFIG_H -DENABLE_DSD -I"$D/config" -I"$D/config/speex" \
  -I"$SRC/minimp3" -I"$WV/include" -I"$OGG/include" -I"$SPX/include" -I"$SPX/libspeex" -I"$SRC/qoa" \
  -Wno-shift-negative-value -Wno-unused-but-set-variable

# Native helper tools used only to create test files (see testfiles/make-testfiles.sh):
#   cc -O2 -DHAVE_CONFIG_H -I$D/config -I$D/config/speex -I$OGG/include -I$SPX/include -I$SPX/libspeex \
#      $SPX/src/speexenc.c $SPX/src/wav_io.c $SPX/src/skeleton.c <libspeex sources> $OGG/src/*.c -lm -o $BUILD/speexenc/speexenc
#   cc -O2 -I$SRC/qoa $D/tools/mkqoa.c -o $BUILD/mkqoa
