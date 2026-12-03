// Builds one task's world, once, for every harness: the work folder, the skill files and the MCP server list. Each harness has a `form`
// (below) that writes the same list in its own shape, so no harness sees a server or a skill that another does not.
// Logins are read here and never printed: the Claude token from the file named in REINS_BENCH_CLAUDE_TOKEN_FILE, the ChatGPT login from a copy of
// auth.json in one temp CODEX_HOME that Reins chatgpt-sub and Codex share (they run one after the other, never at once).
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { slug } from './trace.mjs';

export const BENCH = fileURLToPath(new URL('..', import.meta.url));
export const ROOT = path.dirname(BENCH);
export const REINS_CLI = path.join(ROOT, 'packages/server/dist/cli.js');
export const MCP_START_SEC = 60;   // every harness gets the same start bound for an MCP server (Reins: pool.ts:75)

const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const tomlStr = (s) => JSON.stringify(String(s));
const secret = /TOKEN|KEY|SECRET|AUTH/i;

// ---- content (B2's): bench/tasks/*.mjs, bench/lib/servers.mjs (`servers()`), bench/lib/skills.mjs (`skills()`, `playbooks()`), bench/repos/<name>/
export async function loadTasks() {
  const dir = path.join(BENCH, 'tasks');
  const tasks = new Map();
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.mjs')).sort()) { const t = (await import(pathToFileURL(path.join(dir, f)).href)).default; tasks.set(t.id, t); }
  return tasks;
}

/** One world: a work folder (a copy of the task's repo, if it has one), every server, every skill (and every playbook, for Reins). `variant` is one entry of a task's `variants`. */
export async function makeWorld(task, run, variant) {
  const dir = fs.mkdtempSync(path.join(run.tmp, `${task.id}-`));
  const work = path.join(dir, 'work');
  fs.mkdirSync(work, { recursive: true });
  if (task.repo) fs.cpSync(path.join(BENCH, 'repos', task.repo), work, { recursive: true });
  const servers = (await import('./servers.mjs')).servers();
  for (const s of servers) if (slug(s.label) !== s.id) throw new Error(`server ${s.id}: its id must be the slug of its label "${s.label}"`);
  const lib = await import('./skills.mjs');
  const world = { dir, work, task, prompt: task.prompt, servers, skills: lib.skills(), playbooks: lib.playbooks(), settings: {} };
  task.setup?.(world);
  Object.assign(world.settings, variant?.settings);
  return world;
}

// ---- logins
export function claudeToken(run) {
  const file = process.env.REINS_BENCH_CLAUDE_TOKEN_FILE;
  if (!file && run.dry) return '';   // a dry run builds the world and calls no model
  if (!file) throw new Error('REINS_BENCH_CLAUDE_TOKEN_FILE is not set: name the file that holds the output of `claude setup-token`.');
  return fs.readFileSync(file, 'utf8').trim();
}
const codexAuth = () => process.env.REINS_BENCH_CODEX_AUTH || path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'auth.json');
const sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
/** The one temp CODEX_HOME of the run, holding a copy of auth.json (made on first use). */
export function sharedCodexHome(run) {
  if (!run.codex) {
    const home = path.join(run.tmp, 'codex-home');
    fs.mkdirSync(home, { recursive: true });
    if (!run.dry) fs.copyFileSync(codexAuth(), path.join(home, 'auth.json'));
    run.codex = { home, before: run.dry ? '' : sha(path.join(home, 'auth.json')) };
  }
  return run.codex.home;
}
/** Both users of the login refresh the same file, so a changed copy goes back to the owner's auth.json at the end of the run. */
export function codexBack(run) {
  if (!run.codex) return false;
  const copy = path.join(run.codex.home, 'auth.json');
  if (!fs.existsSync(copy) || sha(copy) === run.codex.before) return false;
  fs.copyFileSync(copy, codexAuth());
  return true;
}

