// Shared parts of the instrument detection training: paths, the module renderer, the cache, a process pool.
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { fileURLToPath } from 'url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '../..');
export const SRC = process.env.INST_SRC || path.join(ROOT, 'src/renderer'); // worker and core under test
export const CACHE = process.env.INST_CACHE || path.join(os.homedir(), '.cache', 'modmelo-instruments');
export const RATE = 44100;

// libopenmpt (the wasm build the app plays modules with)
let mpt = null;
export async function openmpt() {
  if (!mpt) mpt = await (await import(path.join(ROOT, 'node_modules/chiptune3/libopenmpt.worklet.js'))).default();
  return mpt;
}

// Cache folder of a module: by the hash of its bytes
export function caseDir(file) {
  const key = crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex').slice(0, 10);
  return path.join(CACHE, key);
}

export const readJSON = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

export function args(argv = process.argv.slice(2)) {
  const opt = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2);
      if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) opt[k] = argv[++i];
      else opt[k] = true;
    } else rest.push(argv[i]);
  }
  return { opt, rest };
}

// Runs `node script --one <file> …extra` for every file, `jobs` at a time; each child prints one JSON line
export function pool(script, files, extra = [], jobs = Math.max(1, os.cpus().length - 1), env = {}) {
  const out = [];
  let next = 0;
  let done = 0;
  return new Promise((resolve) => {
    if (!files.length) return resolve(out);
    const start = () => {
      if (next >= files.length) return;
      const f = files[next++];
      execFile(process.execPath, [script, '--one', f, ...extra], { maxBuffer: 1 << 28, env: { ...process.env, ...env } }, (err, stdout, stderr) => {
        if (err) process.stderr.write(`failed: ${f}\n${stderr}\n`);
        else for (const line of stdout.trim().split('\n')) if (line.startsWith('{')) out.push(JSON.parse(line));
        process.stderr.write(`\r${++done}/${files.length}`);
        if (done === files.length) {
          process.stderr.write('\n');
          resolve(out);
        } else start();
      });
    };
    for (let i = 0; i < Math.min(jobs, files.length); i++) start();
  });
}

// A list of module files: a JSON array or a text file with one path per line
export function list(p) {
  const t = fs.readFileSync(p, 'utf8').trim();
  return t.startsWith('[') ? JSON.parse(t) : t.split('\n').filter(Boolean);
}
