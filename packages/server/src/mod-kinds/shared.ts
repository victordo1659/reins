import { CARDS, CONDS, hasHiddenChars } from '@reins/core';
import { AGENT_TOOL_SPECS } from '../agent-tools.js';
import { TOOLS } from '../loop/tools.js';
import { questionRefusal } from '../questions/index.js';
import type { LoadedMod, ModHost, Problem, Provides } from '../mods/types.js';

// Plain data: the mod is recorded under its kind and id. What a kind does with it comes in later tasks.
export const record = (mod: LoadedMod, host: ModHost) => host.registry.register(mod.kind, mod.id, mod);

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
/** A text cut to `n` characters. */
export const cap = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n)}...` : s);

/** A kind's validator reports at most this many problems; a wide manifest must not make a hundred thousand lines. */
export const MAX_PROBLEMS = 20;

/**
 * Any value as short, safe text for a problem line: nothing is coerced, so no toString runs, and it cannot throw
 * (a revoked proxy is just "an object"). It does not hide secrets: the loader cannot know which values are keys.
 * Task 7's redactor covers problem lines.
 */
export function show(v: unknown): string {
  try {
    if (typeof v === 'string') return cap(JSON.stringify(v));
    if (v === null || typeof v === 'number' || typeof v === 'boolean' || v === undefined) return String(v);
    return Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`;
  } catch {
    return 'an object';
  }
}
export const word = (v: unknown) => (typeof v === 'string' ? cap(v) : show(v));

export const HEADER_TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/** Text with everything outside printable ASCII written as \uXXXX, so a problem line shows what a name really holds. */
export const plain = (s: string) => cap(s, 40).replace(/[^ -~]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
export const LOOKS_LIKE_KEY = /(^|\s)(sk-[\w-]{8,}|[A-Za-z0-9_-]{32,})$/;

export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;

export const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;

export const MAX_NAMES = 50;

export const MAX_VIEW = 32 * 1024;

/**
 * Which mod put each condition and card name in core (`conditions:tests` -> `cond-tests`; the loader writes it when the mod registers and takes it out
 * with the entry). Core registers none itself since M3 Task 8: the default pack's mods do. A mod cannot provide a name core holds for ANOTHER mod
 * (or for a test that registered it by hand); its own name is not a clash, so a manifest read again (a restart, a settings check) still passes.
 */
export const HOLDERS = new Map<string, string>();
export const CORE_HELD: Record<string, ReadonlyMap<string, unknown> | undefined> = { __proto__: null as never, conditions: CONDS, cards: CARDS };

/** A condition or card mod is code: it needs `main`. */
export const codeProblems = (raw: Record<string, unknown>, id: string): Problem[] => (typeof raw.main === 'string' ? [] : [`\`${id}\`: a ${String(raw.kind)} mod needs code (\`main\`).`]);

/** The checks the kinds share: a finite `order`, and a `provides` of known keys holding lists of names (`need` must be non-empty). */
export function providesProblems(raw: Record<string, unknown>, id: string, keys: string[], need: string, builtin = false, replaces = false): Problem[] {
  const out: Problem[] = [];
  const bad = (msg: string) => out.push(`\`${id}\`: ${msg}`);
  if (typeof raw.order !== 'number' || !Number.isFinite(raw.order)) bad(`\`order\` must be a number (got ${show(raw.order)}).`);
  const p = raw.provides;
  if (!isObj(p)) {
    bad('`provides` must be an object listing what the mod adds.');
    return out;
  }
  for (const k of Object.keys(p)) if (!keys.includes(k)) bad(`\`provides.${cap(k)}\` is not something a ${String(raw.kind)} mod can add. It can add: ${keys.join(', ')}.`);
  for (const k of keys) {
    const v = p[k];
    if (v === undefined) continue;
    if (!Array.isArray(v) || v.length > MAX_NAMES || !v.every((x) => typeof x === 'string' && NAME.test(x))) bad(`\`provides.${k}\` must be a list of at most ${MAX_NAMES} names (letters, digits, dash and underscore, starting with a letter).`);
    else if (new Set(v).size !== v.length) bad(`\`provides.${k}\` lists a name twice.`);
    else for (const n of v as string[]) {
      const r = questionRefusal(k, n, builtin);
      if (r) bad(r);
      else if (n in Object.prototype || n === 'prototype') bad(`\`provides.${k}\` lists \`${n}\`, a name every JavaScript object already has. Choose another.`);
      else if (!replaces && CORE_HELD[k]?.has(n) && HOLDERS.get(`${k}:${n}`) !== id) bad(`\`provides.${k}\` lists \`${n}\`, which Reins already has. A mod cannot cover it.`);
    }
  }
  if (!out.length && !(p[need] as string[] | undefined)?.length) bad(`\`provides.${need}\` lists nothing.`);
  return out.slice(0, MAX_PROBLEMS);
}

/** Every string in a JSON value, keys included, to a depth the manifest check already bounded. */
export function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) strings(x, strings(k, out));
  return out;
}

