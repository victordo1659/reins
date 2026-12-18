import { CARDS, COND_PARAM_KEYS, COND_PARAM_LOOKS, CONDS, dataBlock, hasHiddenChars, menuProblem, ROW_CLASSES, SNIFF, turnNames, viewShapeProblem } from '@reins/core';
import { styleProblems } from '../agents.js';
import { AGENT_TOOL_SPECS } from '../agent-tools.js';
import { TOOLS } from '../loop/tools.js';
import { FAR_PATH } from '../login.js';
import { RESERVED_BODY } from '../loop/wire-util.js';
import { questionRefusal } from '../questions/index.js';
import { SKILL_NAME } from '../skills.js';
import { Registry } from './registry.js';
import type { LoadedMod, ModHost, ModKind, Problem, Provides } from './types.js';

// The kinds of mod. A new kind is one more `registerKind` call; the loader does not change.
const KINDS = new Registry();

/** Throws on a taken id. Returns a one-shot function that removes the kind again. */
export function registerKind(k: ModKind): () => void {
  return KINDS.register('kind', k.id, k);
}

export const kindOf = (id: string) => KINDS.get<ModKind>('kind', id);
export const kindIds = () => KINDS.ids('kind');
/** Whether this manifest runs a command (`ModKind.runs`: true, or the kind's answer for this manifest). The loader, the list and the import preview all ask here. */
export const runsOf = (kind: ModKind | undefined, raw: Record<string, unknown> | undefined): boolean => (typeof kind?.runs === 'function' ? !!raw && kind.runs(raw) : kind?.runs === true);

/** Kinds in `after` order: a kind comes after every kind it names. Unknown names are ignored. */
export function kindsInOrder(): ModKind[] {
  const out: ModKind[] = [];
  const seen = new Set<string>();
  const visit = (k: ModKind) => {
    if (seen.has(k.id)) return;
    seen.add(k.id); // set first, so a loop in `after` ends
    for (const a of k.after ?? []) {
      const dep = kindOf(a);
      if (dep) visit(dep);
    }
    out.push(k);
  };
  for (const id of kindIds()) visit(kindOf(id)!);
  return out;
}

// Plain data: the mod is recorded under its kind and id. What a kind does with it comes in later tasks.
const record = (mod: LoadedMod, host: ModHost) => host.registry.register(mod.kind, mod.id, mod);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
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
const word = (v: unknown) => (typeof v === 'string' ? cap(v) : show(v));

