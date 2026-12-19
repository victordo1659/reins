import type { LogRow } from '@reins/server/store.js';
import { LogIn } from '../LogIn.js';
import type { Ctx } from '../rows.js';

export const type = 'turn_failed';
export const render = (row: LogRow, ctx?: Ctx) => {
  const d = row.data as { error: string; login?: string };
  const idle = ctx !== undefined && ctx.sess.status !== 'running' && ctx.sess.status !== 'waiting';
  return <div className="row bad">{d.login ? d.error : `The reply failed: ${d.error}`}{d.login && <> <LogIn id={d.login} /></>}{idle && ctx.act.retry && <> <button className="chip" onClick={() => ctx.act.retry!(row.seq)}>Retry</button></>}</div>;
};