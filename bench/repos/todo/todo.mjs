// A tiny todo lister: node todo.mjs list
import fs from 'node:fs';

const items = JSON.parse(fs.readFileSync(new URL('./todos.json', import.meta.url), 'utf8'));
const [cmd] = process.argv.slice(2);

if (cmd === 'list') {
  for (const t of items) console.log(`${t.id} [${t.done ? 'x' : ' '}] ${t.title}`);
} else {
  console.error('usage: node todo.mjs list');
  process.exit(1);
}