// ---- forms: the world in each harness's own shape. Each returns { env } (added to the process env) and writes its files.
/** The env a CLI starts with: this process's, minus any API key, and with the user's home moved into the world (Codex reads ~/.agents/skills, so the owner's own skills would show otherwise). */
const base = (world) => {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (/^(CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY|OPENAI_API_KEY)$/.test(k)) delete e[k];
  const home = path.join(world.dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  return { ...e, HOME: home, USERPROFILE: home };
};

export const forms = {
  /** Reins: skills in <REINS_HOME>/.reins/skills, the playbooks in workflows/, one mcp-server mod per server (trusted by the hash of its folder, as the loader test does). */
  async reins(world, run, sub) {
    const home = path.join(world.dir, 'reins-home', '.reins');
    for (const { name, text } of world.skills) put(path.join(home, 'skills', name, 'SKILL.md'), text);
    const { hashFiles, readFolder } = await import(pathToFileURL(path.join(ROOT, 'packages/server/dist/mods/loader.js')).href);
    const trust = {};
    for (const s of world.servers) {
      const folder = path.join(home, 'mods', s.id);
      const command = [s.command, ...s.args].map((a) => `"${a}"`).join(' ');
      put(path.join(folder, 'mod.json'), JSON.stringify({ reins: 1, id: s.id, version: '1.0.0', order: 10, kind: 'mcp-server', label: s.label, command }, null, 2));
      trust[s.id] = hashFiles(readFolder(folder, s.id));
    }
    put(path.join(home, 'mod-trust.json'), JSON.stringify(trust));
    for (const { file, text } of world.playbooks) put(path.join(home, 'workflows', file), text);
    if (Object.keys(world.settings).length) {   // the settings a task or a variant names, written into the store before the server opens it (not every key has a route)
      const store = (await import(pathToFileURL(path.join(ROOT, 'packages/server/dist/store.js')).href)).openStore(path.join(home, 'reins.db'));
      for (const [k, v] of Object.entries(world.settings)) store.putSetting(k, v);
      store.close();
    }
    const env = { ...base(world), REINS_HOME: path.dirname(home), KNOWL_HOME: path.join(world.dir, 'knowl'), CLAUDE_CONFIG_DIR: path.join(world.dir, 'claude-config') };
    if (sub === 'claude-sub') env.CLAUDE_CODE_OAUTH_TOKEN = claudeToken(run);
    else env.CODEX_HOME = sharedCodexHome(run);
    return { env, home };
  },
  /** Claude Code: skills in its config folder, an mcp.json of the same servers, and the 60 s start bound. */
  'claude-code'(world, run) {
    const cfg = path.join(world.dir, 'claude-config');
    for (const { name, text } of world.skills) put(path.join(cfg, 'skills', name, 'SKILL.md'), text);
    const mcp = path.join(world.dir, 'mcp.json');
    put(mcp, JSON.stringify({ mcpServers: Object.fromEntries(world.servers.map((s) => [s.id, { command: s.command, args: s.args }])) }, null, 2));
    return { env: { ...base(world), CLAUDE_CONFIG_DIR: cfg, CLAUDE_CODE_OAUTH_TOKEN: claudeToken(run), MCP_TIMEOUT: String(MCP_START_SEC * 1000) }, mcp };
  },
  /** Codex: skills and config.toml in the shared CODEX_HOME (cleared first: the home outlives the task, the world does not). */
  codex(world, run) {
    const home = sharedCodexHome(run);
    fs.rmSync(path.join(home, 'skills'), { recursive: true, force: true });
    for (const { name, text } of world.skills) put(path.join(home, 'skills', name, 'SKILL.md'), text);
    put(path.join(home, 'config.toml'), world.servers.map((s) => `[mcp_servers.${s.id}]\ncommand = ${tomlStr(s.command)}\nargs = [${s.args.map(tomlStr).join(', ')}]\nstartup_timeout_sec = ${MCP_START_SEC}\n`).join('\n'));
    return { env: { ...base(world), CODEX_HOME: home } };
  },
};

/** Runs a headless CLI and hands each stdout line to `onLine(line, at)` the moment it arrives (`at` is Date.now()). Resolves with the exit code and the stderr tail; stops it at `timeoutMs`. */
export function stream(cmd, args, { env, cwd, timeoutMs }, onLine) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let buf = '';
    let err = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) onLine(line, Date.now()); }
    });
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, stderr: String(e.message), timedOut }); });
    child.on('close', (code) => { clearTimeout(timer); if (buf.trim()) onLine(buf.trim(), Date.now()); resolve({ code, stderr: err, timedOut }); });
  });
}

/** The Windows npm installs of the two CLIs (a .cmd shim cannot take a multi-line prompt); `REINS_BENCH_CLAUDE_EXE` and `REINS_BENCH_CODEX_JS` override. */
const npm = path.join(process.env.APPDATA ?? '', 'npm', 'node_modules');
export const claudeExe = () => process.env.REINS_BENCH_CLAUDE_EXE || (fs.existsSync(path.join(npm, '@anthropic-ai/claude-code/bin/claude.exe')) ? path.join(npm, '@anthropic-ai/claude-code/bin/claude.exe') : 'claude');
export const codexJs = () => process.env.REINS_BENCH_CODEX_JS || path.join(npm, '@openai/codex/bin/codex.js');

/** What `--dry` prints for a harness: its command, the env it adds (secrets hidden), and the world, never a model call. */
export function describe(plan, world) {
  const env = Object.fromEntries(Object.entries(plan.env ?? {}).filter(([k, v]) => process.env[k] !== v).map(([k, v]) => [k, secret.test(k) ? '<set>' : v]));
  return { ...plan, env, world: { work: world.work, prompt: world.prompt, servers: world.servers.map((s) => s.id), skills: world.skills.length, playbooks: world.playbooks.length, repo: world.task.repo, settings: world.settings } };
}
