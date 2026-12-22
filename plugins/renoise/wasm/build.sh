#!/bin/bash
# Builds the Renoise plugin's player (xrns-player by Christopher Hines, public domain) for
# WebAssembly into ../vendor/xrns-wasm.js: one file with the WebAssembly inside, no threads
# (the decoding of the samples runs one after the other), the output rate given at creation.
#   plugins/renoise/wasm/build.sh   (needs emcc)
set -euo pipefail
cd "$(dirname "$0")"
REPO=https://github.com/brucelevis/xrns-player.git
PIN=800f03d
SRC=${XRNS_SRC:-$(mktemp -d)/xrns-player}
[ -d "$SRC/.git" ] || git clone -q "$REPO" "$SRC"
git -C "$SRC" -c advice.detachedHead=false checkout -q "$PIN"
WORK=$(mktemp -d)
cp -R "$SRC/." "$WORK/"
python3 - "$WORK/xrns_player.c" <<'PY'
import sys, re
p = sys.argv[1]
s = open(p, encoding='latin-1').read()
def body(name, new):
    global s
    i = s.index(name)
    j = s.index('{', i)
    depth, k = 0, j
    while True:
        if s[k] == '{': depth += 1
        elif s[k] == '}':
            depth -= 1
            if depth == 0: break
        k += 1
    s = s[:j] + '{\n' + new + '\n}' + s[k + 1:]
# no threads: the jobs run one after the other
body('pooled_threads_ctx *CreatePooledThreads(int NumThreads)', '''    pooled_threads_ctx *PooledThreads = malloc(sizeof(pooled_threads_ctx));
    memset(PooledThreads, 0, sizeof(pooled_threads_ctx));
    return PooledThreads;''')
body('void FarmPooledThreads(pooled_threads_ctx *PooledThreads, work_table *WorkTable)', '''    for (int w = 0; w < WorkTable->NumJobs; w++)
    {
        xrns_job *Job = &WorkTable->Jobs[w];
        Job->Result = Job->WorkFunction(Job->Data);
        Job->bCompleted = 1;
    }''')
body('void FreePooledThreads(pooled_threads_ctx *PooledThreads)', '    free(PooledThreads);')
# an envelope point is "pos,value[,curve]": older songs have no curve (it read past the text)
body('void ParsePointFromTriple(xrns_point *Point, char *XML)', '''    Point->Pos = atoi(XML);
    char *c = strchr(XML, ',');
    Point->Val = c ? atof(c + 1) : 0.0f;
    c = c ? strchr(c + 1, ',') : 0;
    Point->Bez = c ? atof(c + 1) : 0.0f;''')
# the output rate from the start (the DSP effects take it when the state is made)
s = s.replace('CreateXRNSPlaybackState(galloc_context, xplay, Master, 48000.0f);', 'CreateXRNSPlaybackState(galloc_context, xplay, Master, xw_rate);')
# Renoise 2.x: its NoteOnMappings are note-on layers (only 3.x says so with a Layer tag)
s = s.replace('''                xrns_ssm *SampleSM = &xdoc->Instruments[InstrumentIdx].SampleSplitMaps[SampleSplitIdx];
''', '''                xrns_ssm *SampleSM = &xdoc->Instruments[InstrumentIdx].SampleSplitMaps[SampleSplitIdx];
                if (bNewSplitMapV2) SampleSM->bIsNoteOn = 1;
''', 1)
# a mapping to a sample without sound data (missing in the file, a plugin's) is left out:
# its rate of 0 made NaN of the whole mix
s = s.replace('''                && SampleSplitMap->bIsNoteOn)''', '''                && SampleSplitMap->bIsNoteOn
                && SampleSplitMap->SampleIndex < Instrument->NumSamples
                && Instrument->Samples[SampleSplitMap->SampleIndex].PCM
                && Instrument->Samples[SampleSplitMap->SampleIndex].LengthSamples > 0
                && Instrument->Samples[SampleSplitMap->SampleIndex].SampleRateHz > 0)''', 1)
# more room for the song's data
s = s.replace('galloc_context->MaximumSizeBytes = Megabytes(8);', 'galloc_context->MaximumSizeBytes = Megabytes(64);')
s = s.replace('#include "tracy/TracyC.h"', '#include "tracy/TracyC.h"\n#undef printf\n#define printf(...) ((void)0)')
open(p, 'w', encoding='latin-1').write(s)
# the header declares void * where the code has the state's type (MSVC lets it pass)
h = p.replace('xrns_player.c', 'xrns_player.h')
t = open(h, encoding='latin-1').read().replace('(void *xstate', '(XRNSPlaybackState *xstate')
open(h, 'w', encoding='latin-1').write(t)
PY
# miniaudio 0.10 decodes WAV, FLAC and Ogg Vorbis with these (public domain), of the same time
DR=3ef228962d5c16a02691a8d287e7a7a9e03fe07c
STB=314d0a6f9af5af27e585336eecea333e95c5a2d8
curl -fsSL -o "$WORK/dr_wav.h" "https://raw.githubusercontent.com/mackron/dr_libs/$DR/dr_wav.h"
curl -fsSL -o "$WORK/dr_flac.h" "https://raw.githubusercontent.com/mackron/dr_libs/$DR/dr_flac.h"
curl -fsSL -o "$WORK/stb_vorbis.c" "https://raw.githubusercontent.com/nothings/stb/$STB/stb_vorbis.c"
cp glue.c "$WORK/"
emcc -O3 -msimd128 -msse3 "$WORK/glue.c" -I"$WORK" \
  -DDR_FLAC_NO_SIMD -DMA_NO_SSE2 -DMA_NO_AVX2 -DMA_NO_NEON -DMA_NO_DEVICE_IO -DMA_NO_ENCODING -DMA_NO_GENERATION -DMA_NO_RESOURCE_MANAGER -DMA_NO_NODE_GRAPH -DMA_NO_ENGINE \
  -Wno-everything \
  -sMODULARIZE=1 -sEXPORT_NAME=createXrns -sSINGLE_FILE=1 -sENVIRONMENT=${XRNS_ENV:-web} -sALLOW_MEMORY_GROWTH=1 \
  -sINITIAL_MEMORY=134217728 -sMAXIMUM_MEMORY=2147483648 -sFILESYSTEM=0 \
  -sEXPORTED_FUNCTIONS=_xw_create,_xw_render,_xw_stopped,_xw_free,_xw_pos,_xw_jump,_xw_seq_length,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32 \
  -o "$WORK/xrns-wasm.js"
mkdir -p ../vendor
{ echo "/* xrns-player by Christopher Hines (public domain, unlicense.org), built for WebAssembly by plugins/renoise/wasm/build.sh from $REPO @ $PIN */"; cat "$WORK/xrns-wasm.js"; } > "${XRNS_OUT:-../vendor/xrns-wasm.js}"
ls -la "${XRNS_OUT:-../vendor/xrns-wasm.js}"
