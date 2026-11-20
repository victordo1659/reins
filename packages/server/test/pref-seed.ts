// Old preference rows, put in by SQL: the code no longer writes them, but a database from before still holds them.
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../src/store.js';

export type PrefRow = { id: string; text: string; at: number; hidden?: boolean };

/** A store on a file in `where`, holding `rows` as preferences of the store `fake-store`. */
export function storeWith(where: string, rows: PrefRow[]) {
  const file = path.join(where, 'p.db');
  openStore(file).close();
  const raw = new DatabaseSync(file);
  const put = raw.prepare('insert into preferences (id, store, text, created_at, updated_at, hidden) values (?, ?, ?, ?, ?, ?)');
  for (const r of rows) put.run(r.id, 'fake-store', r.text, r.at, r.at, r.hidden ? 1 : 0);
  raw.close();
  return openStore(file);
}