// A naming filter, not protection: it keeps a data mod from naming most variables that are not keys. It cannot tell one
// credential from another, so the consent summary (spec 7.8), which lists each variable and where it is sent, is the gate.
// The spec's own example, AWS_SECRET_ACCESS_KEY, ends in _KEY, so names holding these words are refused too.
const KEY_ENV = /^(?!.*(SECRET|ACCESS|PASSWORD))[A-Z][A-Z0-9_]*_(API_KEY|KEY|TOKEN)$/;
const HEADER_TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** Text with everything outside printable ASCII written as \uXXXX, so a problem line shows what a name really holds. */
const plain = (s: string) => cap(s, 40).replace(/[^ -~]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
export const LOOKS_LIKE_KEY = /(^|\s)(sk-[\w-]{8,}|[A-Za-z0-9_-]{32,})$/;
const OWN_LOGIN_PATH = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*\.json$/; // plain segments, no ..: a login made in Reins, kept in its folder
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
const CLIENT_ID = /^[A-Za-z0-9._-]{1,100}$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_INSTRUCTIONS = 5;
const KEY_WORD = /^[A-Za-z0-9_-]{1,40}$/;
// The redirect is https, or this machine's own loopback address with a port (a public client may only redirect to http://localhost:<port>/...).
const okRedirect = (v: unknown): boolean => {
  try {
    const u = typeof v === 'string' ? new URL(v) : undefined;
    return httpsUrl(v) || (u !== undefined && u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1') && u.port !== '' && !u.username && !u.password);
  } catch {
    return false;
  }
};
const okNames = (n: unknown): boolean => isObj(n) && typeof n.access === 'string' && KEY_WORD.test(n.access) && typeof n.refresh === 'string' && KEY_WORD.test(n.refresh)
  && (n.expires === undefined || (typeof n.expires === 'string' && KEY_WORD.test(n.expires)));
const okClaimHeaders = (c: unknown): boolean => isObj(c) && Object.keys(c).length >= 1 && Object.keys(c).length <= 4
  && Object.entries(c).every(([k, paths]) => HEADER_TOKEN.test(k) && Array.isArray(paths) && paths.length >= 1 && paths.length <= 4
    && paths.every((p) => Array.isArray(p) && p.length >= 1 && p.length <= 4 && p.every((s) => oneLine(s, 200))));
const okAuthorize = (a: unknown): boolean => isObj(a) && httpsUrl(a.url) && okRedirect(a.redirect) && oneLine(a.scope, 300)
  && (a.form === undefined || typeof a.form === 'boolean')
  && (a.query === undefined || (isObj(a.query) && Object.entries(a.query).every(([k, v]) => /^[A-Za-z0-9_-]{1,40}$/.test(k) && oneLine(v, 100))));
const okLogin = (l: unknown): boolean => isObj(l) && isObj(l.refresh) && oneLine(l.path, 300) && oneLine(l.at, 100)
  && (FAR_PATH.test(l.path) ? l.authorize === undefined : OWN_LOGIN_PATH.test(l.path))
  && (l.dirEnv === undefined || (typeof l.dirEnv === 'string' && ENV_NAME.test(l.dirEnv)))
  && httpsUrl(l.refresh.url) && typeof l.refresh.clientId === 'string' && CLIENT_ID.test(l.refresh.clientId)
  && (l.names === undefined || okNames(l.names))
  && (l.authorize === undefined || okAuthorize(l.authorize));
const httpsUrl = (v: unknown): boolean => {
  try {
    return typeof v === 'string' && new URL(v).protocol === 'https:';
  } catch {
    return false;
  }
};

function origin(v: string): string | undefined {
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : undefined;
  } catch {
    return undefined;
  }
}

/** `accepts` is an object of at most `user` and `result`, each a list of mimes from core's SNIFF table. Returns the problem, or undefined. */
function checkAccepts(where: string, v: unknown): string | undefined {
  if (v === undefined) return undefined;
  const mimes = new Set(SNIFF.map((r) => r.mime));
  if (!isObj(v)) return `\`${where}\` must be { "user": [...], "result": [...] }, lists of mimes.`;
  for (const [k, list] of Object.entries(v)) {
    if (k !== 'user' && k !== 'result') return `\`${where}\` has the key \`${cap(k)}\`; only \`user\` and \`result\` are read.`;
    if (!Array.isArray(list) || !list.every((m) => typeof m === 'string' && mimes.has(m))) return `\`${where}.${k}\` must be a list of mimes Reins knows: ${[...mimes].join(', ')}.`;
  }
  return undefined;
}

registerKind({
  id: 'protocol', group: 'models',
  label: 'Protocols', glyph: 'M4 8h12l-3-3M20 16H8l3 3',
  validate: (raw, { id }) => {
    const p = checkAccepts('accepts', raw.accepts);
    return p ? [`\`${id}\`: ${p}`] : [];
  },
  activate: record,
});

registerKind({
  id: 'provider', group: 'models',
  label: 'Providers', glyph: 'M9 3v4M15 3v4M7 7h10v4a5 5 0 0 1-10 0V7zM12 16v5',
  after: ['protocol'],
  requires: (raw) => (isStr(raw.protocol) ? [raw.protocol] : []),
  activate: record,
  validate(raw, { id, registry, source }) {
    const out: Problem[] = [];
    const bad = (msg: string) => {
      if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`);
    };
    const full = () => out.length >= MAX_PROBLEMS; // the loops below stop here, so a wide manifest costs nothing more

    const protocols = registry.ids('protocol');
    if (!isStr(raw.protocol)) bad('`protocol` is missing.');
    else if (!protocols.includes(raw.protocol)) {
      bad(`\`protocol\` is \`${word(raw.protocol)}\`, which is not installed. Installed: ${protocols.join(', ') || 'none'}.`);
    }

    const base = typeof raw.baseUrl === 'string' ? origin(raw.baseUrl) : undefined;
    if (base === undefined) bad(`\`baseUrl\` must be an http or https address (got ${show(raw.baseUrl ?? null)}).`);
    if (raw.default !== undefined && typeof raw.default !== 'boolean') bad('`default` must be true or false.');
    else if (raw.default === true && source !== 'bundled') bad('A mod cannot make itself the default provider. Choose the default in Settings.');
    if (raw.modelsUrl !== undefined) {
      const m = typeof raw.modelsUrl === 'string' ? origin(raw.modelsUrl) : undefined;
      if (m === undefined) bad(`\`modelsUrl\` must be an http or https address (got ${show(raw.modelsUrl)}).`);
      else if (base !== undefined && m !== base) bad(`\`modelsUrl\` must be on the same address as \`baseUrl\` (${cap(base)}), got ${cap(m)}.`);
    }

    if (raw.auth !== undefined) {
      const auth = raw.auth;
      if (!isObj(auth) || !isStr(auth.style) || !Array.isArray(auth.keyEnv)) bad('`auth` must be { "style": ..., "keyEnv": [...] }.');
      else {
        for (const name of auth.keyEnv) {
          if (full()) break;
          if (typeof name !== 'string' || !KEY_ENV.test(name)) {
            bad(`\`auth.keyEnv\` \`${word(name)}\` is not a key name Reins will read for a mod; names must end in _API_KEY, _KEY or _TOKEN.`);
          }
        }
        // A login file is read from outside Reins and its token sent to the refresh address: bundled mods only (as `default`).
        if (auth.login !== undefined) {
          const ls = Array.isArray(auth.login) ? auth.login : [auth.login];
          if (source !== 'bundled') bad('`auth.login` is for bundled mods only: it reads a file outside Reins.');
          else if (ls.length < 1 || ls.length > 4 || !ls.every(okLogin) || ls.filter((l) => isObj(l) && l.authorize !== undefined).length > 1) {
            bad('`auth.login` must be one entry or a list of up to 4: { "path": "~/..." or an absolute path (or plain folder names ending in .json for a login made in Reins), "at": ..., "refresh": { "url": an https address, "clientId": one plain word }, "dirEnv": an env name (optional), "names": { "access", "refresh", "expires" (optional) } (plain words, optional), "authorize": { "url", "redirect" (https, or http://localhost:<port>/...), "scope", "query", "form" } (only with a plain path, at most one entry) }.');
          }
        }
        if (auth.claimHeaders !== undefined) {
          if (source !== 'bundled') bad('`auth.claimHeaders` is for bundled mods only: it sends parts of the login token as headers.');
          else if (!okClaimHeaders(auth.claimHeaders)) bad('`auth.claimHeaders` must be 1 to 4 headers, each a header name with 1 to 4 claim paths of 1 to 4 words: { "X-Name": [["claim", "field"]] }.');
        }
      }
    }
    if (raw.systemFirst !== undefined && (!oneLine(raw.systemFirst, 500))) bad('`systemFirst` must be one line of 1 to 500 characters.');
    if (raw.instructions !== undefined) {
      const names = raw.instructions;
      if (!Array.isArray(names) || names.length < 1 || names.length > MAX_INSTRUCTIONS || !names.every((n) => oneLine(n, 100) && FILE_NAME.test(n))) {
        bad(`\`instructions\` must be a list of 1 to ${MAX_INSTRUCTIONS} plain file names (no folder).`);
      }
    }

    if (raw.headers !== undefined) {
      if (!isObj(raw.headers)) bad('`headers` must be an object of text values.');
      else {
        for (const [name, value] of Object.entries(raw.headers)) {
          if (full()) break;
          if (!HEADER_TOKEN.test(name)) bad(`\`headers\` has the name "${plain(name)}", which is not a valid header name (letters, digits and !#$%&'*+.^_\`|~- only).`);
          else if (typeof value !== 'string') bad(`\`headers.${cap(name)}\` must be text.`);
          else if (value.includes('\r') || value.includes('\n') || value.includes('\0')) bad(`\`headers.${cap(name)}\` must not hold a line break or a NUL character.`);
          else if (LOOKS_LIKE_KEY.test(value.trim())) bad(`\`headers.${cap(name)}\` holds what looks like a key. Keys go in Settings > Providers, never in a mod.`);
        }
      }
    }

    // A `body` is merged into every request. It may not name what Reins writes itself: a body that changed the model would bill a model other than
    // the one that was priced, and one that replaced the messages or the tools would change what is sent. (`mergeBodies` enforces it again.)
    const checkBody = (where: string, body: unknown) => {
      if (body === undefined) return;
      if (!isObj(body)) return bad(`\`${where}\` must be an object.`);
      const named = RESERVED_BODY.filter((k) => Object.hasOwn(body, k));
      if (named.length) bad(`\`${where}\` names ${named.map((k) => `\`${k}\``).join(', ')}, which Reins sets itself. A body cannot change the model, the messages, the tools or the stream settings.`);
    };
    checkBody('body', raw.body);

    // A price is USD per million tokens: a number that is not negative and not NaN or infinite, or the money guard would compare against NaN.
    const money = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
    const checkPrice = (where: string, price: unknown, needOutput: boolean) => {
      if (!isObj(price)) return bad(`\`${where}\` must be { "input": ..., "output": ... }, numbers of USD per million tokens.`);
      for (const k of ['input', 'output', 'cacheRead', 'cacheWrite']) {
        const v = price[k];
        if (v === undefined ? k === 'input' || (k === 'output' && needOutput) : !money(v)) {
          bad(v === undefined ? `\`${where}.${k}\` is missing; a price needs ${needOutput ? 'both input and output' : 'input'}.` : `\`${where}.${k}\` must be a number of 0 or more (got ${show(v)}).`);
        }
      }
    };
    if (raw.price !== undefined) checkPrice('price', raw.price, true);
    if (raw.cacheWritePerInput !== undefined && !money(raw.cacheWritePerInput)) bad(`\`cacheWritePerInput\` must be a number of 0 or more (got ${show(raw.cacheWritePerInput)}).`);
    const acc = checkAccepts('accepts', raw.accepts);
    if (acc) bad(acc);

    // Names the picker and the cards show must read as they are: no control, line-break, direction or zero-width character (the same check
    // every shown text gets: `hasHiddenChars`). The value is written in \u form so the line says what it really holds.
    const shown = (where: string, v: unknown) => {
      if (typeof v === 'string' && hasHiddenChars(v)) bad(`${where} must not hold a control, line-break or direction-changing character (a zero-width one too); it holds "${plain(v)}".`);
    };
    shown('label', raw.label);
    shown('defaultModel', raw.defaultModel);
    if (Array.isArray(raw.efforts)) {
      for (const e of raw.efforts) {
        if (full()) break;
        if (isObj(e)) {
          shown('efforts.id', e.id);
          shown('efforts.label', e.label);
          shown('efforts.hint', e.hint);
          checkBody(`efforts.${typeof e.id === 'string' ? cap(e.id) : '?'}.body`, e.body);
        }
      }
    }

    const ids = new Set<string>();
    if (!Array.isArray(raw.models)) bad('`models` must be a list.');
    else {
      for (const m of raw.models) {
        if (full()) break;
        if (!isObj(m) || !isStr(m.id)) bad('every entry of `models` needs an `id`.');
        else if (ids.has(m.id)) bad(`\`models\` lists \`${cap(m.id)}\` twice.`);
        else {
          ids.add(m.id);
          shown('models.id', m.id);
          shown('models.label', m.label);
          shown('models.hint', m.hint);
          checkBody(`models.${cap(m.id)}.body`, m.body);
          if (m.price !== undefined) checkPrice(`models.${cap(m.id)}.price`, m.price, false);
          const a = checkAccepts(`models.${cap(m.id)}.accepts`, m.accepts);
          if (a) bad(a);
        }
      }
      if (isStr(raw.defaultModel) && !ids.has(raw.defaultModel)) bad(`\`defaultModel\` \`${cap(raw.defaultModel)}\` is not in \`models\`.`);
    }
    if (!isStr(raw.defaultModel)) bad('`defaultModel` is missing.');
    if (raw.small !== undefined && !(isStr(raw.small) && ids.has(raw.small))) bad(`\`small\` must be the id of a model in \`models\` (got ${show(raw.small)}).`);
    for (const [field, noun] of [['nativeSearch', 'search'], ['nativeImage', 'image']] as const) {
      const n = raw[field];
      if (n === undefined) continue;
      const size = isObj(n) ? JSON.stringify(n).length : 0;
      if (!isObj(n) || !isObj(n.tool)) bad(`\`${field}\` must be { "tool": the provider's ${noun} tool object, "model" (optional), "usdPerCall" (optional) }.`);
      else if (size > 2048) bad(`\`${field}\` must be at most 2 KB.`);
      else {
        const named = Object.keys(n).find((k) => !['tool', 'model', 'usdPerCall'].includes(k));
        if (named !== undefined) bad(`\`${field}\` has the key \`${cap(named)}\`; only tool, model and usdPerCall are read.`);
        if (n.model !== undefined && !(isStr(n.model) && ids.has(n.model))) bad(`\`${field}.model\` must be the id of a model in \`models\` (got ${show(n.model)}).`);
        if (n.usdPerCall !== undefined && !money(n.usdPerCall)) bad(`\`${field}.usdPerCall\` must be a number of 0 or more (got ${show(n.usdPerCall)}).`);
      }
    }
    return out;
  },
});

// Block, condition and card mods put a thing in core. They are code mods, and `provides` is the list of what the api will let them register.
const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const MAX_NAMES = 50;
const MAX_VIEW = 32 * 1024;
const MAX_VIEW_LIST = 50;
export { ROW_CLASSES };

/**
 * Which mod put each condition and card name in core (`conditions:tests` -> `cond-tests`; the loader writes it when the mod registers and takes it out
 * with the entry). Core registers none itself since M3 Task 8: the default pack's mods do. A mod cannot provide a name core holds for ANOTHER mod
 * (or for a test that registered it by hand); its own name is not a clash, so a manifest read again (a restart, a settings check) still passes.
 */
export const HOLDERS = new Map<string, string>();
const CORE_HELD: Record<string, ReadonlyMap<string, unknown> | undefined> = { __proto__: null as never, conditions: CONDS, cards: CARDS };

/** A condition or card mod is code: it needs `main`. */
const codeProblems = (raw: Record<string, unknown>, id: string): Problem[] => (typeof raw.main === 'string' ? [] : [`\`${id}\`: a ${String(raw.kind)} mod needs code (\`main\`).`]);

/** The checks the kinds share: a finite `order`, and a `provides` of known keys holding lists of names (`need` must be non-empty). */
function providesProblems(raw: Record<string, unknown>, id: string, keys: string[], need: string, builtin = false, replaces = false): Problem[] {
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
function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) strings(x, strings(k, out));
  return out;
}

