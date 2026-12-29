import type { Media } from '@reins/core';
import type { LogRow } from '@reins/server/store.js';
import type { Tag } from '@reins/server/tags.js';
import { CopyButton } from '../copy.js';
import { LinkCards, Linked } from '../Links.js';
import { MediaList } from '../Media.js';
import type { Ctx } from '../rows.js';

export const type = 'message';
export const render = (row: LogRow, ctx?: Ctx) => {
  const d = row.data as { text?: string; tags?: Tag[]; fromCards?: boolean; media?: Media[]; mark?: true };
  const idle = ctx !== undefined && ctx.sess.status !== 'running' && ctx.sess.status !== 'waiting';
  const mine = !d.fromCards && idle;   // no ctx (a plain render): no buttons
  return (
    <div className="msg user">
      {d.fromCards && <span className="chip">from your cards</span>}
      {d.tags?.map((t, i) => <span className="chip tag" key={i}>#{t.tag}{t.arg ? ` ${t.arg}` : ''}</span>)}
      {d.text && <div className="txt"><Linked text={d.text} /></div>}
      <MediaList media={d.media} />
      {d.text && <LinkCards text={d.text} mine />}
      {ctx !== undefined && (d.text || mine) && <div className="acts">
        {d.text && <CopyButton text={d.text} name="Copy message" />}
        {mine && ctx.act.edit && d.text && <button className="chip" title={d.mark ? 'Change this message. The messages after it fold away.' : 'Puts the text in the box. The edited text is sent as a new message; this one stays.'} onClick={() => ctx.act.edit!(row.seq)}>Edit</button>}
        {mine && ctx.act.resend && <button className="chip" title="Sends this message again" onClick={() => ctx.act.resend!(row.seq)}>Resend</button>}
        {!d.fromCards && ctx.act.branch && <button className="chip" title="Opens a new chat with everything before this message, and puts the message in its box. This chat stays as it is." onClick={() => ctx.act.branch!(row.seq)}>Branch</button>}
      </div>}
    </div>
  );
};