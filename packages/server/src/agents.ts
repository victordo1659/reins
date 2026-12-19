// Agent identity (W1): the key slug, and the look a style mod gives an agent. The style is plain data, checked once at load by `styleProblems`.
import { hasHiddenChars } from '@reins/core';
import type { Registry } from './mods/registry.js';
import type { LoadedMod } from './mods/types.js';

export interface AgentStyleData { name: string; palette: string[]; cursor: { shape: string; label: string } }
export interface AgentLook { name: string; colour: string; cursor: { shape: string; label: string } }

const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

/** The agent's slug: the model's label when the provider lists it, else the last `/` segment of the id; empty gives the id's, then `agent`. */
export function slugOf(modelId: string, label?: string): string {
  return (label === undefined ? '' : clean(label)) || clean(modelId.split('/').pop() ?? '') || 'agent';
}

const MAX_PALETTE = 32;
const MAX_TEXT = 80;
const MAX_SHAPE = 2048;
const COLOUR = /^#[0-9a-fA-F]{6}$/;
const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9 .,+-]+$/;

/** Placeholders other than `allowed` in a template. */
const strays = (t: string, allowed: string[]) => (t.match(/\{[^{}]*\}|[{}]/g) ?? []).filter((x) => !allowed.includes(x));

/** One line for each fault in a style; empty when it is good. */
export function styleProblems(style: unknown): string[] {
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!isObj(style)) return ['`style` must be an object with `name`, `palette` and `cursor`.'];
  const out: string[] = [];
  const text = (where: string, v: unknown, allowed: string[]) => {
    if (typeof v !== 'string' || v.trim() === '' || v.length > MAX_TEXT) return out.push(`\`${where}\` must be text of 1 to ${MAX_TEXT} characters.`);
    if (hasHiddenChars(v)) out.push(`\`${where}\` must not hold a control, line-break or direction-changing character (a zero-width one too).`);
    const bad = strays(v, allowed);
    if (bad.length) out.push(`\`${where}\` may use only ${allowed.join(' and ')}.`);
  };
  text('style.name', style.name, ['{slug}', '{n}']);
  const p = style.palette;
  if (!Array.isArray(p) || p.length < 1 || p.length > MAX_PALETTE) out.push(`\`style.palette\` must be a list of 1 to ${MAX_PALETTE} colours.`);
  else if (!p.every((c) => typeof c === 'string' && COLOUR.test(c))) out.push('`style.palette` entries must look like #rrggbb.');
  const c = style.cursor;
  if (!isObj(c)) out.push('`style.cursor` must be { "shape": ..., "label": ... }.');
  else {
    if (typeof c.shape !== 'string' || c.shape.length > MAX_SHAPE || !PATH_DATA.test(c.shape)) out.push('`style.cursor.shape` must be SVG path data (letters of path commands, numbers, spaces, commas).');
    text('style.cursor.label', c.label, ['{name}']);
  }
  return out;
}

/** The style in force: a `user` mod beats a `bundled` one; within a source the lowest id (`ids` is sorted). */
export function activeStyle(registry: Registry): AgentStyleData | undefined {
  const mods = registry.ids('skills').map((id) => registry.get<LoadedMod>('skills', id)!).filter((m) => (m.manifest as { style?: unknown } | undefined)?.style !== undefined);
  const mod = mods.find((m) => m.source === 'user') ?? mods[0];
  return (mod?.manifest as { style?: AgentStyleData } | undefined)?.style;
}

/** The name, colour and pointer of the agent numbered `n` (its `index` picks the colour). The data was checked at load. */
export function lookOf(style: AgentStyleData, slug: string, n: number, index: number): AgentLook {
  const name = style.name.replaceAll('{slug}', slug).replaceAll('{n}', String(n));
  return { name, colour: style.palette[(index - 1) % style.palette.length]!, cursor: { shape: style.cursor.shape, label: style.cursor.label.replaceAll('{name}', name) } };
}
