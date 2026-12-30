import type { LogRow } from '@reins/server/store.js';

const NAMES: Record<string, string> = { speak: 'Read aloud', transcribe: 'Voice input', btw: 'Side question', judge: 'AI judge' };

/** What the app's own click (Read aloud, voice input) cost; no turn carries it. */
export const type = 'media_spent';
export const render = (row: LogRow) => {
  const x = row.data as { what?: string; cost?: number; unknown?: boolean };
  const what = NAMES[x.what ?? ''] ?? x.what ?? 'Media';
  return <div className="row sx-media-spent">{what}, {typeof x.cost === 'number' ? `$${x.cost.toFixed(3)}` : 'cost not known'}</div>;
};