export const MAX_WORDS = 60;
export const entryKeys = (e: Record<string, unknown>, allowed: string[]) => Object.keys(e).find((k) => !allowed.includes(k));

/**
 * `view` of a condition or card mod: one entry for each name it provides, plain data, so the editor can offer it. Optional (without it the
 * editor does not list the thing). `one` judges one entry and returns what is wrong with it. Same size cap and hidden-character check as a block view.
 */
export function namedViewProblems(raw: Record<string, unknown>, id: string, key: 'conditions' | 'cards', one: (name: string, e: Record<string, unknown>) => string | undefined): Problem[] {
  const v = raw.view;
  if (v === undefined) return [];
  const bad = (msg: string): Problem[] => [`\`${id}\`: ${msg}`];
  if (!isObj(v)) return bad(`\`view\` must be an object with one entry for each name in \`provides.${key}\`.`);
  if (JSON.stringify(v).length > MAX_VIEW) return bad(`\`view\` is larger than ${MAX_VIEW / 1024} KB.`);
  const names = (raw.provides as Provides)[key] ?? [];
  for (const [name, e] of Object.entries(v)) {
    if (!names.includes(name)) return bad(`\`view.${plain(name)}\` is not in \`provides.${key}\`.`);
    if (!isObj(e)) return bad(`\`view.${name}\` must be an object.`);
    const why = one(name, e);
    if (why) return bad(`\`view.${name}\` ${why}`);
  }
  if (strings(v).some(hasHiddenChars)) return bad('a text in `view` holds a control, line-break or direction-changing character (a zero-width one too).');
  return [];
}

export const words = (v: unknown, n: number) => isStr(v) && v.length <= n;

/**
 * The mod, then the entries of its manifest's `view` under `what`. The host's registry writes down every `register`, so a mod that is disposed, or whose
 * activation fails half way (a taken name), leaves none of them behind.
 */
export const recordWith = (what: 'cond-view' | 'card-view') => (mod: LoadedMod, host: ModHost) => {
  const undoMod = record(mod, host);
  for (const [name, v] of Object.entries((mod.manifest as { view?: Record<string, unknown> } | undefined)?.view ?? {})) host.registry.register(what, name, v);
  return undoMod;
};

/** Every first segment of /api that core serves (server.ts). A mod route never covers one; mod-routes.test.ts keeps the list exact. */
export const CORE_ROUTES = ['background', 'check', 'cron', 'drafts', 'editor-state', 'folders', 'holds', 'jobs', 'kinds', 'learned', 'media', 'memory', 'mods', 'palette', 'parallel', 'park', 'pick-folder', 'providers', 'restore', 'running', 'sessions', 'state', 'stream', 'templates', 'usage', 'workflows'];
/** The events a tool mod's code may hook (W47, F1). The other two (a Stop, a tool's result) stay with command hooks that a person installs. */
export const HOOK_EVENTS_OF_MODS = ['PreToolUse', 'SessionStart', 'UserPromptSubmit'];
/** What the URL of a mod route can hold (the server reads `/api/<name>` with this pattern). */
export const ROUTE_NAME = /^[a-z][a-z0-9-]{0,39}$/;

