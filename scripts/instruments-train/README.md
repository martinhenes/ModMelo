# Instrument detection: training and accuracy

Tools that measure how well the pattern view's "Detect instruments" tab finds the instruments of a song,
and train the part of it that is learned from data. Nothing here ships with the app; the app ships the
result (`const PAIRS` in `src/renderer/instruments.core.js`).

Ground truth comes from 4-channel MODs: their instruments are their samples, the numbers in the pattern
view's instrument column. Each module is rendered by libopenmpt (the wasm build the app plays with,
`node_modules/chiptune3`), encoded to MP3 (lame, 128 kbit/s) – that is what the detector hears – and rendered
once more per sample with every other sample's data zeroed. So for every instrument we know exactly when it
sounds, with its effects, volume and decay, and the renders add up to the mix (`sumErrDb`, about −117 dB).

Needs `ffmpeg` and `lame` on the PATH. The cache (`~/.cache/modmelo-instruments`, or `INST_CACHE`) holds
per module the MP3, `gt.json` and `pairs.json`.

```bash
node scripts/instruments-train/split.mjs ~/Music/Moduly --out lists        # lists/{train,val,test,pool}.json
node scripts/instruments-train/prep.mjs some.mod                           # one module's instruments
node scripts/instruments-train/bench.mjs lists/val.json --v                # accuracy of the current detector
node scripts/instruments-train/bench.mjs lists/val.json --set NO_PAIRS=1   # … with the worker's tunables changed
node scripts/instruments-train/pairs.mjs lists/train.json                  # training rows
node scripts/instruments-train/train-pairs.mjs lists/train.json lists/pool.json --val lists/val.json --write
```

`bench.mjs` runs `instruments.worker.js` itself, in a vm, fed with blocks of the stereo MP3 the way
`capture.worklet.js` sends them (`INST_SRC=<dir>` tests another copy). Per module the first 90 s.

## Neural model (experiment)

`nn.py` trains a model that does the whole task at once, like speaker diarization: from the stereo spectra
(`features.mjs`: the worker's own `Spec`, 2 × 96 semitone bands every 11.6 ms) it says every 46 ms, for each of
32 slots, whether it sounds; one instrument should keep one slot. A convolutional front end, then blocks of
self-attention over the whole song (it can notice that a sample repeats), a local convolution and a
feed-forward layer, no absolute positions; trained permutation-invariant (each instrument matched to its best
slot by the Hungarian method).

```bash
uv venv ~/.cache/modmelo-instruments/venv -p 3.13   # or python3.13 -m venv
~/.cache/modmelo-instruments/venv/bin/pip install torch numpy scipy
node scripts/instruments-train/prep.mjs --list lists/nn-train.json        # ground truth (parallel)
node scripts/instruments-train/features.mjs lists/nn-train.json           # model input
PY=~/.cache/modmelo-instruments/venv/bin/python
$PY scripts/instruments-train/nn.py pack lists/nn-train.json train.pt
$PY scripts/instruments-train/nn.py pack lists/val.json val.pt
$PY scripts/instruments-train/nn.py train train.pt val.pt model.pt --steps 4000
$PY scripts/instruments-train/nn.py predict model.pt lists/test.json      # pred.u8 per module
node scripts/instruments-train/nnscore.mjs lists/test.json --v           # same scores as bench.mjs
```

## Scores

Each instrument gets at most one source (optimal one-to-one assignment by F1 of "sounds" per 11.6 ms frame):

- **F1 weighted** – by how long each instrument sounds;
- **F1 instruments** – every instrument the same; one without a source of its own scores 0;
- **F1 sources** – every source shown the same; one that matches no instrument scores 0 (extra numbers cost);
- **SCORE** – the mean of the three.

An instrument "sounds" in a frame when it is within 30 dB of its own peak and no more than 15 dB under the
mix; a source when its share of the frame is at least `SHARE`·50/64.

## The pair model

The worker learns 48 spectral templates per song (NMF on the stereo semitone spectrum) and joins templates
into sources. Which templates are one instrument is decided by a small network (13 inputs, 16 hidden tanh
units) trained on pairs of templates from modules whose instruments are known: shape after shifting to the
same pitch, harmonic profile, pitch distance, attack, how often the two sound together, how often one starts
as the other stops (a channel playing the next note of the same sample), how much each sounds, and the
distance of their places in the stereo field. Templates are joined (average linkage) while the probability
is at least `PAIR_AT`, and further until there are no more than 32 sources.

## Results (December 2026)

60 held-out modules (never used for training or tuning), first 90 s each, MP3 128 kbit/s, 14.6 instruments
per module on average:

| detector | SCORE | F1 weighted | F1 instruments | F1 sources | sources |
|---|---|---|---|---|---|
| first version (mono, 24 templates, grouping by harmonic profile) | 42.6 | 51.0 | 27.5 | 49.3 | 6.8 |
| stereo, 48 templates, grouping by shape (`--set NO_PAIRS=1`) | 42.6 | 53.0 | 30.1 | 44.7 | 8.3 |
| stereo, 48 templates, pair model (`PAIR_AT` 0.7, default) | 41.7 | 60.4 | 42.6 | 22.1 | 25.9 |

F1 per instrument by how much of the time it sounds (first version → pair model): under 5 % 0 → 15,
5–15 % 9 → 31, 15–35 % 32 → 49, over 35 % 74 → 76. The pair model finds far more of the instruments, but
splits some into several sources, so the shown sources are less clean.

What was tried and did not help: shift-invariant NMF (one template per instrument at every pitch) – even with
the module's own samples as templates the activations mix instruments up; L1 sparseness in the learning (with
Kullback–Leibler and templates of unit sum it only rescales the activations); the activity as a share of the
frame's power instead of its (compressed) magnitude.

Ceiling: with templates learned from each instrument's own isolated render (what perfect learning could give),
the same activation step scores 60 (mono) and 66 (stereo) on the training set.
