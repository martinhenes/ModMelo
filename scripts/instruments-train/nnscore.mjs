// Scores the neural model's predictions (pred.u8 from nn.py predict) with the same measure as bench.mjs:
//   node nnscore.mjs <list> [--v] [--out results.jsonl]
import fs from 'fs';
import path from 'path';
import { caseDir, args, list } from './common.mjs';
import { score, summary } from './bench.mjs';

const SLOTS = 32;
const { opt, rest } = args();
const res = [];
for (const f of list(rest[0])) {
  const dir = caseDir(f);
  const p = path.join(dir, 'pred.u8');
  if (!fs.existsSync(p)) continue;
  const gt = JSON.parse(fs.readFileSync(path.join(dir, 'gt.json')));
  const act = new Uint8Array(fs.readFileSync(p));
  const n = Math.floor(act.length / SLOTS);
  const msgs = [{ cmd: 'frames', j0: 0, n, ids: Int16Array.from({ length: SLOTS }, (_, i) => i + 1), act }];
  res.push({ file: path.basename(f), ...score(gt, msgs) });
}
if (opt.out) fs.writeFileSync(opt.out, res.map((r) => JSON.stringify(r)).join('\n') + '\n');
summary(res, opt.v);
