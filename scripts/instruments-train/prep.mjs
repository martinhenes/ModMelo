// Ground truth for one 4-channel MOD, from its pattern data's instruments (= samples):
//  - mix.mp3: the first LIMIT s rendered by libopenmpt, encoded with lame at 128 kbit/s (what the detector hears)
//  - gt.json: per sample used in the played orders, when it sounds on the detector's frame grid (11.6 ms).
//    "Sounds" is measured, not guessed from the pattern: the module is rendered again with every other
//    sample's data zeroed, so effects, volume slides and decays are exactly as played. A frame counts when the
//    sample is within 30 dB of its own peak and no more than 15 dB under the whole mix; rel = its median level
//    relative to the mix (dB) while it sounds.
// The renders of all samples add up to the mix (checked: sumErrDb).
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { openmpt, caseDir, RATE, readJSON, args, pool, list } from './common.mjs';

const LIMIT = +process.env.LIMIT || 90; // seconds per module
const HOP = 512; // detector grid at 44.1 kHz (256 at 22.05 kHz)
const WIN = 4096;

export function parseMod(b) {
  const samples = [];
  for (let i = 0; i < 31; i++) {
    const o = 20 + i * 30;
    samples.push({ n: i + 1, name: b.toString('latin1', o, o + 22).replace(/\0.*$/s, '').trim(), len: b.readUInt16BE(o + 22) * 2 });
  }
  const songLen = b[950];
  let maxPat = 0;
  for (let i = 0; i < 128; i++) maxPat = Math.max(maxPat, b[952 + i]);
  let off = 1084 + (maxPat + 1) * 1024;
  for (const s of samples) {
    s.off = off;
    off += s.len;
  }
  const used = new Set();
  for (let i = 0; i < songLen; i++) {
    const p = b[952 + i];
    for (let r = 0; r < 64; r++)
      for (let c = 0; c < 4; c++) {
        const o = 1084 + p * 1024 + r * 16 + c * 4;
        const ins = (b[o] & 0xf0) | (b[o + 2] >> 4);
        if (ins) used.add(ins);
      }
  }
  return { samples, used };
}

// Only sample n left audible
export function isolate(buf, samples, n) {
  const b = Buffer.from(buf);
  for (const o of samples) if (o.n !== n) b.fill(0, Math.min(o.off, b.length), Math.min(o.off + o.len, b.length));
  return b;
}

export function render(m, buf, seconds) {
  const p = m._malloc(buf.length);
  m.HEAPU8.set(buf, p);
  const mod = m._openmpt_module_create_from_memory(p, buf.length, 0, 0, 0);
  m._free(p);
  if (!mod) throw new Error('libopenmpt cannot open the module');
  m._openmpt_module_set_repeat_count(mod, 0);
  const total = (Math.min(seconds, m._openmpt_module_get_duration_seconds(mod)) * RATE) | 0;
  const L = new Float32Array(total);
  const R = new Float32Array(total);
  const N = 4096;
  const pl = m._malloc(N * 4);
  const pr = m._malloc(N * 4);
  let at = 0;
  while (at < total) {
    const n = m._openmpt_module_read_float_stereo(mod, RATE, Math.min(N, total - at), pl, pr);
    if (!n) break;
    L.set(m.HEAPF32.subarray(pl >> 2, (pl >> 2) + n), at);
    R.set(m.HEAPF32.subarray(pr >> 2, (pr >> 2) + n), at);
    at += n;
  }
  m._free(pl);
  m._free(pr);
  m._openmpt_module_destroy(mod);
  return { L: L.subarray(0, at), R: R.subarray(0, at) };
}

const hann = Float32Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN));
function frameEnergy(x) {
  const n = Math.floor(x.length / HOP);
  const e = new Float32Array(n);
  for (let j = 0; j < n; j++) {
    const c = j * HOP - WIN / 2;
    let s = 0;
    for (let i = 0; i < WIN; i++) {
      const k = c + i;
      if (k >= 0 && k < x.length) s += hann[i] * x[k] * x[k];
    }
    e[j] = s;
  }
  return e;
}