/** The `provides.tools` names and `triggers` of a tool, scheduler or channel mod. Only a tool mod passes `routes` in `keys`; it may list routes and no tools. */
export function toolProblems(raw: Record<string, unknown>, id: string, keys: Array<'tools' | 'routes' | 'hooks'> = ['tools']): Problem[] {
  const given = isObj(raw.provides) ? raw.provides : {};
  const listed = (k: string) => Array.isArray(given[k]) && given[k].length > 0;
  const need = listed('tools') ? 'tools' : keys.includes('routes') && listed('routes') ? 'routes' : keys.includes('hooks') && listed('hooks') ? 'hooks' : 'tools';
  const out = providesProblems(raw, id, keys, need);
  const routes = isObj(raw.provides) && Array.isArray(raw.provides.routes) ? (raw.provides.routes as unknown[]) : [];
  for (const n of routes) {
    if (typeof n === 'string' && CORE_ROUTES.includes(n)) out.push(`\`${id}\`: \`provides.routes\` lists \`${n}\`, a path Reins already has. Choose another.`);
    else if (typeof n === 'string' && !ROUTE_NAME.test(n)) out.push(`\`${id}\`: \`provides.routes\` lists \`${plain(n)}\`, which the address cannot hold. Use small letters, digits and dashes, starting with a letter.`);
  }
  // W47: a hook mod's code can stop a tool call or add words at the start of a chat, never anything else.
  for (const n of isObj(raw.provides) && Array.isArray(raw.provides.hooks) ? (raw.provides.hooks as unknown[]) : []) {
    if (typeof n === 'string' && !HOOK_EVENTS_OF_MODS.includes(n)) out.push(`\`${id}\`: \`provides.hooks\` lists \`${plain(n)}\`. A mod can hook only ${HOOK_EVENTS_OF_MODS.join(' and ')}.`);
  }
  if (out.length) return out.slice(0, MAX_PROBLEMS);
  const names = (raw.provides as Provides).tools ?? [];
  const taken = new Set([...TOOLS.map((t) => t.name), ...AGENT_TOOL_SPECS.map((t) => t.name)]);
  for (const n of names) {
    if (taken.has(n) || n.startsWith('mcp__')) out.push(`\`${id}\`: \`provides.tools\` lists \`${n}\`, a name ${n.startsWith('mcp__') ? 'only an MCP server may use' : 'Reins already has'}. Choose another.`);
  }
  const t = raw.triggers;
  if (t !== undefined) {
    if (!isObj(t)) out.push(`\`${id}\`: \`triggers\` must be { "<tool>": [words] }.`);
    else for (const [name, list] of Object.entries(t)) {
      const why = !names.includes(name) ? `\`triggers.${plain(name)}\` is not in \`provides.tools\`.` : triggersProblem(list);
      if (why) out.push(`\`${id}\`: ${why}`);
    }
  }
  return out.slice(0, MAX_PROBLEMS);
}

export const oneLine = (v: unknown, max: number): v is string => isStr(v) && v.length <= max && !hasHiddenChars(v);
/** W26 3.7: the words in a message that bring the item up. Same bounds as a skill's front matter `triggers`. Returns the problem, or undefined. */
export const triggersProblem = (v: unknown): string | undefined =>
  v === undefined || (Array.isArray(v) && v.length >= 1 && v.length <= 20 && v.every((w) => oneLine(w, 40))) ? undefined : '`triggers` must be a list of 1 to 20 one-line words of at most 40 characters.';
export const DOT_PATH = /^[A-Za-z0-9_$-]+(\.[A-Za-z0-9_$-]+)*$/;