/** The view of a block: an object whose `kind` the mod provides, with `fields` and `line`, small, and no shown text with a hidden character. */
function viewProblems(raw: Record<string, unknown>, id: string, builtin = false): Problem[] {
  const bad = (msg: string): Problem[] => [`\`${id}\`: ${msg}`];
  const v = raw.view;
  if (!isObj(v)) return bad('`view` must be an object.');
  if (JSON.stringify(v).length > MAX_VIEW) return bad(`\`view\` is larger than ${MAX_VIEW / 1024} KB.`);
  const kinds = (raw.provides as { kinds?: string[] }).kinds ?? [];
  if (typeof v.kind !== 'string' || !kinds.includes(v.kind)) return bad('`view.kind` must be one of `provides.kinds`.');
  if (!Array.isArray(v.fields) || !Array.isArray(v.line)) return bad('`view` needs `fields` and `line`.');
  if (v.fields.length > MAX_VIEW_LIST || v.line.length > MAX_VIEW_LIST) return bad(`\`view.fields\` and \`view.line\` hold at most ${MAX_VIEW_LIST} entries.`);
  if (v.fresh !== undefined && !isObj(v.fresh)) return bad('`view.fresh` must be an object.');
  if (v.order !== undefined && (typeof v.order !== 'number' || !Number.isFinite(v.order))) return bad('`view.order` must be a number.');
  if (strings(v).some(hasHiddenChars)) return bad('a text in `view` holds a control, line-break or direction-changing character (a zero-width one too).');
  // The whole shape, the same check the app runs on what it is served (core's viewShape.ts).
  const p = raw.provides as Provides;
  const why = viewShapeProblem(v, { mod: { attrs: p.attrs ?? [], events: p.events ?? [], ...(builtin ? { pack: true as const } : {}) } });
  return why === undefined ? [] : bad(why);
}

/** The block's view, from the manifest, recorded under its kind. Nothing is run to get it. */
const recordView = (mod: LoadedMod, host: ModHost) => {
  const view = (mod.manifest as { view: { kind: string } }).view;
  return host.registry.register('block-view', view.kind, view);
};

const MAX_WORDS = 60;
const entryKeys = (e: Record<string, unknown>, allowed: string[]) => Object.keys(e).find((k) => !allowed.includes(k));

/**
 * `view` of a condition or card mod: one entry for each name it provides, plain data, so the editor can offer it. Optional (without it the
 * editor does not list the thing). `one` judges one entry and returns what is wrong with it. Same size cap and hidden-character check as a block view.
 */
