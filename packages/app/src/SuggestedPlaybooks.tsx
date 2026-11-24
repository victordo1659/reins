import { useEffect, useState } from 'react';
import type { Draft } from '@reins/server/growth-types.js';
import { get } from './api.js';
import { decide, say } from './DraftPlaybook.js';

/** The rail's list of open drafts (open or applying; none: not drawn). Drafts are the user's own: "Save as playbook" on a chat or run. */
export function SuggestedView({ drafts, refused, onOpen, accept, no }: {
  drafts: Draft[]; refused?: string;
  onOpen(id: string): void; accept(id: string): void; no(id: string): void;
}) {
  const waiting = drafts.filter((d) => d.state === 'open' || d.state === 'applying');
  return (
    <>
      {waiting.length > 0 && (
        <section className="group">
          <header>Drafts</header>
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
      {refused !== undefined && <p role="alert" className="bad">{refused}</p>}
    </>
  );
}

export function SuggestedPlaybooks({ cwd, onOpen, tick }: { cwd: string; onOpen: (id: string) => void; tick: number }) {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [refused, setRefused] = useState<string>();
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    get<{ drafts: Draft[] }>(`/api/drafts?cwd=${encodeURIComponent(cwd)}`).then((r) => { if (live) setDrafts(r.drafts); }, () => { if (live) setDrafts([]); });
    return () => { live = false; };
  }, [cwd, tick, again]);
  const decided = (id: string, to: 'approved' | 'discarded') => { setRefused(undefined); decide(cwd, id, to).then(() => setAgain((n) => n + 1), (e: unknown) => setRefused(say(e))); };
  return <SuggestedView drafts={drafts} {...(refused !== undefined ? { refused } : {})} onOpen={onOpen} accept={(id) => decided(id, 'approved')} no={(id) => decided(id, 'discarded')} />;
}