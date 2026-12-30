import { showText } from '@reins/core';

export interface WordSources {
  protocolWords(provider: string): Record<string, string> | undefined;
  loopText(tool: string): string | undefined;
  loopWords(tool: string): string | undefined;
}

const CUT = 120;
const DETAIL_FIELDS = ['command', 'file_path', 'path', 'url', 'query', 'pattern'];

const fields = (input: unknown): Record<string, unknown> => (input && typeof input === 'object' ? input as Record<string, unknown> : {});

/** One input string: redacted first (a key may span the cut), cut to 120, hidden characters shown. `more` counts the characters cut. */
function piece(s: string, redact?: (s: string) => string): { text: string; more: number } {
  const t = redact ? redact(s) : s;
  return { text: showText(t.slice(0, CUT)), more: Math.max(0, t.length - CUT) };
}

/** The first string among the usual fields, else the first string value. */
function detail(input: unknown, redact?: (s: string) => string): { text: string; more: number } {
  const f = fields(input);
  const key = DETAIL_FIELDS.find((k) => typeof f[k] === 'string') ?? Object.keys(f).find((k) => typeof f[k] === 'string');
  return key === undefined ? { text: '', more: 0 } : piece(f[key] as string, redact);
}

/** Cuts at the first ". " or line break, at most `max` characters. */
export function firstSentence(text: string, max = CUT): string {
  const end = text.search(/\. |\r|\n/);
  return (end < 0 ? text : text.slice(0, end)).slice(0, max);
}

/** A list of strings as it is, or else the items' string `name`s, each through `piece`, joined by a comma. */
const names = (items: unknown[], redact?: (s: string) => string): string =>
  (items.every((i) => typeof i === 'string') ? items : items.map((i) => fields(i).name)).filter((n): n is string => typeof n === 'string').map((n) => piece(n, redact).text).join(', ');

/** Fills `{field}` with the input's string field (cut to 120), empty when missing; an array field fills as its strings, or its items' `name`s, joined by a comma. A template with a stray brace is returned as is. */
export function fillWords(template: string, input: unknown, redact?: (s: string) => string): string {
  if (/[{}]/.test(template.replace(/\{\w+\}/g, ''))) return template;
  const f = fields(input);
  return template.replace(/\{(\w+)\}/g, (_m, k: string) => (typeof f[k] === 'string' ? piece(f[k] as string, redact).text : Array.isArray(f[k]) ? names(f[k] as unknown[], redact) : ''));
}

/** The plain words for a tool call, from the first source that knows the tool; `more` is what the detail lost to the cut. */
export function toolWords(src: WordSources, provider: string, tool: string, input: unknown, o: { redact?: (s: string) => string } = {}): { text: string; more: number } {
  // the loader's `reins_call { id: 'tool:x', input }` is a call of x: a person reads x's own words
  const { id, input: inner } = fields(input);
  if (tool === 'reins_call' && typeof id === 'string' && id.startsWith('tool:')) return toolWords(src, provider, id.slice(5), inner, o);
  const table = src.protocolWords(provider)?.[tool] ?? src.loopWords(tool);
  if (table !== undefined) {
    const f = fields(input);
    const more = [...table.matchAll(/\{(\w+)\}/g)].reduce((n, m) => n + (typeof f[m[1]!] === 'string' ? piece(f[m[1]!] as string, o.redact).more : 0), 0);
    return { text: fillWords(table, input, o.redact).trimEnd(), more };
  }
  const lead = src.loopText(tool);
  const d = detail(input, o.redact);
  const head = lead !== undefined ? firstSentence(lead) : `Use the tool ${tool}`;
  return { text: d.text ? `${head}: ${d.text}` : head, more: d.more };
}
