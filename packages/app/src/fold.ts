import type { Step } from '@reins/core';
import type { KindView } from './canvasKinds.js';

// Neither is the normal look. Compact folds loops and ifs; Expanded shows the whole prompt and the settings.
export type Density = 'compact' | 'full';

// `opened`: the containers the user opened in Compact. Only Compact folds.
export const isFolded = (id: string, density: Density | undefined, opened: ReadonlySet<string>): boolean => density === 'compact' && !opened.has(id);

export function foldCount(s: Step, group: KindView['group']): string {
  if (group === 'kids+else') return '2 branches';
  const n = s.kids?.length ?? 0;
  return `${n} step${n === 1 ? '' : 's'}`;
}

export const liveInside = (s: Step, live: (id: string) => boolean): boolean =>
  [...(s.kids ?? []), ...(s.else ?? [])].some((k) => live(k.id) || liveInside(k, live));

// The fields the line does not already show, with a value the file sets itself (a default is not a setting): `Model: m1`.
export function settingTags(s: Step, view: KindView): string[] {
  const shown = new Set(view.line.flatMap((t) => (typeof t === 'object' ? [t.field] : [])));
  return view.fields.flatMap((f) => {
    const v = s.attrs[f.key] ?? '';
    return shown.has(f.key) || f.input === 'textarea' || f.key === 'title' || v === '' ? [] : [`${f.label}: ${v}`];
  });
}
