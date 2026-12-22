import { useEffect, useState } from 'react';
import type { JobState } from '@reins/server/job-queue.js';
import { showText } from '../../core/src/display.js';
import { answerJob, jobState } from './api.js';
import { say } from './appEvents.js';

const EVERY_MS = 5000;

/** The open Start / Wait question of the job queue. */
export function JobAsk({ ask, onAnswer }: { ask: { id: string; words: string }; onAnswer: (a: 'start' | 'wait') => void }) {
  return (
    <div className="toast calm" role="alert">
      <span>{showText(ask.words)}</span>
      <button className="primary" onClick={() => onAnswer('start')}>Start</button>
      <button onClick={() => onAnswer('wait')}>Wait</button>
    </div>
  );
}

/** Polls the queue and shows its open question. A failed read shows nothing and tries again. */
export function JobPrompt({ onAsk }: { onAsk?: (open: boolean) => void }) {
  const [st, setSt] = useState<JobState | undefined>();
  const open = st?.ask !== undefined;
  useEffect(() => onAsk?.(open), [open]);
  useEffect(() => {
    const read = () => void jobState().then(setSt, () => setSt(undefined));
    read();
    const t = setInterval(read, EVERY_MS);
    return () => clearInterval(t);
  }, []);
  const ask = st?.ask;
  if (!ask) return null;
  return <JobAsk ask={ask} onAnswer={(a) => void answerJob(ask.id, a).then(() => jobState().then(setSt), (e: Error) => say(`Could not answer: ${e.message}`))} />;
}
