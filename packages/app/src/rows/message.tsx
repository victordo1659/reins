import type { Media } from '@reins/core';
import type { LogRow } from '@reins/server/store.js';
import type { Tag } from '@reins/server/tags.js';
import { CopyButton } from '../copy.js';
import { MediaList } from '../Media.js';
import type { Ctx } from '../rows.js';

export const type = 'message';
export const render = (row: LogRow, ctx?: Ctx) => {
  const d = row.data as { text?: string; tags?: Tag[]; fromCards?: boolean; media?: Media[] };
  const idle = ctx !== undefined && ctx.sess.status !== 'running' && ctx.sess.status !== 'waiting';
  const mine = !d.fromCards && idle;   // no ctx (a plain render): no buttons
  return (
    <div className="msg user">
      {d.fromCards && <span className="chip">from your cards</span>}
      {d.tags?.map((t, i) => <span className="chip tag" key={i}>#{t.tag}{t.arg ? ` ${t.arg}` : ''}</span>)}
      {d.text && <div className="txt">{d.text}</div>}
      <MediaList media={d.media} />
      {ctx !== undefined && (d.text || mine) && <div className="acts">
        {d.text && <CopyButton text={d.text} name="Copy message" />}
        {mine && ctx.act.edit && d.text && <button className="chip" title="Puts the text in the box. The edited text is sent as a new message; this one stays." onClick={() => ctx.act.edit!(d.text!)}>Edit</button>}
        {mine && ctx.act.resend && <button className="chip" title="Sends this message again" onClick={() => ctx.act.resend!(row.seq)}>Resend</button>}
      </div>}
    </div>
  );
};