function namedViewProblems(raw: Record<string, unknown>, id: string, key: 'conditions' | 'cards', one: (name: string, e: Record<string, unknown>) => string | undefined): Problem[] {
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

const words = (v: unknown, n: number) => isStr(v) && v.length <= n;

/** The editor data of a condition: `{ label, fresh, param? }`. `param.key` is one of the four fields the editor knows how to set. */
const condEntry = (name: string, e: Record<string, unknown>): string | undefined => {
  const extra = entryKeys(e, ['label', 'fresh', 'param', 'menu', 'gateOnly']);
  if (extra !== undefined) return `has \`${plain(extra)}\`, which is not part of a condition's view (label, fresh, param, menu, gateOnly).`;
  if (e.menu !== undefined) { const p = menuProblem(e.menu, 'has a `menu` that', true); if (p) return p; }
  if (e.gateOnly !== undefined && e.gateOnly !== true) return 'has a `gateOnly` that is not true.';
  if (!words(e.label, MAX_WORDS)) return `needs a \`label\` of at most ${MAX_WORDS} characters.`;
  const f = e.fresh;
  if (!isObj(f) || f.t !== name || !Object.values(f).every((x) => typeof x === 'string' || typeof x === 'boolean' || (typeof x === 'number' && Number.isFinite(x)))) {
    return `needs a \`fresh\` atom with \`t\` "${name}" and only text, number or true/false values.`;
  }
  if (e.param === undefined) return undefined;
  const p = e.param;
  if (!isObj(p) || entryKeys(p, ['key', 'look', 'optional']) !== undefined) return 'has a `param` that is not { key, look, optional }.';
  if (!(COND_PARAM_KEYS as readonly unknown[]).includes(p.key)) return `has \`param.key\` ${show(p.key)}. It must be one of ${COND_PARAM_KEYS.join(', ')}.`;
  if (!(COND_PARAM_LOOKS as readonly unknown[]).includes(p.look)) return `has \`param.look\` ${show(p.look)}. It must be one of ${COND_PARAM_LOOKS.join(', ')}.`;
  if (p.optional !== undefined && p.optional !== true) return 'has a `param.optional` that is not true.';
  return undefined;
};

/** The panel words of a card: `{ section, add }`. */
const cardEntry = (_name: string, e: Record<string, unknown>): string | undefined => {
  const extra = entryKeys(e, ['section', 'add']);
  if (extra !== undefined) return `has \`${plain(extra)}\`, which is not part of a card's view (section, add).`;
  return words(e.section, MAX_WORDS) && words(e.add, MAX_WORDS) ? undefined : `needs a \`section\` and an \`add\` text of at most ${MAX_WORDS} characters.`;
};

/**
 * The mod, then the entries of its manifest's `view` under `what`. The host's registry writes down every `register`, so a mod that is disposed, or whose
 * activation fails half way (a taken name), leaves none of them behind.
 */
const recordWith = (what: 'cond-view' | 'card-view') => (mod: LoadedMod, host: ModHost) => {
  const undoMod = record(mod, host);
  for (const [name, v] of Object.entries((mod.manifest as { view?: Record<string, unknown> } | undefined)?.view ?? {})) host.registry.register(what, name, v);
  return undoMod;
};

registerKind({
  id: 'condition', group: 'playbooks',
  label: 'Conditions', glyph: 'M12 3l8 9-8 9-8-9z',
  startOnly: true,
  validate: (raw, { id, registry }) => {
    // A mod whose id is already recorded replaces that mod (a Customize copy): the loader lets it cover only the names the original provides.
    const out = [...codeProblems(raw, id), ...providesProblems(raw, id, ['conditions'], 'conditions', false, registry.get('condition', id) !== undefined)];
    return out.length ? out : namedViewProblems(raw, id, 'conditions', condEntry);
  },
  activate: recordWith('cond-view'),
});

registerKind({
  id: 'card', group: 'playbooks',
  label: 'Cards', glyph: 'M5 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM3 10h18',
  startOnly: true,
  validate: (raw, { id, registry }) => {
    const out = [...codeProblems(raw, id), ...providesProblems(raw, id, ['cards'], 'cards', false, registry.get('card', id) !== undefined)];
    return out.length ? out : namedViewProblems(raw, id, 'cards', cardEntry);
  },
  activate: recordWith('card-view'),
});

registerKind({
  id: 'runner', group: 'reins',
  label: 'Test runners', glyph: 'M7 5v14l11-7z',
  validate: (raw, { id }) => codeProblems(raw, id),
  activate: record,
});

registerKind({ id: 'memory', group: 'reins', label: 'Memory programs', glyph: 'M12 4a5 5 0 0 0-5 5c0 2 1 3 1 5h8c0-2 1-3 1-5a5 5 0 0 0-5-5zM9 18h6M10 21h4', validate: (raw, { id }) => codeProblems(raw, id), activate: record, trustLines: () => ['It will see the text of every reply Reins sends.'] });

// W32: a tool mod adds agent tools. Each name is in `provides.tools`; the code registers it with `api.registerTool`. A name never covers a tool the loop or Reins already has.
registerKind({
  id: 'tool', group: 'tools',
  label: 'Agent tools', glyph: 'M14.5 6.5a4 4 0 0 0-5 5L4 17l3 3 5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-2.5-.5-.5-2.5z',
  activate: record,
  trustLines: (m) => [`It adds the agent tools: ${((isObj(m.provides) && Array.isArray(m.provides.tools) ? m.provides.tools : []) as unknown[]).map(String).join(', ')}.`],
  validate: (raw, { id }) => [...codeProblems(raw, id), ...toolProblems(raw, id)],
});

/** The `provides.tools` names and `triggers` of a tool, scheduler or channel mod. */
function toolProblems(raw: Record<string, unknown>, id: string): Problem[] {
  const out = providesProblems(raw, id, ['tools'], 'tools');
  if (out.length) return out;
  const names = (raw.provides as Provides).tools!;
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

// W32: the one scheduler in force (`activeScheduler`). Code. It may bring tools (`provides.tools`, as a tool mod does).
registerKind({
  id: 'scheduler', group: 'reins',
  label: 'Schedulers', glyph: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  activate: record,
  trustLines: () => ['It starts chats on its own and sees what they answer.'],
  validate: (raw, { id }) => [...codeProblems(raw, id), ...(raw.provides === undefined ? [] : toolProblems(raw, id))],
});

const BLOCK_KEYS = ['kinds', 'ops', 'attrs', 'events'];
const MAX_TURN = 4 * 1024; // bytes
const MAX_STATUS = 200;

/** A block is code (`main`) or a data block (`turn`, no code): one of the two, never both. */
function shapeProblems(raw: Record<string, unknown>, id: string): Problem[] {
  if (raw.main !== undefined && raw.turn !== undefined) return [`\`${id}\`: a block has code (\`main\`) or a \`turn\`, not both.`];
  if (raw.main === undefined && raw.turn === undefined) return [`\`${id}\`: a block mod needs code (\`main\`). A block with no code needs a \`turn\` instead.`];
  return [];
}

/**
 * A data block has no code, so no `ops`; it adds one kind; its `turn` names only attributes it lists; and nothing in its manifest sets its policy:
 * that is the step's (`policyOf`). A line break is allowed in the prompt, since a template is several lines; no other hidden character is.
 */
function dataProblems(raw: Record<string, unknown>, id: string): Problem[] {
  const bad = (msg: string): Problem[] => [`\`${id}\`: ${msg}`];
  const out = providesProblems(raw, id, BLOCK_KEYS, 'kinds');
  if (out.length) return out;
  const p = raw.provides as Provides;
  if (p.kinds!.length !== 1) return bad('a data block adds one kind: `provides.kinds` lists exactly one.');
  if (p.ops?.length) return bad('a data block has no code, so it adds no ops: `provides.ops` must be empty.');
  const set = ['policy', 'mode', 'allowShell', 'tools'].filter((k) => raw[k] !== undefined);
  if (set.length) return bad(`a data block cannot set ${set.map((k) => `\`${k}\``).join(', ')}: its policy is the step's (\`mode: read-only\` in the playbook), never the manifest.`);
  const turn = raw.turn;
  if (typeof turn !== 'string') return bad('`turn` must be text.');
  if (Buffer.byteLength(turn) > MAX_TURN) return bad('`turn` is larger than 4 KB.');
  if (hasHiddenChars(turn.replaceAll('\n', ''))) return bad('`turn` holds a control, direction-changing or zero-width character; only a line break is allowed.');
  const attrs = p.attrs ?? [];
  const named = turnNames(turn).find((n) => !attrs.includes(n));
  if (named !== undefined) return bad(`\`turn\` names {${plain(named)}}, which is not in \`provides.attrs\`.`);
  const status = raw.statusLine;
  if (status !== undefined && (typeof status !== 'string' || status.length > MAX_STATUS || hasHiddenChars(status))) {
    return bad(`\`statusLine\` must be one line of at most ${MAX_STATUS} characters, with no hidden character.`);
  }
  return [];
}

/**
 * Two optional facts a block says about itself for the people who import or share it: `tracks` (its ops may start tracks: several sessions at once, spending
 * USD; the import summary says so) and `reads` (a block that reads files from a folder of this computer, `{ noun, folder, name }`: the share file does not
 * carry them, and says so by `noun`, naming the file by the step's `name` fields).
 */
function shareProblems(raw: Record<string, unknown>, id: string): Problem[] {
  const bad = (msg: string): Problem[] => [`\`${id}\`: ${msg}`];
  if (raw.tracks !== undefined && typeof raw.tracks !== 'boolean') return bad('`tracks` must be true or false.');
  // W34: the role a step of this block uses when it names none (a role id; the models are the user's, in Settings > Roles).
  if (raw.defaultRole !== undefined && !(typeof raw.defaultRole === 'string' && /^[a-z0-9-]{1,30}$/.test(raw.defaultRole))) return bad('`defaultRole` must be a role id: 1 to 30 characters, a to z, 0 to 9 and dash.');
  const r = raw.reads;
  if (r === undefined) return [];
  const name = (v: unknown) => typeof v === 'string' && NAME.test(v);
  if (!isObj(r) || entryKeys(r, ['noun', 'folder', 'name']) !== undefined || !name(r.noun) || !name(r.folder) || !Array.isArray(r.name) || r.name.length < 1 || r.name.length > 4 || !r.name.every(name)) {
    return bad('`reads` must be { "noun": a name, "folder": a name, "name": a list of 1 to 4 field names }.');
  }
  return [];
}

registerKind({
  id: 'block', group: 'playbooks',
  label: 'Blocks', glyph: 'M5.5 4h4a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 4 9.5v-4A1.5 1.5 0 0 1 5.5 4zM14.5 13h4a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5h-4a1.5 1.5 0 0 1-1.5-1.5v-4a1.5 1.5 0 0 1 1.5-1.5zM11 7.5h3.5a2 2 0 0 1 2 2V13',
  after: ['condition', 'card'],
  startOnly: true,
  validate(raw, { id, builtin }) {
    const shape = shapeProblems(raw, id);
    if (shape.length) return shape;
    const out = [...(raw.turn === undefined ? providesProblems(raw, id, BLOCK_KEYS, 'kinds', builtin) : dataProblems(raw, id)), ...shareProblems(raw, id)];
    return out.length ? out : viewProblems(raw, id, builtin);
  },
  // The view is known before the code runs and before trust, so the server can show it and the import summary can list it.
  preview: recordView,
  // A data block has no code: its node is built from the manifest here, and registered through the api a code mod's activate gets (so it is checked and guarded the same way).
  data(raw) {
    const p = raw.provides as Provides;
    const node = dataBlock({ kind: p.kinds![0]!, attrs: p.attrs ?? [], turn: raw.turn as string, statusLine: raw.statusLine as string | undefined });
    return (api) => { api.registerBlock(node); };
  },
  activate(mod, host) {
    const undoMod = record(mod, host);
    let undoView: () => void;
    try {
      undoView = recordView(mod, host);
    } catch (e) {
      undoMod();
      throw e;
    }
    return () => { undoView(); undoMod(); };
  },
});

// How agents are named and drawn. Data only (no code): the style sits in the manifest; the registry holds the mod, activeStyle picks one.
registerKind({
  id: 'agent-style', group: 'skills',
  label: 'Agent looks', glyph: 'M16 9a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM4.5 20a7.5 7.5 0 0 1 15 0',
  validate: (raw, { id }) => (raw.main !== undefined ? [`\`${id}\`: an agent-style mod is data only; it cannot have code (\`main\`).`] : styleProblems(raw.style).map((p) => `\`${id}\`: ${p}`)),
  activate: record,
});
// W5: data-only kinds. A `check` mod says how to find a project's test command; a `template` mod is a playbook text a new chat can start from.
const oneLine = (v: unknown, max: number): v is string => isStr(v) && v.length <= max && !hasHiddenChars(v);
/** W26 3.7: the words in a message that bring the item up. Same bounds as a skill's front matter `triggers`. Returns the problem, or undefined. */
const triggersProblem = (v: unknown): string | undefined =>
  v === undefined || (Array.isArray(v) && v.length >= 1 && v.length <= 20 && v.every((w) => oneLine(w, 40))) ? undefined : '`triggers` must be a list of 1 to 20 one-line words of at most 40 characters.';
const DOT_PATH = /^[A-Za-z0-9_$-]+(\.[A-Za-z0-9_$-]+)*$/;
const TEMPLATE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.reins\.md$/;
/** A path inside the project: not absolute, no drive, no `..` part. (`check.ts` confines it again when it reads.) */
const insidePath = (v: unknown): v is string => isStr(v) && v.length <= 200 && !hasHiddenChars(v) && !/^[\\/]|^[A-Za-z]:/.test(v) && !v.split(/[\\/]/).includes('..');

function dataOnly(raw: Record<string, unknown>, id: string, what: string): Problem[] {
  const out: Problem[] = [];
  if (raw.main !== undefined) out.push(`\`${id}\`: ${what} mod is data only; it cannot have code (\`main\`).`);
  if (typeof raw.order !== 'number' || !Number.isFinite(raw.order)) out.push(`\`${id}\`: \`order\` must be a number.`);
  return out;
}

registerKind({
  id: 'check', group: 'playbooks',
  label: 'Checks', glyph: 'M5 12.5l4.5 4.5L19 7.5',
  activate: record,
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a check');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    const rules = raw.detect;
    if (!Array.isArray(rules) || rules.length < 1 || rules.length > 20) return [...out, `\`${id}\`: \`detect\` must be a list of 1 to 20 rules.`];
    rules.forEach((r, i) => {
      const at = `rule ${i + 1}:`;
      if (!isObj(r)) return bad(`${at} a rule must be an object.`);
      if (!insidePath(r.file)) bad(`${at} \`file\` must be a path inside the project, with no \`..\`.`);
      for (const k of ['command', 'why'] as const) if (!oneLine(r[k], 200)) bad(`${at} \`${k}\` must be one line of 1 to 200 characters.`);
      if (r.json !== undefined && !(typeof r.json === 'string' && r.json.length <= 200 && DOT_PATH.test(r.json))) bad(`${at} \`json\` must be a dot path such as scripts.test.`);
      for (const k of ['has', 'not'] as const) if (r[k] !== undefined && !(typeof r[k] === 'string' && r[k].length >= 1 && r[k].length <= 200)) bad(`${at} \`${k}\` must be 1 to 200 characters.`);
    });
    return out;
  },
});

registerKind({
  id: 'template', group: 'playbooks',
  label: 'Playbook templates', glyph: 'M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 8h8M8 12h8M8 16h5',
  activate: record,
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a template');
    const bad = (msg: string) => out.push(`\`${id}\`: ${msg}`);
    if (typeof raw.file !== 'string' || !TEMPLATE_FILE.test(raw.file)) bad('`file` must be the name of a .reins.md file inside the mod folder.');
    if (!oneLine(raw.label, 100)) bad('`label` must be one line of 1 to 100 characters.');
    if (!oneLine(raw.description, 300)) bad('`description` must be one line of 1 to 300 characters.');
    if (raw.needs !== undefined && raw.needs !== 'check') bad('`needs` can only be "check".');
    const tp = triggersProblem(raw.triggers);
    if (tp) bad(tp);
    return out;
  },
});

// W13: the words that tell an agent how to pick the work. Data only: the rules are the .md files of the mod folder (read, and cut to 8 KB, by `guidanceOf`).
registerKind({
  id: 'guidance', group: 'skills',
  label: 'How the agent picks the work', glyph: 'M5 4h11l3 3v13H5zM9 10h6M9 14h6',
  activate: record,
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a guidance');
    // `protocol` names the protocol the words are for; none means every protocol. `part` names a separate set of words (the work rules).
    if (raw.protocol !== undefined && !oneLine(raw.protocol, 100)) out.push(`\`${id}\`: \`protocol\` must be one line of 1 to 100 characters.`);
    if (raw.part !== undefined && !oneLine(raw.part, 40)) out.push(`\`${id}\`: \`part\` must be one line of 1 to 40 characters.`);
    return out;
  },
});

