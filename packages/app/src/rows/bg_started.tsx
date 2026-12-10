import type { LogRow } from '@reins/server/store.js';

export const type = 'bg_started';
export const render = (row: LogRow) => {
  const d = (row.data ?? {}) as { bg?: string; name?: string; command?: string };
  return <div className="row faint">Started in the background: {d.command ?? d.name ?? 'a job'} ({d.bg})</div>;
};
