// MCP servers that another app lists (W24 2.6): read its file, and turn an entry into the manifest Add writes. No registry and no Reins home in here.
import fs from 'node:fs';
import { parse as parseYaml } from 'yaml';
import { isModId } from '../mods/loader.js';
import { LOOKS_LIKE_KEY } from '../mods/kinds.js';

export interface Found {
  /** The name the file gives it. */
  name: string;
  /** The mod id Add would use: the name in lower case, `_` turned into `-`. */
  id: string;
  /** The command and its arguments as one line for the shell; for an address entry, the address (what the row shows). */
  line: string;
  /** Plain `env` entries of the file; values are read here and written only by Add. */
  env: Record<string, string>;
  /** An HTTP entry: its address, its transport (none = Reins finds out), and its headers as the file has them. */
  url?: string;
  transport?: 'http' | 'sse';
  headers?: Record<string, string>;
  /** Why Add cannot take it, in words for the row. */
  refused?: string;
}

const MAX_FILE = 1024 * 1024;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const BAD_URL = 'Its address must be https (http only for localhost, 127.0.0.1 or [::1]), with no user name.';
const NO_ID = 'Its name cannot be used as an id.';
const PLACEHOLDER = /\$\{[^}]*\}/;
const KEY_NAME = /KEY|TOKEN|SECRET|PASSWORD/i;
/** Words that need no quotes. `sh` eats a bare backslash; `cmd` fills in a bare `%NAME%`. */
const SAFE = process.platform === 'win32' ? /^[\w@+=:,./\\-]+$/ : /^[\w@%+=:,./-]+$/;
/** The command itself: `cmd` ends a bare one at `/`, `=` or `,`. */
const SAFE_COMMAND = process.platform === 'win32' ? /^[\w@+:.\\-]+$/ : SAFE;

/** The same address rule as the `mcp-server` kind: https, or http for this machine only; no user info, no fragment. */
const okUrl = (s: string) => {
  const u = URL.parse(s);
  return !!u && (u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))) && !u.username && !u.password && !u.hash;
};

/**
 * One word of a command line, quoted the way the shell that runs it (`cmd` on Windows, `sh` elsewhere) reads it. On Windows two readers must agree:
 * `cmd` (twice for a `.cmd` file like `npx`) and the program's own split. So a quote is `""` (`\"` would end the quotes for `cmd`, and a `&` after it
 * would start a command), a `%` stands outside the quotes as `^%`, so no variable is filled in, and backslashes before either or at the end are doubled.
 */
const quote = (s: string, safe = SAFE) => (safe.test(s) ? s
  : process.platform === 'win32' ? `"${s.replace(/(\\+)(?=["%]|$)/g, '$1$1').replaceAll('"', '""').replaceAll('%', '"^%"')}"`
  : `'${s.replaceAll("'", "'\\''")}'`);

/**
 * The servers a file lists under `key` (top level only; `mcpServers` unless the source names another). A `.yaml` or `.yml` file is read as YAML,
 * any other as JSON. A missing, large or damaged file lists none; an entry with nothing to run, or with `enabled: false`, is left out.
 */
