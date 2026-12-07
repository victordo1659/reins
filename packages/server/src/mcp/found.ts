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
  /** The command and its arguments as one line for the shell. */
  line: string;
  /** Plain `env` entries of the file; values are read here and written only by Add. */
  env: Record<string, string>;
  /** Why Add cannot take it, in words for the row. */
  refused?: string;
}

const MAX_FILE = 1024 * 1024;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const HTTP = 'Uses HTTP, which comes in a later wave.';
const SSE = 'Uses the old SSE transport, which is not supported.';
const NO_ID = 'Its name cannot be used as an id.';
const PLACEHOLDER = /\$\{[^}]*\}/;
const KEY_NAME = /KEY|TOKEN|SECRET|PASSWORD/i;
const SAFE = /^[\w@%+=:,./\\-]+$/;

/** One word of a command line, quoted the way the shell that runs it (`cmd` on Windows, `sh` elsewhere) reads it. */
const quote = (s: string) => (SAFE.test(s) ? s : process.platform === 'win32' ? `"${s.replaceAll('"', '\\"')}"` : `'${s.replaceAll("'", "'\\''")}'`);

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
    const web = type === 'sse' ? SSE : type === 'http' || type === 'streamable-http' || (command === undefined && typeof e.url === 'string') ? HTTP : undefined;
    if (command === undefined && web === undefined) return [];
    const id = name.toLowerCase().replaceAll('_', '-');
    const args = Array.isArray(e.args) ? e.args.filter((a): a is string => typeof a === 'string') : [];
    const env = isObj(e.env) ? Object.fromEntries(Object.entries(e.env).filter((p): p is [string, string] => typeof p[1] === 'string')) : {};
    const refused = web ?? (isModId(id) ? undefined : NO_ID);
    return [{ name, id, line: command === undefined ? '' : [command, ...args].map(quote).join(' '), env, ...(refused ? { refused } : {}) }];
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
  const raw = {
    reins: 1, id: f.id, kind: 'mcp-server', version: '1.0.0', label: f.name, order: 10, description, command: f.line,
    ...(Object.keys(env).length ? { env } : {}),
    ...(secrets.length ? { keys: secrets.map(([k]) => ({ env: k })) } : {}),
  };
  return { raw, secrets };
}
