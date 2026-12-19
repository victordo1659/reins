import { hasHiddenChars, SNIFF } from '@reins/core';
import { FAR_PATH } from '../login.js';
import { RESERVED_BODY } from '../loop/wire-util.js';
import type { LoadedMod, Problem } from '../mods/types.js';
import { registerKind } from './registry.js';
import { record, isObj, isStr, cap, MAX_PROBLEMS, show, word, HEADER_TOKEN, plain, LOOKS_LIKE_KEY, ENV_NAME, oneLine } from './shared.js';

// A naming filter, not protection: it keeps a data mod from naming most variables that are not keys. It cannot tell one
// credential from another, so the consent summary (spec 7.8), which lists each variable and where it is sent, is the gate.
// The spec's own example, AWS_SECRET_ACCESS_KEY, ends in _KEY, so names holding these words are refused too.
const KEY_ENV = /^(?!.*(SECRET|ACCESS|PASSWORD))[A-Z][A-Z0-9_]*_(API_KEY|KEY|TOKEN)$/;

const OWN_LOGIN_PATH = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*\.json$/; // plain segments, no ..: a login made in Reins, kept in its folder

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

/**
 * A provider manifest that is a wire: it names no models, no address and no wire of its own (it has `main`, or is an old data-only protocol).
 * It is never offered as a model provider.
 */
export const isWire = (m: { models?: unknown; baseUrl?: unknown; protocol?: unknown; auth?: unknown }): boolean => m.models === undefined && m.baseUrl === undefined && m.protocol === undefined && m.auth === undefined;   // a mod with `auth` is a provider (a typo in `models` gets its problem, and its key stays hidden)

// One kind, two shapes: a wire (`main`; no `models`, `baseUrl` or `protocol`; see `isWire`) registers how to talk to an API; a provider has `models` and names its wire in
// `protocol`, or has its own `main` and is its own wire. Wires load first (rank 0), so a provider's `protocol` check finds them.
registerKind({
  id: 'provider', group: 'models',
  label: 'Providers', glyph: 'M9 3v4M15 3v4M7 7h10v4a5 5 0 0 1-10 0V7zM12 16v5',
  rank: (raw) => (isWire(raw) ? 0 : 1),
  requires: (raw) => (isStr(raw.protocol) ? [raw.protocol] : []),
  // A provider with its own wire and no `protocol` is registered naming itself, so every reader of `manifest.protocol` finds the wire.
  activate: (mod, host) => {
    const man = (mod.manifest ?? {}) as { protocol?: unknown; main?: unknown; models?: unknown };
    return record(isStr(man.protocol) || man.main === undefined || isWire(man) ? mod : { ...mod, manifest: { ...man, protocol: mod.id } as LoadedMod['manifest'] }, host);
  },
  validate(raw, { id, registry, source }) {
    const out: Problem[] = [];
    const bad = (msg: string) => {
      if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`);
    };
    const full = () => out.length >= MAX_PROBLEMS; // the loops below stop here, so a wide manifest costs nothing more

    // A user mod may replace a built-in of its own shape, but a provider may not take the id of a built-in wire (nor a wire that of a provider).
    const shipped = registry.get<LoadedMod>('provider', id);
    if (source === 'user' && shipped?.source === 'bundled' && isWire(shipped.manifest ?? {}) !== isWire(raw)) {
      return [`\`${id}\` is the id of a built-in ${isWire(shipped.manifest ?? {}) ? 'protocol' : 'provider'}; pick another id.`];
    }

    if (isWire(raw)) {
      const p = checkAccepts('accepts', raw.accepts);
      return p ? [`\`${id}\`: ${p}`] : [];
    }

    // The wires: `ids` (not `list`) so a shipped wire that Add would bring back counts; an id with no entry is such a one.
    const protocols = registry.ids('provider').filter((p) => { const l = registry.get<LoadedMod>('provider', p); return !l || isWire(l.manifest ?? {}); });
    if (!isStr(raw.protocol)) {
      if (raw.main === undefined) bad('`protocol` is missing.');
    } else if (!protocols.includes(raw.protocol)) {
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