export function readFound(file: string, key = 'mcpServers'): Found[] {
  let servers: unknown;
  try {
    if (fs.statSync(file).size > MAX_FILE) return [];
    const text = fs.readFileSync(file, 'utf8');
    const doc: unknown = /\.ya?ml$/i.test(file) ? parseYaml(text) : JSON.parse(text);
    servers = isObj(doc) ? doc[key] : undefined;
  } catch {
    return [];
  }
  if (!isObj(servers)) return [];
  return Object.entries(servers).flatMap(([name, e]): Found[] => {
    if (!isObj(e) || e.enabled === false) return [];
    const type = typeof e.type === 'string' ? e.type.toLowerCase() : '';
    const command = typeof e.command === 'string' && e.command.trim() !== '' ? e.command : undefined;
    const url = command === undefined && typeof e.url === 'string' && e.url.trim() !== '' ? e.url.trim() : undefined;
    if (command === undefined && url === undefined) return [];
    const id = name.toLowerCase().replaceAll('_', '-');
    const args = Array.isArray(e.args) ? e.args.filter((a): a is string => typeof a === 'string') : [];
    const env = isObj(e.env) ? Object.fromEntries(Object.entries(e.env).filter((p): p is [string, string] => typeof p[1] === 'string')) : {};
    const refused = url !== undefined && !okUrl(url) ? BAD_URL : isModId(id) ? undefined : NO_ID;
    const headers = isObj(e.headers) ? Object.fromEntries(Object.entries(e.headers).filter((p): p is [string, string] => typeof p[1] === 'string')) : {};
    const transport = type === 'sse' ? 'sse' : type === 'http' || type === 'streamable-http' ? 'http' : undefined;
    return [{
      name, id, line: url ?? [quote(command!, SAFE_COMMAND), ...args.map((a) => quote(a))].join(' '), env, ...(refused ? { refused } : {}),
      ...(url !== undefined ? { url, ...(transport ? { transport } : {}), ...(Object.keys(headers).length ? { headers } : {}) } : {}),
    }];
  });
}

/** The words that stop Add, or none. A `${X}` in the command is the other app's own template: it is added with the form. */
export const addError = (f: Found): string | undefined => f.refused ?? (PLACEHOLDER.test(f.line) ? "This server's command uses ${X}; add it with the form." : undefined);

/**
 * The `mcp-server` manifest Add writes, and the values that go to the key store instead (`[VAR, value]`, in file order). A value whose name says key,
 * token, secret or password, or that looks like a key, is a secret; a `${X}` value is dropped (the child gets the user's own env anyway).
 */
export function manifestOf(f: Found, description: string): { raw: Record<string, unknown>; secrets: Array<[string, string]> } {
  const env: Record<string, string> = {};
  const secrets: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(f.env)) {
    if (PLACEHOLDER.test(v)) continue;
    if (KEY_NAME.test(k) || LOOKS_LIKE_KEY.test(v.trim())) secrets.push([k, v]);
    else env[k] = v;
  }
  // Headers: a secret value goes to the key store and the file gets `${VAR}` (`Bearer abc` keeps its `Bearer `); a `${X}` the file already has becomes a key with no value yet.
  const headers: Record<string, string> = {};
  const holes: string[] = [];
  const named = new Set(secrets.map(([k]) => k));
  for (const [h, v] of Object.entries(f.headers ?? {})) {
    const inner = [...v.matchAll(/\$\{(\w+)\}/g)].map((m) => m[1]!);
    if (inner.length) { holes.push(...inner); headers[h] = v; continue; }
    if (!(KEY_NAME.test(h) || /^authorization$|^cookie$/i.test(h) || LOOKS_LIKE_KEY.test(v.trim()))) { headers[h] = v; continue; }
    const [, prefix = '', value = v] = /^((?:Bearer|Basic|Token)\s+)?(.*)$/is.exec(v) ?? [];
    let name = /^authorization$/i.test(h) ? `${f.id}_TOKEN` : h;
    name = name.replace(/[^A-Za-z0-9]/g, '_').toUpperCase();
    if (/^\d/.test(name)) name = `_${name}`;
    while (named.has(name)) name += '_2';
    named.add(name);
    secrets.push([name, value]);
    headers[h] = `${prefix}\${${name}}`;
  }
  const keys = [...secrets.map(([k]) => k), ...new Set(holes.filter((k) => !named.has(k)))];
  const raw = {
    reins: 1, id: f.id, kind: 'mcp-server', version: '1.0.0', label: f.name, order: 10, description,
    ...(f.url !== undefined ? { url: f.url, ...(f.transport ? { transport: f.transport } : {}), ...(Object.keys(headers).length ? { headers } : {}) } : { command: f.line }),
    ...(Object.keys(env).length ? { env } : {}),
    ...(keys.length ? { keys: keys.map((k) => ({ env: k })) } : {}),
  };
  return { raw, secrets };
}
