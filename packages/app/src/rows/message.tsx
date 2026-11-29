import type { Media } from '@reins/core';
import type { LogRow } from '@reins/server/store.js';
import type { Tag } from '@reins/server/tags.js';
import { MediaList } from '../Media.js';
import type { Ctx } from '../rows.js';

export const type = 'message';
export const render = (row: LogRow, _ctx?: Ctx) => {
  const d = row.data as { text?: string; tags?: Tag[]; fromCards?: boolean; media?: Media[] };
  return (
    <div className="msg user">
      {d.fromCards && <span className="chip">from your cards</span>}
      {d.tags?.map((t, i) => <span className="chip tag" key={i}>#{t.tag}{t.arg ? ` ${t.arg}` : ''}</span>)}
      {d.text && <div className="txt">{d.text}</div>}
      <MediaList media={d.media} />
    </div>
  );
};
