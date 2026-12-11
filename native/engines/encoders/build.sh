#!/usr/bin/env bash
# Export encoders -> src/renderer/engines/enc-{flac,mp3,opus,vorbis,aac,alac}.js
# One small module per format, loaded by tracker-render.worker.js only when a module is
# exported to that format. Hand-written config headers live in ./config.
#   libFLAC 1.5.0 (BSD) · LAME 3.100 (LGPL) · libopus 1.5.2 (BSD) · libvorbis 1.3.7 + libogg (BSD)
#   FAAC 2.2 (LGPL) · Apple ALAC encoder (Apache 2.0)
source "$(dirname "$0")/../../common/build-common.sh"
D="$NATIVE/engines/encoders"
C="$D/config"
ENC_EXPORTS=_enc_open,_enc_write,_enc_finish,_enc_data,_enc_size,_enc_packets,_enc_packet_sizes,_enc_config,_enc_config_size,_enc_delay,_enc_close,_malloc,_free

# link_enc <name> <sources and flags...>
link_enc() {
  local name="$1"; shift
  ${EMCC:-emcc} -O3 -DNDEBUG -I"$D" "$@" \
    -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createEncoder \
    -sENVIRONMENT=worker,node -sSINGLE_FILE=1 -sALLOW_MEMORY_GROWTH=1 -sFILESYSTEM=0 -sSTACK_SIZE=1048576 \
    -sEXPORTED_FUNCTIONS="$ENC_EXPORTS" -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32,HEAPU32 \
    -o "$OUT/enc-$name.js"
  echo "built $OUT/enc-$name.js ($(wc -c < "$OUT/enc-$name.js" | tr -d ' ') bytes)"
}
# mk_list <file.mk> <VARIABLE>: the source list of an automake fragment
mk_list() { awk -v v="$2" '$1 == v && $2 == "=" { on = 1; next } on && NF == 0 { exit } on { gsub(/\\/, ""); if ($1 != "") print $1 }' "$1"; }

# FLAC
F="$SRC/flac/src/libFLAC"
link_enc flac "$D/flac.c" $(printf "$F/%s.c " bitmath bitreader bitwriter cpu crc fixed float format lpc md5 memory \
  metadata_object stream_decoder stream_encoder stream_encoder_framing window) \
  -DHAVE_CONFIG_H -I"$C/flac" -I"$F/include" -I"$SRC/flac/include" -w

# MP3
L="$SRC/lame"
link_enc mp3 "$D/mp3.c" $(ls "$L"/libmp3lame/*.c | grep -v mpglib_interface) \
  -DHAVE_CONFIG_H -I"$C/lame" -I"$L/include" -I"$L/libmp3lame" -w

# Opus (floating point, no DRED / deep PLC)
O="$SRC/opus"
OPUS_SRC=$( (mk_list "$O/celt_sources.mk" CELT_SOURCES; mk_list "$O/silk_sources.mk" SILK_SOURCES;
  mk_list "$O/silk_sources.mk" SILK_SOURCES_FLOAT; mk_list "$O/opus_sources.mk" OPUS_SOURCES;
  mk_list "$O/opus_sources.mk" OPUS_SOURCES_FLOAT) | sed "s|^|$O/|")
OGG_SRC="$SRC/ogg/src/bitwise.c $SRC/ogg/src/framing.c"
OGG_INC="-I$SRC/ogg/include -I$NATIVE/engines/decoders/config"
link_enc opus "$D/opus.c" $OPUS_SRC $OGG_SRC $OGG_INC \
  -DOPUS_BUILD -DVAR_ARRAYS -DHAVE_LRINTF -DHAVE_LRINT -DPACKAGE_VERSION='"1.5.2"' \
  -I"$O/include" -I"$O/celt" -I"$O/silk" -I"$O/silk/float" -w

# Vorbis
V="$SRC/vorbis/lib"
link_enc vorbis "$D/vorbis.c" $(printf "$V/%s.c " analysis bitrate block codebook envelope floor0 floor1 info lookup \
  lpc lsp mapping0 mdct psy registry res0 sharedbook smallft synthesis vorbisenc window) $OGG_SRC $OGG_INC \
  -I"$SRC/vorbis/include" -I"$V" -w

# AAC
A="$SRC/faac/libfaac"
link_enc aac "$D/aac.c" $(ls "$A"/*.c | grep -v quantize_sse) \
  -include "$C/faac/config.h" -I"$SRC/faac/include" -I"$A" -w

# ALAC: the C parts as C, then linked by em++
AL="$SRC/alac/codec"
mkdir -p "$BUILD/alac"
AL_OBJ=()
for f in ALACBitUtilities EndianPortable ag_dec ag_enc dp_enc matrix_enc; do
  emcc -O3 -DNDEBUG -w -DTARGET_RT_LITTLE_ENDIAN=1 -I"$AL" -c "$AL/$f.c" -o "$BUILD/alac/$f.o"
  AL_OBJ+=("$BUILD/alac/$f.o")
done
EMCC=em++ link_enc alac "$D/alac.cpp" "$AL/ALACEncoder.cpp" "${AL_OBJ[@]}" -DTARGET_RT_LITTLE_ENDIAN=1 -I"$AL" -w
