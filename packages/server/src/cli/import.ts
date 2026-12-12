// `reins import hermes`: Hermes' skills (read in place), memory (into USER.md) and cron jobs (paused). Run once. Reads only what hermes-import.ts reads.
import fs from 'node:fs';
import path from 'node:path';
import type { CliCommand, CliCtx } from '../cli-command.js';
import { connect, type Host } from '../cli-host.js';
import { hermesHome, mapJob, readHermesJobs, readHermesMemory, sameJob } from '../hermes-import.js';
import { envHome, loginPath } from '../login.js';
import { applyBatch, userPath } from '../memory-files.js';
import { findSkills } from '../skills.js';

const ID = 'skills-hermes';
const DESCRIPTION = 'Skills from Hermes\' folder, read by the agent in place';
const ONCE = 'Run this once. Entries you edit later come back on a re-run.';
const BUDGET = 500;
const CUT = 100;

type Path = { path: string; dirEnv?: string };
const same = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

const real = (p: string) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

/** The skills folder the server reads: the first manifest path that exists, resolved with this env as the server's env would be. */
function skillsFolder(paths: Path[], env: NodeJS.ProcessEnv): string | undefined {
  const home = envHome(env);
  for (const p of paths) {
    if (!p.path.startsWith('~/') || (!home && !(p.dirEnv && env[p.dirEnv]))) continue;
    const dir = loginPath({ path: p.path, ...(p.dirEnv ? { dirEnv: p.dirEnv } : {}) } as Parameters<typeof loginPath>[0], p.dirEnv ? env[p.dirEnv] : undefined, home);
    try { if (fs.statSync(dir).isDirectory()) return dir; } catch { /* not there */ }
  }
  return undefined;
}

export const command: CliCommand = {
  name: 'import',
  usage: [
    '  reins import hermes [--dry-run] [--from <dir>] [--folder <path>]   (Hermes\' skills, memory and jobs; --dry-run changes nothing)',
    '    --from <dir>: the Hermes folder for memory and jobs  --folder <path>: the folder for jobs that have none',
  ],
  order: 46,
  booleans: ['dry-run'],
  async run(c) {
    if (c.pos[0] !== 'hermes') {
      if (c.pos[0]) c.err(`reins import ${c.pos[0]}: not a command.`);
      return c.usage();
    }
    for (const f of ['from', 'folder']) {
      if (c.flags[f] !== undefined && (typeof c.flags[f] !== 'string' || !(c.flags[f] as string).trim())) { c.err(`--${f} needs a path.`); return 1; }
    }
    const dry = c.flags['dry-run'] === true;
    const bundled = c.mods.mods.find((m) => m.id === ID && m.source === 'bundled') ?? c.mods.mods.find((m) => m.id === ID);
    const manifest = bundled?.manifest as Record<string, unknown> | undefined;
    if (!manifest) { c.err(`The ${ID} mod is not installed.`); return 1; }
    const paths = (Array.isArray(manifest.paths) ? manifest.paths : []) as Path[];
    const found = hermesHome({ ...(typeof c.flags.from === 'string' ? { from: c.flags.from } : {}), env: c.io.env, paths: paths.map((p) => p.path) });
    if ('error' in found) { c.err(found.error); return 1; }

    let host: Host | undefined;
    if (!dry) {
      const h = await connect(c, { start: true });
      if (h === 'none' || h === 'dead') return 1;
      host = h;
    }
    try {
      const a = await skills(c, host, manifest, paths, found.dir);
      const m = await memory(c, dry, found.dir);
      const b = await cron(c, host, found.dir);
      const failed = a || m.failed || b;
      c.out(ONCE);
      const line = await budgetLine(c, host, m.tokens);
      if (line) c.out(line);
      await host?.release();
      return failed ? 1 : 0;
    } finally {
      await host?.close();
    }
  },
};

// Each step prints its own lines and returns true when it failed or the server refused something.

async function skills(c: CliCtx, host: Host | undefined, manifest: Record<string, unknown>, paths: Path[], home: string): Promise<boolean> {
  try {
    const at = skillsFolder(paths, c.io.env);
    if (at && !same(at, real(path.join(home, 'skills')))) c.out(`Skills are read from ${at}; set HERMES_HOME for the server to change it.`);
    if (!host) {
      const all = findSkills({ home: c.dir, cwd: c.cwd, sources: [{ id: ID, read: true, paths }], env: c.io.env }).filter((s) => s.source === ID);
      c.out(`Skills: ${all.length} found, read in place.`);
      const clash = all.filter((s) => s.shadowedBy !== undefined).map((s) => s.name);
      if (clash.length) c.out(`  Shadowed by another skill of the same name: ${clash.slice(0, 10).join(', ')}${clash.length > 10 ? ` and ${clash.length - 10} more` : ''}`);
      return false;
    }
    const raw: Record<string, unknown> = { ...manifest, read: true, description: DESCRIPTION };
    delete raw.pack;
    delete raw.required;
    const r = await host.call<{ error?: string; problems?: string[] }>('POST', '/api/mods/import', {
      file: { reinsMod: 1, files: { 'mod.json': JSON.stringify(raw, null, 2) + '\n' } },
      replaceBuiltin: true,
      newOnly: true,
    });
    if (r.status === 409 && /own copy/.test(r.json?.error ?? '')) { c.out('Skills: already on.'); return false; }
    if (r.status >= 300) { c.err(`Skills: ${r.json?.error ?? `the server answered ${r.status}.`}`); return true; }
    c.out('Skills: on, read in place.');
    for (const p of r.json?.problems ?? []) c.out(`  ${p}`);
    return false;
  } catch (e) {
    c.err(`Skills: ${(e as Error).message}`);
    return true;
  }
}

