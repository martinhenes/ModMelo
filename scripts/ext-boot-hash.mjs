// The runtime of the external plugins' pages (src/renderer/ext-boot.js) runs as an inline
// script in a sandboxed iframe (extplugins.js), which has the player's CSP: the CSP in
// index.html lets it in by its hash. Called by the build scripts on their copy; `node
// scripts/ext-boot-hash.mjs` updates src/renderer/index.html. The hash is of the text the browser
// sees: the HTML parser turns CR LF (and a lone CR) into LF in the srcdoc, so a Windows checkout
// (CR LF) must not change it (up to 1.7.6 it did, and no plugin ran on Windows).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function fixBootHash(dir) {
  const bootFile = path.join(dir, 'ext-boot.js');
  const raw = fs.readFileSync(bootFile, 'utf8');
  const boot = raw.replace(/\r\n?/g, '\n');
  if (boot !== raw) fs.writeFileSync(bootFile, boot); // the same file on every system
  if (boot.includes('</script')) throw new Error('ext-boot.js must not contain </script');
  const hash = `'sha256-${crypto.createHash('sha256').update(boot, 'utf8').digest('base64')}'`;
  const file = path.join(dir, 'index.html');
  const html = fs.readFileSync(file, 'utf8');
  const out = html.replace(/(script-src [^;]*?)( 'sha256-[A-Za-z0-9+/=]+')?;/, `$1 ${hash};`);
  if (!out.includes(hash)) throw new Error('index.html: script-src not found');
  if (out !== html) fs.writeFileSync(file, out);
  return hash;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  console.log(fixBootHash(path.join(root, 'src', 'renderer')));
}
