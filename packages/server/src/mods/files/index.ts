// The `files` route mod (W46): the Files side lists a chat's folder and reads one file. The folder is always the chat's own.
import fs from 'node:fs';
import path from 'node:path';
import { chatMedia } from '../../chat-media.js';
import { binary } from '../../edits.js';
import { MAX } from '../../git-changes.js';
import { HOME_UNKNOWN_WORDS, homeGuard, readBoundedSync } from '../../loop/fileio.js';
import { confine, HOME_WORDS } from '../../loop/paths.js';
import type { ModApi, RouteHost, RouteReply, RouteReq } from '../types.js';

const LIST_MAX = 500;
const KEY_WORDS = 'Reins does not open files that may hold keys.';
const OUTSIDE = "This is outside the chat's folder.";
const bad = (status: number, error: string): RouteReply => ({ status, body: { error } });

// The one table of names that may hold keys. Compared in lower case on Windows.
const SAMPLE = /\.(example|sample|template)$/;
const KEY_EXT = /\.(pem|key|p12|pfx|jks|keystore)$/;
const KEY_NAMES = new Set(['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', '.npmrc', '.netrc', '.pgpass', '.git-credentials', '.pypirc', 'secrets.json', 'credentials', 'credentials.json']);
export function isSecretName(name: string): boolean {
  const n = process.platform === 'win32' ? name.toLowerCase() : name;
  if (n === '.env' || (n.startsWith('.env.') && !SAMPLE.test(n))) return true;
  return KEY_EXT.test(n) || KEY_NAMES.has(n);
}

function list(host: RouteHost, cwd: string, r: RouteReq): RouteReply {
  const dir = r.query.get('dir') || '.';
  const c = confine(dir, { cwd, home: host.dir });
  if (!c.ok) return bad(400, c.reason);
  if (!c.inside) return bad(400, OUTSIDE);
  let found: fs.Dirent[];
  try { found = fs.readdirSync(c.abs, { withFileTypes: true }); } catch (e) {
    return bad(400, `Reins cannot list this folder (${(e as { code?: string }).code ?? 'error'}).`);
  }
  const type = (d: fs.Dirent) => (d.isSymbolicLink() ? 'link' : d.isDirectory() ? 'dir' : 'file') as 'link' | 'dir' | 'file';
  const sorted = found.map((d) => ({ name: d.name, type: type(d) }))
    .sort((a, b) => Number(b.type === 'dir') - Number(a.type === 'dir') || a.name.localeCompare(b.name, undefined, { numeric: true }));
  const entries: Array<{ name: string; type: string; secret?: true }> = [];
  let i = 0;
  for (; i < sorted.length && entries.length < LIST_MAX; i++) {
    const e = sorted[i]!;
    if (!confine(path.posix.join(dir, e.name), { cwd, home: host.dir }).ok) continue; // the home inside the folder
    entries.push(e.type !== 'dir' && isSecretName(e.name) ? { ...e, secret: true } : e);
  }
  const more = sorted.length - i;
  return { status: 200, body: more > 0 ? { entries, more } : { entries } };
}

function read(host: RouteHost, cwd: string, r: RouteReq): RouteReply {
  const rel = r.query.get('path') ?? '';
  const c = confine(rel, { cwd, home: host.dir });
  if (!c.ok) return bad(400, c.reason);
  if (!c.inside) return bad(400, OUTSIDE);
  // The asked name and the real name: a link `notes.txt` to `.env` is still `.env`.
  if (isSecretName(path.basename(rel)) || isSecretName(path.basename(c.abs))) return bad(400, KEY_WORDS);
  try {
    const got = readBoundedSync(c.abs, MAX);
    if (got === 'notfile' || got === 'stopped') return { status: 200, body: { gone: true } };
    const home = homeGuard(host.dir)(got.st);
    if (home !== 'ok') return bad(400, home === 'home' ? HOME_WORDS : HOME_UNKNOWN_WORDS);
    if (got.over) return { status: 200, body: { over: true, size: Number(got.st.size) } };
    return { status: 200, body: binary(got.buf) ? { binary: true } : { text: host.redact(got.buf.toString('utf8')) } };
  } catch (e) {
    if ((e as { code?: string }).code === 'ENOENT') return { status: 200, body: { gone: true } };
    return bad(500, `Reins cannot read this file (${(e as { code?: string }).code ?? 'error'}).`);
  }
}

export default function (api: ModApi): void {
  api.registerRoute('files', (host) => (r) => {
    if (r.method !== 'GET' || !['list', 'read', 'media'].includes(r.sub)) return bad(404, 'Not found.');
    const chat = host.chat(r.query.get('session') ?? '');
    if (!chat) return bad(404, 'No such chat.'); // the folder is the chat's; a `cwd=` in the query is never read
    if (r.sub === 'media') return chatMedia(host.dir, chat.cwd, r.query.get('path') ?? '', (s) => host.redact(s)).then((m) => ('error' in m ? bad(400, m.error) : { status: 200, body: m }));
    return r.sub === 'list' ? list(host, chat.cwd, r) : read(host, chat.cwd, r);
  });
}
