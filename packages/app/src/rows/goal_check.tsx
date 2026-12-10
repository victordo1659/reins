import type { ReactNode } from 'react';
import type { LogRow } from '@reins/server/store.js';

export const type = 'goal_check';

type Check = { verdict?: string; missing?: string };
// the judge's one line, without its own full stop, so the row's stop is the only one
const said = (m: string | undefined) => (m ? ` The judge said: ${m.replace(/\.+$/, '')}.` : '');

export const goalCheckWords = (d: Check): string => {
  if (d.verdict === 'done') return 'Goal check: done.';
  if (d.verdict === 'blocked') return `Goal check: blocked.${said(d.missing)}`;
  return `Goal check: not done.${said(d.missing)} Going on.`;
};

export const render = (row: LogRow) => <div className="row muted italic">{goalCheckWords((row.data ?? {}) as Check)}</div>;

/** The `goal` row (set or cleared), drawn by rows.tsx beside the checks. */
export const goalSet: { type: string; render: (row: LogRow) => ReactNode } = {
  type: 'goal',
  render: (row) => { const t = (row.data as { text?: string } | null)?.text; return <div className="row muted italic">{t ? `Goal set: ${t}` : 'Goal cleared.'}</div>; },
};
