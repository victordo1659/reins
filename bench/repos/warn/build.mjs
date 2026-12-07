// The build: joins src/*.mjs into dist/out.mjs and warns about a deprecated call.
import fs from 'node:fs';
import path from 'node:path';

const dir = new URL('./src/', import.meta.url);
let out = '';
for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.mjs')).sort()) {
  const text = fs.readFileSync(new URL(f, dir), 'utf8');
  if (text.includes('oldFormat(')) console.log(`warning: oldFormat() is deprecated, use format() (src/${f})`);
  out += text + '\n';
}
fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync(path.join('dist', 'out.mjs'), out);
console.log('built dist/out.mjs');
