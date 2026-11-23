import type { LogRow } from '@reins/server/store.js';
import { LogIn } from '../LogIn.js';

export const type = 'turn_failed';
export const render = (row: LogRow) => {
  const d = row.data as { error: string; login?: string };
  return <div className="row bad">{d.login ? d.error : `turn failed: ${d.error}`}{d.login && <> <LogIn id={d.login} /></>}</div>;
};
