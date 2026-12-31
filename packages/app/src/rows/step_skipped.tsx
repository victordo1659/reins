import type { LogRow } from '@reins/server/store.js';

export const type = 'step_skipped';
export const render = (row: LogRow) => <div className="row">You skipped “{String((row.data as { title?: unknown } | null)?.title ?? 'a step')}”. The run goes on.</div>;