// W23: the / commands of the chat box, and the folders skills are read from. Data only. A command names the session action it calls, or a view
// to open; which actions and views exist is checked where the list is built (palette.ts), so this checks the shape only.
const ACTION_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
/** Every string below holds no `{...}` other than `{arg}`. */
const argOnly = (v: unknown): boolean =>
  typeof v === 'string' ? !/[{}]/.test(v.replaceAll('{arg}', '')) : Array.isArray(v) ? v.every(argOnly) : isObj(v) ? Object.values(v).every(argOnly) : true;
const SKILL_HOME_PATH = /^~\/[^\\]+$/;
const MOD_PATH = /^@mod\/[^\\/][^\\]*$/;

/** The `paths` list of a source kind: each one is in the project or under the home folder, with `dirEnv` for the latter. Adds to `out`. */
function sourcePaths(raw: Record<string, unknown>, id: string, out: Problem[], noun: string, inProject: string, underHome: string, modPaths = false): Problem[] {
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

registerKind({
  id: 'command', group: 'tools',
  label: 'Chat commands', glyph: 'M5 7l5 5-5 5M12 17h7',
  activate: record,
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a command');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    const list = raw.commands;
    if (!Array.isArray(list) || list.length < 1 || list.length > 100) return [...out, `\`${id}\`: \`commands\` must be a list of 1 to 100 commands.`];
    let playbooks = 0;
    list.forEach((c, i) => {
      if (!isObj(c)) return bad(`command ${i + 1}: must be an object.`);
      const at = `command ${i + 1} (${typeof c.name === 'string' ? plain(c.name) : show(c.name)}):`;
      if (typeof c.name !== 'string' || !SKILL_NAME.test(c.name)) bad(`${at} \`name\` must be lowercase letters, digits and hyphens.`);
      if (!oneLine(c.line, 120)) bad(`${at} \`line\` must be one line of 1 to 120 characters.`);
      for (const k of ['category', 'arg'] as const) if (c[k] !== undefined && !oneLine(c[k], 40)) bad(`${at} \`${k}\` must be one line of 1 to 40 characters.`);
      if (c.argRequired !== undefined && typeof c.argRequired !== 'boolean') bad(`${at} \`argRequired\` must be true or false.`);
      if (c.playbook !== undefined && typeof c.playbook !== 'boolean') bad(`${at} the playbook flag must be true or false.`);
      if ((c.call === undefined) === (c.open === undefined)) bad(`${at} give exactly one of \`call\` and \`open\`.`);
      if (c.call !== undefined) {
        const call = c.call;
        if (!isObj(call) || typeof call.action !== 'string' || !ACTION_NAME.test(call.action)) bad(`${at} \`call.action\` must be an action name.`);
        else if (call.body !== undefined && !isObj(call.body)) bad(`${at} \`call.body\` must be an object.`);
        else if (!argOnly(call.body)) bad(`${at} \`call.body\` strings may hold {arg} only.`);
      }
      if (c.open !== undefined && !oneLine(c.open, 40)) bad(`${at} \`open\` must be the name of a view.`);
      if (c.playbook === true) {
        playbooks++;
        if (c.arg === undefined) bad(`${at} a \`playbook\` command needs an \`arg\`.`);
      }
    });
    if (playbooks > 1) bad('only one command can carry the playbook flag.');
    return out;
  },
});

// Where skills are read from: `read` true means the agent reads them, false means they are only offered on Browse. A relative path is in the
// project; `~/...` is under the home folder, with `dirEnv` naming a variable that moves the folder (the login path form).
registerKind({
  id: 'skill-source', group: 'skills',
  label: 'Skill folders', glyph: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  activate: record,
  validate(raw, { id, source }) {
    const out = dataOnly(raw, id, 'a skill-folder');
    if (typeof raw.read !== 'boolean') out.push(`\`${id}\`: \`read\` must be true or false.`);
    return sourcePaths(raw, id, out, 'folder', '.agents/skills', '~/.claude/skills', source === 'bundled');
  },
});

// Where MCP servers are found: the files of other tools that list them, offered on Browse. Same path rules as skill folders.
registerKind({
  id: 'mcp-source', group: 'tools',
  label: 'MCP server files', glyph: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h6M9 17h6',
  activate: record,
  validate: (raw, { id }) => sourcePaths(raw, id, dataOnly(raw, id, 'an MCP source'), 'file', '.mcp.json', '~/.claude.json'),
});

// W24: a mod that runs a command. It has no `main`; `runs` puts its folder on the code trust path (hashed, trusted, published), and it is never imported.
const MAX_COMMAND = 2000;
const MAX_LISTED = 20;
const secondsProblem = (v: unknown) => v !== undefined && !(typeof v === 'number' && Number.isFinite(v) && v > 0);

/** The events a hook can name: Claude Code's, so its hook scripts read the same payload. */
export const HOOK_EVENTS = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'Stop', 'SessionStart'] as const;

registerKind({
  id: 'mcp-server', group: 'tools',
  label: 'MCP servers', glyph: 'M4 5h16v5H4zM4 14h16v5H4zM8 7.5h.01M8 16.5h.01',
  runs: true,
  activate: record,
  trustLines(m) {
    const names = (v: unknown) => (isObj(v) ? Object.keys(v) : []);
    const keys = Array.isArray(m.keys) ? m.keys.flatMap((k) => (isObj(k) && typeof k.env === 'string' ? [k.env] : [])) : [];
    return [
      typeof m.url === 'string' ? `Talks to: ${m.url}` : `Runs: ${String(m.command)}`,
      ...(names(m.headers).length ? [`Sends headers: ${names(m.headers).join(', ')}`] : []),
      ...(names(m.env).length ? [`Sets: ${names(m.env).join(', ')}`] : []),
      ...(keys.length ? [`Keys sent to it: ${keys.join(', ')}`] : []),
    ];
  },
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'an MCP server');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    if (raw.command !== undefined && raw.url !== undefined) bad('give one of `command` and `url`, not both.');
    else if (raw.url === undefined) {
      if (!oneLine(raw.command, MAX_COMMAND)) bad(`\`command\` must be one line of 1 to ${MAX_COMMAND} characters.`);
      if (raw.transport !== undefined || raw.headers !== undefined) bad('`transport` and `headers` go with `url`, not `command`.');
    } else {
      const u = oneLine(raw.url, MAX_COMMAND) ? URL.parse(raw.url) : null;
      if (!u || !(u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)))) bad('`url` must be an https address (http only for localhost, 127.0.0.1 or [::1]).');
      else if (u.username || u.password) bad('`url` must not hold a user name or password. Keys go in `keys` and `headers`.');
      else if (u.hash) bad('`url` must not have a # part.');
      if (raw.transport !== undefined && raw.transport !== 'http' && raw.transport !== 'sse') bad('`transport` must be "http" or "sse".');
      if (raw.headers !== undefined) {
        const listed = new Set(Array.isArray(raw.keys) ? raw.keys.flatMap((k) => (isObj(k) && typeof k.env === 'string' ? [k.env] : [])) : []);
        if (!isObj(raw.headers)) bad('`headers` must be an object of text values.');
        else if (Object.keys(raw.headers).length > MAX_LISTED) bad(`\`headers\` has more than ${MAX_LISTED} entries.`);
        else for (const [name, value] of Object.entries(raw.headers)) {
          if (!HEADER_TOKEN.test(name)) bad(`\`headers\` has the name "${plain(name)}", which is not a valid header name.`);
          else if (typeof value !== 'string' || /[\r\n\0]/.test(value) || hasHiddenChars(value)) bad(`\`headers.${cap(name)}\` must be one line of plain text.`);
          else if (LOOKS_LIKE_KEY.test(value.trim())) bad(`\`headers.${cap(name)}\` holds what looks like a key. Put it in \`keys\` and write \${NAME} here, so it is kept in the key store.`);
          else for (const hole of value.matchAll(/\$\{([^}]*)\}/g)) if (!listed.has(hole[1]!)) bad(`\`headers.${cap(name)}\` uses \${${plain(hole[1]!)}}, which is not in \`keys\`.`);
        }
      }
    }
    if (raw.env !== undefined) {
      if (!isObj(raw.env)) bad('`env` must be an object of plain values.');
      else for (const [k, v] of Object.entries(raw.env)) {
        if (!ENV_NAME.test(k)) bad(`\`env\` name ${plain(k)} must be a variable name.`);
        else if (typeof v !== 'string' || hasHiddenChars(v)) bad(`\`env\` value of ${k} must be plain text.`);
        else if (LOOKS_LIKE_KEY.test(v)) bad(`\`env\` value of ${k} looks like a key. Put it in \`keys\`, so it is kept in the key store.`);
      }
    }
    if (raw.keys !== undefined) {
      if (!Array.isArray(raw.keys)) bad('`keys` must be a list.');
      else {
        const seen = new Set<string>();
        raw.keys.forEach((k, i) => {
          const at = `key ${i + 1}:`;
          if (!isObj(k) || typeof k.env !== 'string' || !ENV_NAME.test(k.env)) bad(`${at} \`env\` must be a variable name.`);
          else if (seen.has(k.env)) bad(`${at} \`env\` ${k.env} is listed twice.`);
          else seen.add(k.env);
        });
      }
    }
    if (secondsProblem(raw.timeout)) bad('`timeout` must be a number of seconds above 0.');
    if (raw.tools !== undefined && !(Array.isArray(raw.tools) && raw.tools.every((t) => oneLine(t, 200)))) bad('`tools` must be a list of tool names.');
    const tp = triggersProblem(raw.triggers);
    if (tp) bad(tp);
    return out;
  },
});