function wav(L, R, file) {
  const data = Buffer.alloc(L.length * 4);
  for (let i = 0; i < L.length; i++) {
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(L[i] * 32767))), i * 4);
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(R[i] * 32767))), i * 4 + 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(2, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 4, 28);
  h.writeUInt16LE(4, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}

export async function prepare(file) {
  const dir = caseDir(file);
  const gtFile = path.join(dir, 'gt.json');
  if (fs.existsSync(gtFile)) return readJSON(gtFile);
  fs.mkdirSync(dir, { recursive: true });
  const m = await openmpt();
  const buf = fs.readFileSync(file);
  const { samples, used } = parseMod(buf);
  const mix = render(m, buf, LIMIT);
  const mono = Float32Array.from(mix.L, (v, i) => 0.5 * (v + mix.R[i]));
  const w = path.join(dir, 'mix.wav');
  wav(mix.L, mix.R, w);
  execFileSync('lame', ['--quiet', '-b', '128', w, path.join(dir, 'mix.mp3')]);
  fs.unlinkSync(w);
  const eMix = frameEnergy(mono);
  const inst = [];
  const sum = new Float32Array(mono.length);
  for (const s of samples) {
    if (!used.has(s.n) || s.len < 4) continue;
    const r = render(m, isolate(buf, samples, s.n), LIMIT);
    const x = Float32Array.from(r.L, (v, i) => 0.5 * (v + r.R[i]));
    for (let i = 0; i < Math.min(x.length, sum.length); i++) sum[i] += x[i];
    const e = frameEnergy(x);
    let peak = 0;
    for (const v of e) if (v > peak) peak = v;
    if (peak < 1e-6) continue;
    const act = new Uint8Array(e.length);
    const rel = [];
    for (let j = 0; j < e.length; j++) {
      act[j] = e[j] > peak * 1e-3 && e[j] > (eMix[j] || 0) * 10 ** -1.5 ? 1 : 0;
      if (act[j]) rel.push(10 * Math.log10(e[j] / (eMix[j] + 1e-12) + 1e-12));
    }
    if (rel.length < 20) continue;
    rel.sort((a, b) => a - b);
    inst.push({ n: s.n, name: s.name, on: rel.length, rel: rel[rel.length >> 1], act: Buffer.from(act).toString('base64') });
  }
  let err = 0;
  let tot = 0;
  for (let i = 0; i < mono.length; i++) {
    err += (mono[i] - sum[i]) ** 2;
    tot += mono[i] ** 2;
  }
  const gt = { file, frames: eMix.length, seconds: mono.length / RATE, sumErrDb: 10 * Math.log10(err / tot + 1e-12), inst };
  fs.writeFileSync(gtFile, JSON.stringify(gt));
  return gt;
}

// node prep.mjs <module>: prints the instruments found; --list <list>: prepares every module of a list
// (in parallel processes, those already prepared are skipped)
if (process.argv[1] && process.argv[1].endsWith('prep.mjs')) {
  const { opt, rest } = args();
  if (opt.one) {
    const gt = await prepare(opt.one);
    console.log(JSON.stringify({ file: path.basename(opt.one), inst: gt.inst.length }));
  } else if (opt.list) {
    const files = list(opt.list).filter((f) => !fs.existsSync(path.join(caseDir(f), 'gt.json')));
    const res = await pool(fileURLToPath(import.meta.url), files);
    console.log(`${res.length} of ${files.length} modules prepared`);
  } else {
    const gt = await prepare(rest[0]);
    console.log(`${gt.inst.length} instruments, renders add up to the mix within ${gt.sumErrDb.toFixed(1)} dB`);
    for (const i of gt.inst) console.log(String(i.n).padStart(2), i.name.padEnd(22), `${((100 * i.on) / gt.frames).toFixed(0)}% of the time, ${i.rel.toFixed(1)} dB vs mix`);
  }
}
