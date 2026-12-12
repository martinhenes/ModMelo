// Finds 4-channel MODs (M.K., M!K!, FLT4, 4CHN) under the given folders, drops duplicates (same bytes)
// and splits them at random (fixed seed) into lists: train, val, test, pool (spare training modules).
//   node split.mjs <folder…> [--out lists] [--train 16] [--val 30] [--test 60] [--pool 300]
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { args } from './common.mjs';

const { opt, rest } = args();
const out = opt.out || path.join(process.cwd(), 'lists');
const seen = new Set();
const mods = [];
function walk(d, depth = 0) {
  if (depth > 6) return;
  let es;
  try {
    es = fs.readdirSync(d, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of es) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, depth + 1);
    else if (/\.mod$/i.test(e.name) || /^mod\./i.test(e.name)) {
      try {
        const b = fs.readFileSync(p);
        if (b.length < 15000 || !['M.K.', 'M!K!', 'FLT4', '4CHN'].includes(b.toString('latin1', 1080, 1084))) continue;
        let used = 0;
        for (let i = 0; i < 31; i++) if (b.readUInt16BE(20 + i * 30 + 22) > 1) used++;
        if (used < 4) continue;
        const h = crypto.createHash('md5').update(b).digest('hex');
        if (seen.has(h)) continue;
        seen.add(h);
        mods.push(p);
      } catch {}
    }
  }
}
rest.forEach((r) => walk(r));
let s = 20261211;
const rnd = () => {
  s ^= s << 13;
  s ^= s >>> 17;
  s ^= s << 5;
  return (s >>> 0) / 4294967296;
};
mods.sort();
for (let i = mods.length - 1; i > 0; i--) {
  const j = Math.floor(rnd() * (i + 1));
  [mods[i], mods[j]] = [mods[j], mods[i]];
}
fs.mkdirSync(out, { recursive: true });
let at = 0;
for (const [name, n] of [['train', +opt.train || 16], ['val', +opt.val || 30], ['test', +opt.test || 60], ['pool', +opt.pool || 300]]) {
  fs.writeFileSync(path.join(out, name + '.json'), JSON.stringify(mods.slice(at, at + n), null, 1));
  at += n;
}
console.log(`${mods.length} modules → ${out}/{train,val,test,pool}.json`);