registerKind({
  id: 'hook', group: 'tools',
  label: 'Hooks', glyph: 'M7 4v6a5 5 0 0 0 10 0V4M7 4H5M17 4h2M12 15v5',
  runs: true,
  activate: record,
  trustLines: (m) => (Array.isArray(m.hooks) ? m.hooks.flatMap((h) => (isObj(h) ? [`${String(h.event)}${typeof h.matcher === 'string' && h.matcher !== '' && h.matcher !== '*' ? ` (${h.matcher})` : ''}: ${String(h.command)}`] : [])) : []),
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a hook');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    const list = raw.hooks;
    if (!Array.isArray(list) || list.length < 1 || list.length > MAX_LISTED) return [...out, `\`${id}\`: \`hooks\` must be a list of 1 to ${MAX_LISTED} hooks.`];
    list.forEach((h, i) => {
      const at = `hook ${i + 1}:`;
      if (!isObj(h)) return bad(`${at} must be an object.`);
      if (!(HOOK_EVENTS as readonly unknown[]).includes(h.event)) bad(`${at} \`event\` must be one of ${HOOK_EVENTS.join(', ')}.`);
      if (h.matcher !== undefined) {
        try {
          if (typeof h.matcher !== 'string' || h.matcher.length > 200) throw new Error('not text');
          if (h.matcher !== '*') new RegExp(h.matcher); // `*` alone means every tool, as in Claude Code
        } catch {
          bad(`${at} \`matcher\` is not a valid regular expression.`);
        }
      }
      if (!oneLine(h.command, MAX_COMMAND)) bad(`${at} \`command\` must be one line of 1 to ${MAX_COMMAND} characters.`);
      if (secondsProblem(h.timeout)) bad(`${at} \`timeout\` must be a number of seconds above 0.`);
    });
    return out;
  },
});

// W32: where web_search looks. Data only: one backend per mod, tried in `order` (spec D7). `{query}` and `{count}` are the only holes in the
// address; `{key}` may be in a header or the body and is the key store's `<id>:<NAME>` value, else that env var.
const HOLE = /\{([A-Za-z][\w-]*)\}/g;
const SEARCH_FORMATS = ['json', 'ddg-html', 'rss', 'native', 'mcp'];
const MCP_INNER = ['exa-text', 'json'];
/** The problem with an address that may hold only the `allowed` holes, or undefined. */
function urlProblem(where: string, url: unknown, allowed: string[]): string | undefined {
  let u: URL | undefined;
  try { u = typeof url === 'string' && url.length <= 500 && !hasHiddenChars(url) ? new URL(url.replace(HOLE, 'x')) : undefined; } catch { /* bad address */ }
  if (!u || u.username || u.password) return `\`${where}\` must be an https address (or http to localhost), with no user name or password.`;
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'))) return `\`${where}\` must be an https address (or http to localhost).`;
  const hole = badHole(url as string, allowed);
  return hole ? `\`${where}\` holds {${hole}}; only ${allowed.map((a) => `{${a}}`).join(' and ')} can be in the address.` : undefined;
}
/** The problem with a tool's `args` object (at most 2000 characters as JSON, no hidden characters, only the `allowed` holes), or undefined. */
function argsProblem(where: string, args: unknown, allowed: string[]): string | undefined {
  if (!isObj(args)) return `\`${where}\` must be an object.`;
  const text = JSON.stringify(args);
  if (text.length > 2000 || hasHiddenChars(text.replaceAll('\\n', ''))) return `\`${where}\` must be at most 2000 characters.`;
  const hole = badHole(text, allowed);
  return hole ? `\`${where}\` holds {${hole}}; only ${allowed.map((a) => `{${a}}`).join(' and ')} are filled.` : undefined;
}
/** The first `{name}` in `s` that is not in `allowed`, or undefined. */
const badHole = (s: string, allowed: string[]): string | undefined => [...s.matchAll(HOLE)].map((m) => m[1]!).find((n) => !allowed.includes(n));

registerKind({
  id: 'search', group: 'tools',
  label: 'Web search', glyph: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L20 20',
  activate: record,
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a search');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    const keys: string[] = [];
    if (raw.keys !== undefined) {
      if (!Array.isArray(raw.keys)) bad('`keys` must be a list.');
      else raw.keys.forEach((k, i) => {
        if (!isObj(k) || typeof k.env !== 'string' || !ENV_NAME.test(k.env)) bad(`key ${i + 1}: \`env\` must be a variable name.`);
        else if (keys.includes(k.env)) bad(`key ${i + 1}: \`env\` ${k.env} is listed twice.`);
        else keys.push(k.env);
      });
    }
    const native = raw.format === 'native';
    const url = raw.url;
    if (native) {
      if (!isStr(raw.provider)) bad('`provider` must name the provider whose own search this row uses.');
      if (url !== undefined) bad('a "native" row has no `url`; it searches through its provider.');
    } else {
      const checked = urlProblem('url', url, ['query', 'count']);
      if (checked) bad(checked);
    }
    if (raw.method !== undefined && raw.method !== 'GET' && raw.method !== 'POST') bad('`method` must be "GET" or "POST".');
    if (raw.body !== undefined) {
      if (raw.method !== 'POST') bad('`body` goes with `method` "POST".');
      else if (typeof raw.body !== 'string' || raw.body.length > 2000 || hasHiddenChars(raw.body.replaceAll('\n', ''))) bad('`body` must be text of at most 2000 characters.');
      else if (badHole(raw.body, ['query', 'count', 'key'])) bad(`\`body\` holds {${badHole(raw.body, ['query', 'count', 'key'])}}; only {query}, {count} and {key} are filled.`);
      else if (LOOKS_LIKE_KEY.test(raw.body.trim())) bad('`body` holds what looks like a key. Keys go in the key field of the mod, never in the file.');
    }
    if (raw.headers !== undefined) {
      if (!isObj(raw.headers)) bad('`headers` must be an object of text values.');
      else for (const [name, v] of Object.entries(raw.headers)) {
        if (!HEADER_TOKEN.test(name)) bad(`\`headers\` has the name "${plain(name)}", which is not a valid header name.`);
        else if (typeof v !== 'string' || v.length > 500 || /[\r\n\0]/.test(v)) bad(`\`headers.${cap(name)}\` must be one line of text.`);
        else if (badHole(v, ['key'])) bad(`\`headers.${cap(name)}\` holds {${badHole(v, ['key'])}}; only {key} is filled.`);
        else if (LOOKS_LIKE_KEY.test(v.replaceAll('{key}', '').trim())) bad(`\`headers.${cap(name)}\` holds what looks like a key. Keys go in the key field of the mod, never in the file.`);
      }
    }
    const usesKey = [raw.body, ...(isObj(raw.headers) ? Object.values(raw.headers) : [])].some((s) => typeof s === 'string' && s.includes('{key}'));
    if (usesKey && keys.length === 0) bad('`{key}` is used but `keys` lists no variable.');
    if (!SEARCH_FORMATS.includes(raw.format as string)) bad(`\`format\` must be one of ${SEARCH_FORMATS.join(', ')}.`);
    const r = raw.results;
    const resultsOk = (v: unknown) => isObj(v) && entryKeys(v, ['list', 'title', 'url', 'text']) === undefined && ['list', 'title', 'url', 'text'].every((k) => typeof v[k] === 'string' && DOT_PATH.test(v[k] as string));
    const resultsWords = '`results` must be { "list", "title", "url", "text" }, each a dot path such as results.items.';
    const inner = raw.inner;
    if (raw.format === 'mcp') {
      if (!oneLine(raw.tool, 100)) bad('`tool` must be the name of the MCP tool, one line of 1 to 100 characters.');
      const a = argsProblem('args', raw.args, ['query', 'count']);
      if (a) bad(a);
      else if (!JSON.stringify(raw.args).includes('{query}')) bad('`args` must hold a {query} hole.');
      if (!MCP_INNER.includes(inner as string)) bad(`\`inner\` must be one of ${MCP_INNER.join(', ')}.`);
      else if (inner === 'json' ? !resultsOk(r) : r !== undefined) bad(inner === 'json' ? resultsWords : '`results` goes with `inner` "json" only.');
    } else {
      if (raw.tool !== undefined || raw.args !== undefined || inner !== undefined) bad('`tool`, `args` and `inner` are for the "mcp" format only.');
      if (raw.format === 'json') {
        if (!resultsOk(r)) bad(resultsWords);
      } else if (r !== undefined) bad('`results` is for the "json" format only.');
    }
    if (raw.extract !== undefined) {
      const x = raw.extract;
      if (!isObj(x)) bad('`extract` must be an object: { "tool" or "url", "args", "inner", "text" }.');
      else {
        const unknownKey = Object.keys(x).find((k) => !['tool', 'url', 'args', 'inner', 'text'].includes(k));
        if (unknownKey !== undefined) bad(`\`extract\` has the key \`${cap(unknownKey)}\`; only tool, url, args, inner and text are read.`);
        else if ((x.tool === undefined) === (x.url === undefined)) bad('`extract` needs exactly one of `tool` (an MCP tool) or `url`.');
        else {
          if (x.tool !== undefined && !oneLine(x.tool, 100)) bad('`extract.tool` must be the name of the MCP tool, one line of 1 to 100 characters.');
          const p = x.url !== undefined ? urlProblem('extract.url', x.url, ['url']) : undefined;
          if (p) bad(p);
          const a = x.args === undefined ? undefined : argsProblem('extract.args', x.args, ['url']);
          if (a) bad(a);
          if (x.inner !== undefined && !MCP_INNER.includes(x.inner as string)) bad(`\`extract.inner\` must be one of ${MCP_INNER.join(', ')}.`);
          if (x.text !== undefined && !(typeof x.text === 'string' && DOT_PATH.test(x.text))) bad('`extract.text` must be a dot path such as result.content.');
        }
      }
    }
    return out;
  },
});

