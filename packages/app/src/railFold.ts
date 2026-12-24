/** Which folders of the chat list are open. Closed is the rule; `all` turns it around, and `not` holds the folders that differ from it. */
export interface Folds { all: boolean; not: string[] }

const KEY = 'reins-folders';

export function readFolds(): Folds {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Folds> | null;
    return { all: v?.all === true, not: Array.isArray(v?.not) ? v.not.filter((x) => typeof x === 'string') : [] };
  } catch { return { all: false, not: [] }; }
}
export const writeFolds = (f: Folds): void => { try { localStorage.setItem(KEY, JSON.stringify(f)); } catch { /* storage is off: kept until the window closes */ } };

export const isOpen = (f: Folds, cwd: string): boolean => f.all !== f.not.includes(cwd);
export const toggled = (f: Folds, cwd: string): Folds => ({ all: f.all, not: f.not.includes(cwd) ? f.not.filter((x) => x !== cwd) : [...f.not, cwd] });
