import type { LogRow } from '@reins/server/store.js';
import type { Tag } from '@reins/server/tags.js';
import type { Ctx } from '../rows.js';

export const type = 'message';
export const render = (row: LogRow, ctx?: Ctx) => {
  const d = row.data as { text: string; tags?: Tag[]; fromCards?: boolean; by?: string };
  const prefer = ctx?.memoryOn === true && !d.fromCards && d.by !== 'reins' && !d.text.startsWith('/');
  return (
    <div className="msg user">
      {d.fromCards && <span className="chip">from your cards</span>}
      {d.tags?.map((t, i) => <span className="chip tag" key={i}>#{t.tag}{t.arg ? ` ${t.arg}` : ''}</span>)}
      <div className="txt">{d.text}</div>
      {prefer && <button type="button" className="hint small" title="Reins sends this to the AI in every new chat of this project" data-grow="prefer" data-seq={row.seq} onClick={() => ctx?.act.prefer?.(d.text.split('\n')[0]!.slice(0, 300), row.seq)}>Make this a preference</button>}
    </div>
  );
};