// W35: where images, speech and transcripts come from. Data only: one row per mod, tried in `order` (spec D1). A row is native (the provider's own
// image tool), http (a request with holes, like `search`) or a command (a program with a list of args; it needs trust like code).
const MEDIA_DOES = ['image', 'speech', 'transcribe'];
const MEDIA_FORMATS = ['native', 'http', 'command'];
const MEDIA_HOLES: Record<string, string[]> = {
  image: ['prompt', 'size', 'model', 'images'],
  speech: ['text', 'textFile', 'voice', 'speed', 'percent', 'model', 'out'],
  transcribe: ['file', 'input', 'lang', 'model', 'out'],
};
const MEDIA_DEFAULT_KEY = /^(model|voice|voice\.[a-z]{2,3}|size\.(square|landscape|portrait))$/;
/** A path into an answer: dot steps, and a `*` step takes the first list item that has the rest. */
const ANSWER_PATH = /^([A-Za-z0-9_$-]+|\*)(\.([A-Za-z0-9_$-]+|\*))*$/;
const PROGRAM = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,99}$/;
const MEDIA_HTTP_ONLY = ['url', 'method', 'headers', 'body', 'form', 'answer', 'edit', 'keys'];
const MEDIA_COMMAND_ONLY = ['program', 'args', 'output', 'ext', 'srt'];

/** The problem with a list of args: 1 to 40 one-line strings of at most 2000 characters, only the `allowed` holes, and no other `{` or `}`. */
function listProblem(where: string, list: unknown, allowed: string[]): string | undefined {
  if (!Array.isArray(list) || list.length < 1 || list.length > 40) return `\`${where}\` must be a list of 1 to 40 text items.`;
  for (const item of list) {
    if (typeof item !== 'string' || item.length > 2000 || hasHiddenChars(item.replaceAll('\n', ''))) return `\`${where}\` items must be text of at most 2000 characters.`;
    const hole = badHole(item, allowed);
    if (hole) return `\`${where}\` holds {${plain(hole)}}; only ${allowed.map((a) => `{${a}}`).join(', ')} are filled.`;
    if (/[{}]/.test(item.replace(HOLE, ''))) return `\`${where}\` holds a { or } that is not a hole.`;
  }
  return undefined;
}

registerKind({
  id: 'media', group: 'tools',
  label: 'Images, speech and transcripts', glyph: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM4 16l5-5 4 4 3-3 4 4M15.5 8.5h.01',
  activate: record,
  runs: (m) => m.format === 'command',
  trustLines: (m) => [`Runs: ${[m.program, ...(Array.isArray(m.args) ? m.args : [])].map(String).join(' ')}`],
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a media row');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    const does = typeof raw.does === 'string' && MEDIA_DOES.includes(raw.does) ? raw.does : undefined;
    if (!does) bad(`\`does\` must be one of ${MEDIA_DOES.join(', ')}.`);
    if (!MEDIA_FORMATS.includes(raw.format as string)) bad(`\`format\` must be one of ${MEDIA_FORMATS.join(', ')}.`);
    if (!oneLine(raw.label, 100)) bad('`label` must be one line of 1 to 100 characters.');
    if (!oneLine(raw.description, 400)) bad('`description` must be one line of 1 to 400 characters: what leaves this computer, and to whom.');
    const holes = does ? MEDIA_HOLES[does]! : [];
    const format = raw.format;
    // Fields of one format only.
    for (const k of format === 'http' ? [] : MEDIA_HTTP_ONLY) if (raw[k] !== undefined) bad(`\`${k}\` is for the "http" format only.`);
    for (const k of format === 'command' ? [] : MEDIA_COMMAND_ONLY) if (raw[k] !== undefined) bad(`\`${k}\` is for the "command" format only.`);
    if (format !== 'native' && raw.provider !== undefined) bad('`provider` is for the "native" format only.');

    if (format === 'native') {
      if (does !== 'image') bad('a "native" row makes images only.');
      if (!isStr(raw.provider)) bad('`provider` must name the provider whose own image tool this row uses.');
    }

    if (format === 'http') {
      const keys: string[] = [];
      if (raw.keys !== undefined) {
        if (!Array.isArray(raw.keys)) bad('`keys` must be a list.');
        else raw.keys.forEach((k, i) => {
          if (!isObj(k) || typeof k.env !== 'string' || !ENV_NAME.test(k.env)) bad(`key ${i + 1}: \`env\` must be a variable name.`);
          else if (keys.includes(k.env)) bad(`key ${i + 1}: \`env\` ${k.env} is listed twice.`);
          else keys.push(k.env);
        });
      }
      const u = urlProblem('url', raw.url, holes);
      if (u) bad(u);
      if (raw.method !== undefined && raw.method !== 'GET' && raw.method !== 'POST') bad('`method` must be "GET" or "POST".');
      if ((raw.body === undefined) === (raw.form === undefined)) bad('give exactly one of `body` and `form`.');
      const bodyOf = (where: string, v: unknown) => {
        if (typeof v !== 'string' || v.length > 4000 || hasHiddenChars(v.replaceAll('\n', ''))) return bad(`\`${where}\` must be text of at most 4000 characters.`);
        const hole = badHole(v, [...holes, 'key']);
        if (hole) bad(`\`${where}\` holds {${plain(hole)}}; only ${[...holes, 'key'].map((a) => `{${a}}`).join(', ')} are filled.`);
        else if (LOOKS_LIKE_KEY.test(v.trim())) bad(`\`${where}\` holds what looks like a key. Keys go in the key field of the mod, never in the file.`);
      };
      if (raw.body !== undefined) bodyOf('body', raw.body);
      if (raw.form !== undefined) {
        if (!isObj(raw.form) || Object.keys(raw.form).length < 1 || Object.keys(raw.form).length > MAX_LISTED) bad(`\`form\` must be an object of 1 to ${MAX_LISTED} text fields.`);
        else for (const [name, v] of Object.entries(raw.form)) bodyOf(`form.${cap(name)}`, v);
      }
      if (raw.headers !== undefined) {
        if (!isObj(raw.headers)) bad('`headers` must be an object of text values.');
        else for (const [name, v] of Object.entries(raw.headers)) {
          if (!HEADER_TOKEN.test(name)) bad(`\`headers\` has the name "${plain(name)}", which is not a valid header name.`);
          else if (typeof v !== 'string' || v.length > 500 || /[\r\n\0]/.test(v) || hasHiddenChars(v)) bad(`\`headers.${cap(name)}\` must be one line of text.`);
          else if (badHole(v, ['key'])) bad(`\`headers.${cap(name)}\` holds {${plain(badHole(v, ['key'])!)}}; only {key} is filled.`);
          else if (LOOKS_LIKE_KEY.test(v.replaceAll('{key}', '').trim())) bad(`\`headers.${cap(name)}\` holds what looks like a key. Keys go in the key field of the mod, never in the file.`);
        }
      }
      const usesKey = [raw.body, ...(isObj(raw.form) ? Object.values(raw.form) : []), ...(isObj(raw.headers) ? Object.values(raw.headers) : [])].some((s) => typeof s === 'string' && s.includes('{key}'));
      if (usesKey && keys.length === 0) bad('`{key}` is used but `keys` lists no variable.');
      const a = raw.answer;
      if (!isObj(a)) bad('`answer` must be { "type": "bytes" } or { "type": "json", "path", "as" }.');
      else if (a.type === 'bytes') {
        if (Object.keys(a).length > 1) bad('a "bytes" answer has no other field.');
      } else if (a.type === 'json') {
        if (!(typeof a.path === 'string' && a.path.length <= 200 && ANSWER_PATH.test(a.path))) bad('`answer.path` must be a dot path such as data.0.b64_json; a `*` step takes the first list item that has the rest.');
        if (!['b64', 'dataUrl', 'text'].includes(a.as as string)) bad('`answer.as` must be one of b64, dataUrl, text.');
        const extra = Object.keys(a).find((k) => !['type', 'path', 'as'].includes(k));
        if (extra !== undefined) bad(`\`answer\` has the key \`${cap(extra)}\`; only type, path and as are read.`);
      } else bad('`answer.type` must be "bytes" or "json" (a link in an answer is never downloaded).');
      if (raw.edit !== undefined) {
        const e = raw.edit;
        if (does !== 'image') bad('`edit` is for image rows only.');
        else if (!isObj(e)) bad('`edit` must be { "body", "imageItem" }.');
        else {
          const extra = Object.keys(e).find((k) => !['body', 'imageItem'].includes(k));
          if (extra !== undefined) bad(`\`edit\` has the key \`${cap(extra)}\`; only body and imageItem are read.`);
          bodyOf('edit.body', e.body);
          if (typeof e.body === 'string' && !e.body.includes('{images}')) bad('`edit.body` must hold {images}.');
          const item = e.imageItem;
          const holeOf = typeof item === 'string' ? badHole(item, ['mime', 'b64', 'dataUrl']) : undefined;
          if (typeof item !== 'string' || item.length > 2000 || hasHiddenChars(item.replaceAll('\n', ''))) bad('`edit.imageItem` must be text of at most 2000 characters.');
          else if (holeOf) bad(`\`edit.imageItem\` holds {${plain(holeOf)}}; only {mime}, {b64} and {dataUrl} are filled.`);
        }
      }
    }

    if (format === 'command') {
      if (!(typeof raw.program === 'string' && PROGRAM.test(raw.program))) bad('`program` must be a program name such as edge-tts, with no folder in it.');
      const a = listProblem('args', raw.args, holes);
      if (a) bad(a);
      if (raw.output !== 'file' && raw.output !== 'stdout') bad('`output` must be "file" or "stdout".');
      else if (raw.output === 'file' && !(holes.includes('out') && Array.isArray(raw.args) && raw.args.some((x) => typeof x === 'string' && x.includes('{out}')))) bad('a "file" output needs {out} in `args` (speech and transcribe rows only).');
      if (raw.ext !== undefined && !(typeof raw.ext === 'string' && /^[a-z0-9]{1,5}$/.test(raw.ext))) bad('`ext` must be a file extension such as mp3.');
      if (raw.srt !== undefined) {
        const s = does === 'transcribe' ? listProblem('srt', raw.srt, holes) : '`srt` is for transcribe rows only.';
        if (s) bad(s);
      }
    }

    if (raw.defaults !== undefined) {
      const d = raw.defaults;
      if (!isObj(d) || Object.keys(d).length > 20) bad('`defaults` must be an object of at most 20 text values.');
      else for (const [k, v] of Object.entries(d)) {
        if (!MEDIA_DEFAULT_KEY.test(k)) bad(`\`defaults\` has the name "${plain(k)}"; use model, voice, voice.<lang> or size.square, size.landscape, size.portrait.`);
        else if (!oneLine(v, 400)) bad(`\`defaults.${k}\` must be one line of 1 to 400 characters.`);
      }
    }
    if (raw.price !== undefined) {
      const p = raw.price;
      const extra = isObj(p) ? Object.keys(p).find((k) => !['call', 'perKChars', 'perMinute'].includes(k)) : undefined;
      if (!isObj(p) || Object.keys(p).length < 1) bad('`price` must be { "call", "perKChars" or "perMinute" } in USD.');
      else if (extra !== undefined) bad(`\`price\` has the key \`${cap(extra)}\`; only call, perKChars and perMinute are read.`);
      else for (const [k, v] of Object.entries(p)) if (!(typeof v === 'number' && Number.isFinite(v) && v >= 0)) bad(`\`price.${k}\` must be a number of 0 or more (got ${show(v)}).`);
    }
    return out;
  },
});

