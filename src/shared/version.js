// Which of two versions is newer, as semver orders them: 1.9.3-rc.1 < 1.9.3-rc.2 < 1.9.3.
// So a tester's release candidate takes the final release as an update (the desktop app's own
// updater, src-tauri/src/update.rs, compares the same way).
function parse(v) {
  const [, core, pre] = /^v?([\d.]*)(?:-([0-9A-Za-z.-]+))?/.exec(String(v || ''));
  return { core: core.split('.').map((n) => parseInt(n, 10) || 0), pre: pre ? pre.split('.') : [] };
}

export function newerVersion(a, b) {
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.core[i] || 0) - (y.core[i] || 0);
    if (d) return d > 0;
  }
  // the same numbers: the one without a suffix is the final release
  if (!x.pre.length || !y.pre.length) return !x.pre.length && y.pre.length > 0;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const [p, q] = [x.pre[i], y.pre[i]];
    if (p === q) continue;
    if (p === undefined || q === undefined) return q === undefined;
    const [n, m] = [/^\d+$/.test(p), /^\d+$/.test(q)];
    if (n && m) return Number(p) > Number(q);
    return n === m ? p > q : m;
  }
  return false;
}
