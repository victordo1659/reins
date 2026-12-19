// `reins mods migrate`: rewrites old mod.json files under `<home>/mods` to the new kind names, in place.
// The old bytes go to `<home>/mods-backup/<stamp>/<id>/mod.json` first. A mod that was trusted stays trusted (its new hash is
// trusted); one that was not stays untrusted. Exported files on disk are not touched: they keep loading through the alias.
import fs from 'node:fs';
import path from 'node:path';
import { modTrusted, reloaded, serial, setTrust, type ModEnv, type Reply } from './actions.js';
import { upgradeManifest } from './aliases.js';
import { hashFiles, parseManifest, readFolder } from './loader.js';

const text = (e: unknown) => (e instanceof Error ? e.message.split('\n')[0]! : String(e));

export function migrateMods(env: ModEnv): Promise<Reply> {
  const home = env.home;
  return serial(home, async () => {
    const root = path.join(home, 'mods');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backup = path.join(home, 'mods-backup', stamp);
    const lines: string[] = [];
    let done = 0;
    let skipped = 0;
    const skip = (id: string, why: string) => { skipped++; lines.push(`${id}: skipped, ${why.replace(/^[^:]*mod\.json: /, '')}`); };

    let names: fs.Dirent[] = [];
    try { names = fs.readdirSync(root, { withFileTypes: true }); } catch { /* no mods folder: nothing to do */ }
    for (const d of names.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const id = d.name;
      const dir = path.join(root, id);
      const file = path.join(dir, 'mod.json');
      if (d.isSymbolicLink()) { skip(id, 'it is a link, and a link is never followed.'); continue; }
      if (!d.isDirectory()) continue;
      let buf: Buffer;
      try {
        if (fs.lstatSync(file).isSymbolicLink()) { skip(id, 'mod.json is a link, and a link is never followed.'); continue; }
        buf = fs.readFileSync(file);
      } catch { continue; } // no mod.json: the loader words that
      const parsed = parseManifest(buf, `${id}/mod.json`, { upgrade: false });
      if ('error' in parsed) { skip(id, parsed.error); continue; }
      const up = upgradeManifest(parsed.raw);
      if ('skip' in up) { skip(id, up.skip); continue; }
      if (!up.from) continue;

      let trusted = false;
      try {
        trusted = modTrusted(home, id, hashFiles(readFolder(dir, id)));
      } catch (e) { skip(id, text(e)); continue; }
      const kept = path.join(backup, id, 'mod.json');
      const tmp = path.join(backup, id, 'mod.json.new');
      try {
        fs.mkdirSync(path.dirname(kept), { recursive: true });
        fs.writeFileSync(kept, buf);
        fs.writeFileSync(tmp, JSON.stringify(up.raw, null, 2) + '\n', { flag: 'wx' });
        fs.renameSync(tmp, file);
      } catch {
        try { fs.rmSync(tmp, { force: true }); fs.writeFileSync(file, buf); } catch { /* the old file is still there if the write never began */ }
        skip(id, 'could not be written; nothing changed.');
        continue;
      }
      done++;
      if (trusted) setTrust(home, id, hashFiles(readFolder(dir, id)));
      lines.push(`${id}: ${up.from} -> ${String(up.raw.kind)}${trusted ? ', trust kept' : ''}`);
    }
    if (!done && !skipped) lines.push('Nothing to change.');
    else lines.push(`${done} rewritten, ${skipped} skipped.${done ? ` The old files are in ~/.reins/mods-backup/${stamp}.` : ''}`);
    return reloaded(env, { lines, skipped });
  });
}
