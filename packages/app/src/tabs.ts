/** The open chats, in order. Pure; the list is kept in localStorage `reins-tabs`. */
export const TABS_KEY = 'reins-tabs';

/** Adds `id` after `after` (or at the end); an open one stays where it is. */
export const open = (list: string[], id: string, after?: string | null): string[] => {
  if (list.includes(id)) return list;
  const at = after ? list.indexOf(after) : -1;
  return at < 0 ? [...list, id] : [...list.slice(0, at + 1), id, ...list.slice(at + 1)];
};

/** The list without `id`, and the tab to show next: the right neighbour, else the left, else nothing. */
export const close = (list: string[], id: string): { list: string[]; show: string | null } => {
  const at = list.indexOf(id);
  if (at < 0) return { list, show: null };
  const rest = list.filter((x) => x !== id);
  return { list: rest, show: rest[at] ?? rest[at - 1] ?? null };
};

/** The tab `step` places from `id`, wrapping around. */
export const next = (list: string[], id: string | null, step: 1 | -1): string | null => {
  if (!list.length) return null;
  const at = id ? list.indexOf(id) : -1;
  return list[at < 0 ? (step > 0 ? 0 : list.length - 1) : (at + step + list.length) % list.length]!;
};

/** The tab for the key 1 to 9: by place, and 9 is the last. */
export const nth = (list: string[], n: number): string | null => (n === 9 ? list[list.length - 1] : list[n - 1]) ?? null;

export const prune = (list: string[], ids: string[]): string[] => list.filter((x) => ids.includes(x));

type Store = Pick<Storage, 'getItem' | 'setItem'>;
export const readTabs = (s: Store): string[] => {
  try {
    const v: unknown = JSON.parse(s.getItem(TABS_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
};
export const writeTabs = (s: Store, list: string[]): void => { try { s.setItem(TABS_KEY, JSON.stringify(list)); } catch { /* storage full or blocked: tabs just do not persist */ } };