async function memory(c: CliCtx, dry: boolean, home: string): Promise<{ failed: boolean; tokens?: number }> {
  try {
    const got = readHermesMemory(home);
    for (const n of got.notes) c.out(`Memory: ${n}`);
    const ops = [];
    const texts: string[] = [];
    for (const text of [...got.user, ...got.memory]) {
      if (c.redactor.has(text)) c.out('  skip: holds a saved key');
      else { texts.push(text); ops.push({ op: 'add', target: 'user', text }); }
    }
    if (!ops.length) { c.out('Memory: nothing to add.'); return { failed: false }; }
    // ponytail: the CLI writes USER.md from its own process. The server's per-file queue (memory-files.ts) covers one process only, so a
    // `reins_memory` save in the same instant could lose one of the two writes. Add a server route if that ever shows.
    // c.dir is <REINS_HOME>/.reins (cli.ts), the folder the server uses as its own `dir`.
    const r = await applyBatch({ dir: c.dir, cwd: c.dir, ops, has: c.redactor.has, budgets: { user: 0, project: 0 }, hardCap: false, git: async () => '', dry });
    if ('refused' in r) { c.err(`Memory: ${r.refused}`); return { failed: true }; }
    const added = new Set(r.changes.map((x) => x.text));
    c.out(`Memory: ${r.answer.split(' They are')[0]}`);
    for (const t of texts) c.out(`  ${added.has(t) ? 'add' : 'already there'}: ${c.redactor.redact(t).slice(0, CUT)}`);
    const tokens = Number(/About you: ([\d,]+) tokens/.exec(r.answer)?.[1]?.replace(/,/g, ''));
    return { failed: false, ...(Number.isNaN(tokens) ? {} : { tokens }) };
  } catch (e) {
    c.err(`Memory: ${(e as Error).message}`);
    return { failed: true };
  }
}

async function cron(c: CliCtx, host: Host | undefined, home: string): Promise<boolean> {
  try {
    const got = readHermesJobs(home);
    if ('error' in got) { c.err(`Jobs: ${got.error}`); return true; }
    if (!got.jobs.length) { c.out('Jobs: none in Hermes.'); return false; }
    const folder = typeof c.flags.folder === 'string' ? path.resolve(c.cwd, c.flags.folder) : undefined;
    let have: Array<{ name: unknown; prompt: unknown }> = [];
    if (host) {
      const r = await host.call<{ error?: string; jobs?: typeof have }>('GET', '/api/cron');
      if (r.status >= 300) { c.err(`Jobs: ${r.json?.error ?? `the scheduler answered ${r.status}.`}`); return true; }
      have = r.json?.jobs ?? [];
    }
    c.out('Jobs:');
    let added = 0;
    let refused = false;
    for (const raw of got.jobs) {
      const m = mapJob(raw, { ...(folder ? { folder } : {}) });
      const label = m.name || '(no name)';
      if ('skip' in m) { c.out(`  ${label}: skip: ${m.skip}`); continue; }
      if (!host) { c.out(`  ${label}: add (${String(m.body.schedule)}, folder ${String(m.body.cwd)})`); continue; }
      if (have.some((j) => sameJob(j, m.body as { name: unknown; prompt: unknown }))) { c.out(`  ${label}: already`); continue; }
      const r = await host.call<{ error?: string }>('POST', '/api/cron', m.body);
      if (r.status >= 300) { refused = true; c.out(`  ${label}: skip: ${r.json?.error ?? `the scheduler answered ${r.status}.`}`); continue; }
      added++;
      c.out(`  ${label}: added`);
    }
    if (added) c.out('Imported jobs are paused. Resume one with reins cron resume <id>.');
    return refused;
  } catch (e) {
    c.err(`Jobs: ${(e as Error).message}`);
    return true;
  }
}

/** The line about the USER.md budget, only when the file is over it. The real run asks the server for its setting; else 500. */
async function budgetLine(c: CliCtx, host: Host | undefined, tokens: number | undefined): Promise<string | undefined> {
  let n = tokens;
  if (n === undefined) {
    try { n = Math.ceil(fs.readFileSync(userPath(c.dir), 'utf8').length / 4); } catch { return undefined; }
  }
  let budget = BUDGET;
  if (host) {
    const r = await host.call<{ core?: { userTokens?: number } }>('GET', '/api/memory?lines=0').catch(() => undefined);
    const t = r?.json?.core?.userTokens;
    if (typeof t === 'number' && t > 0) budget = t;
  }
  return n > budget ? `Next: USER.md is about ${n.toLocaleString('en-US')} tokens, over the ${budget.toLocaleString('en-US')} budget. Raise it in Settings > Memory to about 1,500, or every chat will ask the agent to merge entries.` : undefined;
}