// W32: where a finished scheduled run goes (spec D5). Data (`via` "app" or "file", with its fields) or code (`main`, which calls `api.registerDelivery`;
// its `via` is the mod's own id, so `deliver: ["<id>:<target>"]` reaches it).
const VIA = ['app', 'file'];
const FILE_HOLES = ['home', 'job', 'time'];

registerKind({
  id: 'delivery', group: 'tools',
  label: 'Deliveries', glyph: 'M4 6h16v12H4zM4 7l8 6 8-6',
  activate: record,
  trustLines: () => ['It receives the answer of each scheduled run, which may hold anything the run read.'],
  validate(raw, { id }) {
    const bad = (msg: string): Problem[] => [`\`${id}\`: ${msg}`];
    if (raw.main !== undefined) {
      return raw.via !== undefined ? bad('a delivery is data (`via`) or code (`main`), not both.') : [];
    }
    const out = dataOnly(raw, id, 'a data delivery');
    if (!VIA.includes(raw.via as string)) return [...out, ...bad(`\`via\` must be one of ${VIA.join(', ')}, or the mod needs code (\`main\`).`)];
    if (raw.via === 'app') return out;
    const p = raw.path;
    if (!oneLine(p, 300)) return [...out, ...bad('`path` must be one line of 1 to 300 characters, such as "{home}/cron/output/{job}/{time}.md".')];
    const hole = badHole(p, FILE_HOLES);
    if (hole !== undefined) return [...out, ...bad(`\`path\` holds {${hole}}; only {home}, {job} and {time} are filled.`)];
    if (p.split(/[\\/]/).includes('..')) return [...out, ...bad('`path` must not hold `..`.')];
    return out;
  },
});

// W33: the words the working line shows, by state. Data only (spec D8).
registerKind({
  id: 'vibe', group: 'skills',
  label: 'Working words', glyph: 'M4 12h3l2-6 4 12 2-6h5',
  activate: record,
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a vibe');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    const ph = raw.phrases;
    if (!isObj(ph) || Object.keys(ph).length === 0) bad('`phrases` must be an object of state names, each a list of words.');
    else for (const [state, list] of Object.entries(ph)) {
      if (!NAME.test(state)) bad(`\`phrases\` has the state "${plain(state)}", which is not a plain name.`);
      else if (!Array.isArray(list) || list.length < 1 || list.length > 30 || !list.every((w) => oneLine(w, 80))) bad(`\`phrases.${state}\` must be a list of 1 to 30 one-line phrases of at most 80 characters.`);
    }
    if (raw.everyMs !== undefined && !(typeof raw.everyMs === 'number' && Number.isFinite(raw.everyMs) && raw.everyMs >= 1000 && raw.everyMs <= 60000)) bad('`everyMs` must be a number from 1000 to 60000.');
    return out;
  },
});

// W34: the judge's words for /goal (spec D5). Data only; each text may hold only these holes.
const GOAL_TEXTS = ['judge', 'user', 'continue'];
const GOAL_HOLES = ['goal', 'reply', 'calls', 'facts', 'missing'];
registerKind({
  id: 'goal', group: 'playbooks',
  label: 'Goal words', glyph: 'M12 3v18M12 5l7 3-7 3M5 21h14',
  activate: record,
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a goal');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    for (const k of GOAL_TEXTS) {
      const t = raw[k];
      if (typeof t !== 'string' || t.trim() === '' || t.length > 4000) bad(`\`${k}\` must be text of 1 to 4,000 characters.`);
      else if (hasHiddenChars(t.replaceAll('\n', ''))) bad(`\`${k}\` holds a control, direction-changing or zero-width character; only a line break is allowed.`);
      else {
        const hole = badHole(t, GOAL_HOLES);
        if (hole !== undefined) bad(`\`${k}\` holds {${plain(hole)}}; only ${GOAL_HOLES.map((h) => `{${h}}`).join(', ')} are filled.`);
      }
    }
    return out;
  },
});

// W34: roles name kinds of work, never models (spec D8). The models are set by hand in Settings > Roles.
export const ROLE_USES = ['chat', 'jobs', 'helpers', 'parallel', 'planner', 'goal', 'ask', 'bgreview'];
const ROLE_MODEL_WORDS = 'A roles mod names roles, not models; set the models in Settings > Roles.';
registerKind({
  id: 'roles', group: 'reins',
  label: 'Roles', glyph: 'M12 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM5 20a7 7 0 0 1 14 0',
  activate: record,
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a roles');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    if (raw.model !== undefined) bad(ROLE_MODEL_WORDS);
    const list = raw.roles;
    if (!Array.isArray(list) || list.length < 1 || list.length > 30) {
      bad('`roles` must be a list of 1 to 30 roles.');
      return out;
    }
    const seen = new Set<string>();
    list.forEach((r, i) => {
      if (!isObj(r)) return bad(`\`roles[${i}]\` must be an object.`);
      if (r.model !== undefined) return bad(ROLE_MODEL_WORDS);
      const odd = entryKeys(r, ['id', 'label', 'for', 'default']);
      if (odd !== undefined) return bad(`\`roles[${i}]\` has \`${plain(odd)}\`, which a role does not take. It takes id, label, for and default.`);
      if (typeof r.id !== 'string' || !/^[a-z0-9-]{1,30}$/.test(r.id)) return bad(`\`roles[${i}].id\` must be 1 to 30 characters: a to z, 0 to 9 and dash.`);
      if (seen.has(r.id)) return bad(`\`roles\` lists \`${r.id}\` twice.`);
      seen.add(r.id);
      if (!oneLine(r.label, 80)) bad(`\`roles[${i}].label\` must be one line of at most 80 characters.`);
      if (!oneLine(r.for, 200)) bad(`\`roles[${i}].for\` must be one line of at most 200 characters.`);
      if (r.default !== undefined && !(Array.isArray(r.default) && r.default.length <= ROLE_USES.length && r.default.every((u) => typeof u === 'string' && ROLE_USES.includes(u)))) {
        bad(`\`roles[${i}].default\` must be a list of uses: ${ROLE_USES.join(', ')}.`);
      }
    });
    return out;
  },
});

// W36, widened by W39: a channel mod reads and drives the chats from another service and may offer agent tools.
registerKind({
  id: 'channel', group: 'tools',
  label: 'Chat channels', glyph: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5',
  activate: record,
  trustLines: () => ['It can read and drive every Reins chat: it takes messages and commands for them from another service and sends their rows back.'],
  validate(raw, { id }) {
    const out = [...codeProblems(raw, id)];
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    if (raw.provides !== undefined) out.push(...toolProblems(raw, id));
    if (raw.keys !== undefined) {
      if (!Array.isArray(raw.keys) || raw.keys.length < 1 || raw.keys.length > 4) bad('`keys` must be a list of 1 to 4 entries.');
      else {
        const seen: string[] = [];
        raw.keys.forEach((k, i) => {
          if (!isObj(k) || typeof k.env !== 'string' || !ENV_NAME.test(k.env)) bad(`key ${i + 1}: \`env\` must be a variable name.`);
          else if (seen.includes(k.env)) bad(`key ${i + 1}: \`env\` ${k.env} is listed twice.`);
          else seen.push(k.env);
        });
      }
    }
    return out;
  },
});
