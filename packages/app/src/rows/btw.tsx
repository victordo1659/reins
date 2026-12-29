import type { ReactNode } from 'react';
import type { LogRow } from '@reins/server/store.js';
import { CopyButton } from '../copy.js';
import { Linked } from '../Links.js';
import { Md } from '../Md.js';

/** `/btw`: the side question. */
export const type = 'btw';
export const render = (row: LogRow) => (
  <div className="msg user"><span className="chip">side question</span><div className="txt"><Linked text={(row.data as { text: string }).text} /></div></div>
);

/** Its answer (or why there is none), drawn by rows.tsx beside it. */
export const btwAnswer: { type: string; render: (row: LogRow) => ReactNode } = {
  type: 'btw_answer',
  render: (row) => {
    const d = row.data as { text?: string; error?: string };
    if (d.error !== undefined) return <div className="row muted">The side question was not answered: {d.error}</div>;
    return <div className="msg agent txt"><span className="chip">side answer</span><Md text={d.text ?? ''} />{d.text && <CopyButton text={d.text} name="Copy reply" />}</div>;
  },
};
