import type { Media } from '@reins/core';
import type { LogRow } from '@reins/server/store.js';
import type { CardState } from '../feed.js';
import { LinkCards, Linked } from '../Links.js';
import { MediaList } from '../Media.js';
import type { Ctx } from '../rows.js';

export const type = 'card_queued';
// what happened to a card; the feed works it out from the deliveries (feed.ts), this only words it
export const CARD_WORDS: Record<CardState['state'], string> =
  { queued: 'queued', 'mid-turn': 'delivered during the reply', 'next-turn': 'delivered with the next reply', interrupt: 'delivered now', unsent: 'not sent' };

export const render = (row: LogRow, ctx?: Ctx) => {
  const d = row.data as { card: string; kind: string; source?: string; media?: Media[] };
  const mine = d.kind !== 'stop' && d.source !== 'auto';   // words a person typed look like every message of theirs
  const c = ctx?.card?.get(row.seq);
  const words = c && CARD_WORDS[c.state] ? `${CARD_WORDS[c.state]}${c.landed ? ` · in ${c.landed}` : ''}` : '';
  return <div className={mine ? 'msg user' : 'row'}><span className="chip">{d.kind.charAt(0).toUpperCase() + d.kind.slice(1)}</span> <span className="txt">{mine ? <Linked text={d.card} /> : d.card}</span>{words && <span className="muted"> · {words}</span>}<MediaList media={d.media} />{mine && <LinkCards text={d.card} mine />}</div>;
};
