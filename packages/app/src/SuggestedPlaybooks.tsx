import { useEffect, useState } from 'react';
import type { Draft } from '@reins/server/growth-types.js';
import { get, put } from './api.js';
import { decide, say } from './DraftPlaybook.js';

const SWITCH = 'Save suggested playbooks';

export const saveSwitch = (value: boolean) => put('/api/drafts/settings', { key: 'drafts.autoSave', value });

/** The rail's suggestion list (open or applying drafts; none: not drawn) and the switch, which is always drawn. */
export function SuggestedView({ drafts, autoSave, refused, onOpen, accept, no, setAuto }: {
  drafts: Draft[]; autoSave: boolean; refused?: string;
  onOpen(id: string): void; accept(id: string): void; no(id: string): void; setAuto(on: boolean): void;
}) {
  const waiting = drafts.filter((d) => d.state === 'open' || d.state === 'applying');
  return (
    <>
      {waiting.length > 0 && (
        <section className="group">
          <header>Suggested</header>
          <ul>
            {waiting.map((d) => (
              <li key={d.id} className="sugg-row">
                <button type="button" className="item" onClick={() => onOpen(d.id)}><span className="sx-wfname" title={d.title}>{d.title}</span></button>
                <span className="sugg-act"><button type="button" onClick={() => accept(d.id)}>Accept</button><button type="button" onClick={() => no(d.id)}>No</button></span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="sugg-switch">
        <span>{SWITCH}</span>
        <span className="seg" role="group" aria-label={SWITCH}>
          <button type="button" aria-pressed={!autoSave} onClick={() => setAuto(false)}>Ask</button>
          <button type="button" aria-pressed={autoSave} onClick={() => setAuto(true)}>Always</button>
        </span>
      </div>
      {refused !== undefined && <p role="alert" className="bad">{refused}</p>}
    </>
  );
}

export function SuggestedPlaybooks({ cwd, onOpen, tick }: { cwd: string; onOpen: (id: string) => void; tick: number }) {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [autoSave, setAutoSave] = useState(false);
  const [refused, setRefused] = useState<string>();
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    get<{ drafts: Draft[]; autoSave?: boolean }>(`/api/drafts?cwd=${encodeURIComponent(cwd)}`).then((r) => { if (live) { setDrafts(r.drafts); setAutoSave(r.autoSave === true); } }, () => { if (live) setDrafts([]); });
    return () => { live = false; };
  }, [cwd, tick, again]);
  const decided = (id: string, to: 'approved' | 'discarded') => { setRefused(undefined); decide(cwd, id, to).then(() => setAgain((n) => n + 1), (e: unknown) => setRefused(say(e))); };
  const setAuto = (on: boolean) => { setRefused(undefined); saveSwitch(on).then(() => setAutoSave(on), (e: unknown) => setRefused(say(e))); };
  return <SuggestedView drafts={drafts} autoSave={autoSave} {...(refused !== undefined ? { refused } : {})} onOpen={onOpen} accept={(id) => decided(id, 'approved')} no={(id) => decided(id, 'discarded')} setAuto={setAuto} />;
}
