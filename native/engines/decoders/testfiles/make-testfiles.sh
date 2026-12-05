#!/usr/bin/env bash
# Regenerates the decoder test files. Needs ffmpeg and the native helper tools
# (speexenc, mkqoa) built into native/build/ (see commands in ../build.sh comments).
set -euo pipefail
cd "$(dirname "$0")"
F="/opt/homebrew/bin/ffmpeg -hide_banner -loglevel error -y"
B=../../../build
ST="0.5*sin(2*PI*440*t)|0.5*sin(2*PI*660*t)"
$F -f lavfi -i "aevalsrc=$ST:s=44100:d=10" -c:a pcm_s16le tone44.wav
$F -i tone44.wav -c:a mp2 -b:a 192k raw.mp2
# prepend an ID3v2.3 tag (UTF-16 title, Latin-1 artist/album/year) to exercise the tag parser
python3 - <<'PY'
import struct
def frame(fid, enc, text):
    data = bytes([enc]) + (b'\xff\xfe' + text.encode('utf-16-le') if enc == 1 else text.encode('latin-1'))
    return fid.encode() + struct.pack('>IH', len(data), 0) + data
body = frame('TIT2', 1, 'MP2 T\u00f4ne') + frame('TPE1', 0, 'Test Artist') + frame('TALB', 0, 'Test "Album"') + frame('TYER', 0, '2023')
size = len(body)
syncsafe = bytes([(size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127])
open('tone.mp2', 'wb').write(b'ID3\x03\x00\x00' + syncsafe + body + open('raw.mp2', 'rb').read())
PY
rm raw.mp2
$F -f lavfi -i "aevalsrc=0.5*sin(2*PI*1000*t)|0.5*sin(2*PI*1000*t):s=22050:d=10" -c:a mp2 -b:a 64k tone22.mp2
$F -i tone44.wav -c:a wavpack -metadata title="WV Tone" -metadata artist="Test Artist" -metadata album="Test Album" -metadata date=2024 tone16.wv
$F -f lavfi -i "aevalsrc=$ST:s=96000:d=10" -c:a pcm_s24le t24.wav
$F -i t24.wav -c:a wavpack -bits_per_raw_sample 24 tone24_96k.wv; rm t24.wav
$F -f lavfi -i "aevalsrc=0.5*sin(2*PI*1000*t):s=22050:d=10" -c:a wavpack -sample_fmt fltp float22_mono.wv
$F -f lavfi -i "aevalsrc=0.5*sin(2*PI*440*t):s=48000:d=10:c=5.1" -c:a wavpack -sample_fmt s16p surround51.wv
$F -f lavfi -i "aevalsrc=0.5*sin(2*PI*440*t):s=8000:d=10" -c:a pcm_s16le s8000.wav
for r in 16000 32000; do $F -f lavfi -i "aevalsrc=$ST:s=$r:d=10" -c:a pcm_s16le s$r.wav; done
$B/speexenc/speexenc --narrowband --title "Speex NB" --author "Test Artist" s8000.wav nb_mono.spx
$B/speexenc/speexenc --wideband --stereo s16000.wav wb_stereo.spx
$B/speexenc/speexenc --ultra-wideband --nframes 2 s32000.wav uwb_2fpp.spx
rm s8000.wav s16000.wav s32000.wav
$F -f lavfi -i "aevalsrc=0.5*sin(2*PI*1000*t)|0.5*sin(2*PI*1000*t):s=22050:d=10" -f s16le q.raw
$B/mkqoa q.raw tone22.qoa 22050 2
$F -f lavfi -i "aevalsrc=0.5*sin(2*PI*440*t):s=48000:d=10" -f s16le q.raw
$B/mkqoa q.raw mono48.qoa 48000 1
rm q.raw
