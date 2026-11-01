import { createContext } from 'react';
import type { LogRow } from '@reins/server/store.js';
import type { Sess } from './state.js';
import { thinkingWords } from './runState.js';
import { STATE_WORDS, type StepInfo, type StepMap, type StepState } from './stepStatus.js';

// What the running block's log draws: the rows of the live run, the open questions, the step they are about, and the two things a card on the canvas calls.
export interface LiveCtx {
  stepOf: Map<number, string>; open: LogRow[]; current: string[]; asking?: string; sess: Sess;
  answer: (id: string, a: string) => Promise<void>; onChat: (step: string) => void;
}

// Status comes through a context, not props: a streamed row must not rebuild the blocks mid-drag.
export const StatusCtx = createContext<{ status: StepMap; show: boolean; ended?: { id: string; phase: keyof typeof ENDED }; thinking?: number; live?: LiveCtx }>({ status: {}, show: false });

const STATE: Record<StepState, { text: string; words: string }> = {
  active: { text: STATE_WORDS.active, words: STATE_WORDS.active },
  done: { text: '✓', words: STATE_WORDS.done },
  waiting: { text: STATE_WORDS.waiting, words: STATE_WORDS.waiting },
  stuck: { text: STATE_WORDS.stuck, words: STATE_WORDS.stuck },
  failed: { text: STATE_WORDS.failed, words: STATE_WORDS.failed },
};

// The ended run's mark on the block it stopped at, failed at or was left paused at (the glyphs are CSS).
export const ENDED: Record<'stopped' | 'failed' | 'paused', string> = { stopped: 'stopped here', failed: 'failed here', paused: 'left paused here' };

/** `badged`: the block wears the Running or Needs you badge, so its state word is for a reader only. */
export function StepChips({ i, thinking, badged }: { i: StepInfo; thinking?: number; badged?: boolean }) {
  const base = i.state && STATE[i.state];
  const think = thinking === undefined ? undefined : thinkingWords(thinking);
  const st = base && i.why ? { text: `${base.text} (${i.why})`, words: `${base.words} (${i.why})` } : base;
  const tries = i.attempts === undefined ? undefined : i.state === 'stuck' ? `${i.attempts} tries used` : `attempt ${i.attempts + 1}`;
  const cost = i.cost > 0 ? `$${i.cost.toFixed(4)}` : undefined;
  // The chip is short: the state, two decimals of cost. The model and the exact cost are in the words (the tooltip and the reader's label).
  const short = i.cost > 0 ? (i.cost < 0.005 ? '<$0.01' : `$${i.cost.toFixed(2)}`) : undefined;
  const on = i.model && `on ${i.model}`;
  const lead = badged && (i.state === 'active' || i.state === 'waiting') ? undefined : st && st.text;   // the done tick stays
  const text = [lead, [think, tries, short].filter(Boolean).join(' · ')].filter(Boolean).join(lead === '✓' ? ' ' : ' · ');
  const words = [st && st.words, on, think, tries, cost && `cost ${cost}`].filter(Boolean);
  return (
    <>
      {words.length > 0 && <span className={`sstate ${i.state ?? ''}${text === '' ? ' sx-sr' : ''}`} role="img" aria-label={words.join(', ')} title={words.join(', ')}>{text}</span>}
      {i.refusals > 0 && <span className="sstate bad" role="img" aria-label={`${i.refusals} blocked`}>{i.refusals} blocked</span>}
    </>
  );
}