/** A path inside the project: not absolute, no drive, no `..` part. (`check.ts` confines it again when it reads.) */
export const insidePath = (v: unknown): v is string => isStr(v) && v.length <= 200 && !hasHiddenChars(v) && !/^[\\/]|^[A-Za-z]:/.test(v) && !v.split(/[\\/]/).includes('..');

export function dataOnly(raw: Record<string, unknown>, id: string, what: string): Problem[] {
  const out: Problem[] = [];
  if (raw.main !== undefined) out.push(`\`${id}\`: ${what} mod is data only; it cannot have code (\`main\`).`);
  if (typeof raw.order !== 'number' || !Number.isFinite(raw.order)) out.push(`\`${id}\`: \`order\` must be a number.`);
  return out;
}

export const SKILL_HOME_PATH = /^~\/[^\\]+$/;
export const MOD_PATH = /^@mod\/[^\\/][^\\]*$/;

/** The `paths` list of a source kind: each one is in the project or under the home folder, with `dirEnv` for the latter. Adds to `out`. */
export function sourcePaths(raw: Record<string, unknown>, id: string, out: Problem[], noun: string, inProject: string, underHome: string, modPaths = false): Problem[] {
  const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
  const paths = raw.paths;
  if (!Array.isArray(paths) || paths.length < 1 || paths.length > 8) return [...out, `\`${id}\`: \`paths\` must be a list of 1 to 8 ${noun}s.`];
  paths.forEach((p, i) => {
    const at = `path ${i + 1}:`;
    if (!isObj(p)) return bad(`${at} must be an object.`);
    const far = typeof p.path === 'string' && p.path.startsWith('~/');
    // `@mod/<folder>` is a folder of the mod itself: only a bundled skill-source may say so (`modPaths`), with no `..` and no backslash.
    const own = typeof p.path === 'string' && p.path.startsWith('@mod/');
    const good = oneLine(p.path, 200) && (own ? modPaths && MOD_PATH.test(p.path) && !p.path.split('/').includes('..') : far ? SKILL_HOME_PATH.test(p.path) && !p.path.split('/').includes('..') : insidePath(p.path));
    if (!good) bad(`${at} \`path\` must be a ${noun} in the project (such as ${inProject}) or under the home folder (such as ${underHome}), with no \`..\`.`);
    if (p.dirEnv !== undefined && !(far && typeof p.dirEnv === 'string' && ENV_NAME.test(p.dirEnv))) bad(`${at} \`dirEnv\` must be an environment variable name, and goes with a ~/ path.`);
    if (p.key !== undefined && !(typeof p.key === 'string' && /^[A-Za-z_][\w-]{0,63}$/.test(p.key))) bad(`${at} \`key\` must be a name such as mcpServers.`);
  });
  return out;
}

export const MAX_COMMAND = 2000;
export const MAX_LISTED = 20;
export const secondsProblem = (v: unknown) => v !== undefined && !(typeof v === 'number' && Number.isFinite(v) && v > 0);

export const HOLE = /\{([A-Za-z][\w-]*)\}/g;

/** The problem with an address that may hold only the `allowed` holes, or undefined. */
export function urlProblem(where: string, url: unknown, allowed: string[]): string | undefined {
  let u: URL | undefined;
  try { u = typeof url === 'string' && url.length <= 500 && !hasHiddenChars(url) ? new URL(url.replace(HOLE, 'x')) : undefined; } catch { /* bad address */ }
  if (!u || u.username || u.password) return `\`${where}\` must be an https address (or http to localhost), with no user name or password.`;
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'))) return `\`${where}\` must be an https address (or http to localhost).`;
  const hole = badHole(url as string, allowed);
  return hole ? `\`${where}\` holds {${hole}}; only ${allowed.map((a) => `{${a}}`).join(' and ')} can be in the address.` : undefined;
}

/** The first `{name}` in `s` that is not in `allowed`, or undefined. */
export const badHole = (s: string, allowed: string[]): string | undefined => [...s.matchAll(HOLE)].map((m) => m[1]!).find((n) => !allowed.includes(n));
