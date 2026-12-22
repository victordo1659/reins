// W53: what needs you. First version: the chats that wait, with their quick answers. The finished runs come with W53 T4.
import { useState, type ReactNode } from 'react';
import { stateOf } from './agents.js';
import { answerQuestion } from './api.js';
import { say } from './appEvents.js';
import { Card, Empty, ListRow, Page, PageHeader, PageSection } from './parts.js';
import { quickFor } from './questions.js';
import { folderName, openQuestions, title, type State } from './state.js';

export function InboxPage({ st, onOpen, parked }: {
  st: State; onOpen: (chatId: string) => void; onSchedule: () => void; parked: ReactNode;
}) {
  const [busy, setBusy] = useState<string>();
  const waiting = Object.values(st.sessions).filter((s) => !s.archived && stateOf(s) === 'need').sort((a, b) => b.lastTs - a.lastTs);
  const answer = (chat: string, q: string, a: string) => { setBusy(chat); answerQuestion(chat, q, a).catch((e: Error) => say(e.message)).finally(() => setBusy(undefined)); };
  return (
    <Page label="Inbox" wide>
      <PageHeader title="Inbox" line="What needs you." />
      {parked}
      {waiting.length === 0 ? <Empty words="Nothing needs you." /> : (
        <PageSection title="Needs you" count={waiting.length}>
          <Card list>
            {waiting.map((s) => {
              const q = openQuestions(s)[0]?.data as { id: string; kind: string; plain?: string; prompt?: string } | undefined;
              return (
                <ListRow key={s.id} id={s.id} label={title(s)} line={q?.plain ?? q?.prompt} end={folderName(s.cwd)} onOpen={() => onOpen(s.id)}
                  actions={q && quickFor(q.kind).map((a, i) => <button key={a.label} type="button" className={i === 0 ? 'primary' : undefined} disabled={busy === s.id} onClick={() => answer(s.id, q.id, a.build('')!)}>{a.label}</button>)} />
              );
            })}
          </Card>
        </PageSection>
      )}
    </Page>
  );
}
