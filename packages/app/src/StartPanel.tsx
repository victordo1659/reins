import { useEffect, useState, type ReactNode } from 'react';
import type { FoundCheck, FolderAnswer, MemoryFolder, ProjectCheck, TemplateInfo } from '@reins/server/safety-types.js';
import { get, put } from './api.js';
import './start-panel.css';

export interface CheckInfo { saved?: ProjectCheck; found?: FoundCheck }
type Pick = (t: { id: string; label: string }) => void;

const NEEDS_WORDS = 'Set a check first: this template runs the tests.';

/** The templates of the front door: order above 0 (Blank, order 0, is for New playbook). One that runs the tests waits for a saved check. */
export function templateButtons(list: TemplateInfo[], saved: boolean): Array<{ id: string; label: string; title: string; disabled: boolean }> {
  return list
    .filter((t) => t.order > 0)
    .sort((a, b) => a.order - b.order)
    .map((t) => {
      const waits = t.needs !== undefined && !saved;
      return { id: t.id, label: t.label, title: t.broken ?? (waits ? NEEDS_WORDS : t.description), disabled: t.broken !== undefined || waits };
    });
}

/** The check line in three parts: the words, the command (code style), the reason (muted). */
function checkParts(c: CheckInfo): { lead: string; command?: string; why?: string } {
  if (c.saved) return c.saved.command ? { lead: 'Check after each job:', command: c.saved.command } : { lead: 'No check after each job.' };
  if (c.found) return { lead: 'Check after each job:', command: c.found.command, why: `(${c.found.why})` };
  return { lead: 'No test command found.' };
}

export function checkLine(c: CheckInfo): string {
  const p = checkParts(c);
  return [p.lead, p.command, p.why].filter(Boolean).join(' ');
}

export const memoryLine = (f: MemoryFolder): string | undefined =>
  f.creates && !f.answer ? `Memory keeps notes in a new folder ${f.creates}. Git ignores it.` : undefined;

export function TemplateButtons({ templates, saved, pick }: { templates: TemplateInfo[]; saved: boolean; pick: Pick }): ReactNode {
  return (
    <div className="startp-row">
      {templateButtons(templates, saved).map((b) => (
        <button key={b.id} type="button" disabled={b.disabled} title={b.title} onClick={() => pick({ id: b.id, label: b.label })}>{b.label}</button>
      ))}
    </div>
  );
}

function CheckRow({ check, setCheck }: { check: CheckInfo; setCheck: (command?: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const parts = checkParts(check);
  const edit = () => { setText(check.saved?.command ?? check.found?.command ?? ''); setEditing(true); };
  const save = () => { const t = text.trim(); if (t) { setEditing(false); setCheck(t); } };
  return (
    <div className="startp-row">
      <span>{parts.lead}{parts.command && <> <code>{parts.command}</code></>}{parts.why && <> <span className="startp-why">{parts.why}</span></>}</span>
      {editing ? (
        <input aria-label="Test command" value={text} autoFocus onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
      ) : check.saved ? (
        <button type="button" onClick={edit}>Change</button>
      ) : check.found ? (
        <>
          <button type="button" onClick={() => setCheck(check.found?.command)}>Use it</button>
          <button type="button" onClick={edit}>Change</button>
          <button type="button" onClick={() => setCheck(undefined)}>No check</button>
        </>
      ) : (
        <button type="button" onClick={edit}>Set one</button>
      )}
    </div>
  );
}

/** Everything the panel shows, from data; `StartPanel` fetches and passes it. */
export function StartView({ templates, saved, check, folder, pick, setCheck, setFolder }: {
  templates: TemplateInfo[]; saved: boolean; check: CheckInfo; folder: MemoryFolder;
  pick: Pick; setCheck: (command?: string) => void; setFolder: (answer: FolderAnswer) => void;
}): ReactNode {
  const memory = memoryLine(folder);
  return (
    <div className="startp">
      <p>What should the AI do?  Write it below, or start from a template:</p>
      <TemplateButtons templates={templates} saved={saved} pick={pick} />
      <CheckRow check={check} setCheck={setCheck} />
      {memory && (
        <div className="startp-row">
          <span>{memory}</span>
          <button type="button" onClick={() => setFolder('yes')}>Keep notes here</button>
          <button type="button" onClick={() => setFolder('no')}>No memory for this project</button>
        </div>
      )}
    </div>
  );
}

const q = (cwd: string) => `?cwd=${encodeURIComponent(cwd)}`;

export function StartPanel({ cwd, pick }: { cwd: string; sessionId: string; pick: Pick }) {
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [check, setCheck] = useState<CheckInfo>({});
  const [folder, setFolder] = useState<MemoryFolder>({});
  const readCheck = () => get<CheckInfo>(`/api/check${q(cwd)}`).then(setCheck, () => undefined);
  useEffect(() => {
    get<{ templates: TemplateInfo[] }>('/api/templates').then((r) => setTemplates(r.templates), () => undefined);
    void readCheck();
    get<MemoryFolder>(`/api/memory/folder${q(cwd)}`).then(setFolder, () => undefined);
  }, [cwd]);
  return (
    <StartView
      templates={templates}
      saved={check.saved?.command !== undefined}
      check={check}
      folder={folder}
      pick={pick}
      setCheck={(command) => { void put('/api/check', { cwd, ...(command ? { command } : {}) }).then(readCheck, () => undefined); }}
      setFolder={(answer) => { void put('/api/memory/folder', { cwd, answer }).then(() => setFolder({ ...folder, answer }), () => undefined); }}
    />
  );
}
