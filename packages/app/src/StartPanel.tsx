import { useEffect, useState, type ReactNode } from 'react';
import type { FoundCheck, FolderAnswer, MemoryFolder, ProjectCheck, TemplateInfo } from '@reins/server/safety-types.js';
import { get, put } from './api.js';
import './start-panel.css';

export interface CheckInfo { saved?: ProjectCheck; found?: FoundCheck }
type Pick = (t: { id: string; label: string }) => void;

/** The templates a brand-new chat offers: order above 0 (Blank, order 0, is for New playbook), none that is broken, none that waits for a check not saved yet (the check is offered after the first job). */
export function templateButtons(list: TemplateInfo[], saved: boolean): Array<{ id: string; label: string; title: string }> {
  return list
    .filter((t) => t.order > 0 && t.broken === undefined && (t.needs === undefined || saved))
    .sort((a, b) => a.order - b.order)
    .map((t) => ({ id: t.id, label: t.label, title: t.description }));
}

export const memoryLine = (f: MemoryFolder): string | undefined =>
  f.creates && !f.answer ? `Memory keeps notes in a new folder ${f.creates}. Git ignores it.` : undefined;

export function TemplateButtons({ templates, saved, pick }: { templates: TemplateInfo[]; saved: boolean; pick: Pick }): ReactNode {
  const buttons = templateButtons(templates, saved);
  if (!buttons.length) return null;
  return (
    <div className="startp-cards" aria-label="Start from a template">
      {buttons.map((b) => <button key={b.id} type="button" title={b.title} aria-label={b.label} onClick={() => pick({ id: b.id, label: b.label })}><b>{b.label}</b><span>{b.title}</span></button>)}
    </div>
  );
}

/** A brand-new chat's suggestions, one quiet row above the message box: template chips, and the memory question when memory would make a folder. Gone at the first message or run. */
export function StartView({ templates, saved, folder, pick, setFolder }: {
  templates: TemplateInfo[]; saved: boolean; folder: MemoryFolder; pick: Pick; setFolder: (answer: FolderAnswer) => void;
}): ReactNode {
  const memory = memoryLine(folder);
  return (
    <div className="startp">
      <TemplateButtons templates={templates} saved={saved} pick={pick} />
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
  const [saved, setSaved] = useState(false);
  const [folder, setFolder] = useState<MemoryFolder>({});
  useEffect(() => {
    get<{ templates: TemplateInfo[] }>('/api/templates').then((r) => setTemplates(r.templates), () => undefined);
    get<CheckInfo>(`/api/check${q(cwd)}`).then((c) => setSaved(c.saved?.command !== undefined), () => undefined);
    get<MemoryFolder>(`/api/memory/folder${q(cwd)}`).then(setFolder, () => undefined);
  }, [cwd]);
  return (
    <StartView
      templates={templates}
      saved={saved}
      folder={folder}
      pick={pick}
      setFolder={(answer) => { void put('/api/memory/folder', { cwd, answer }).then(() => setFolder({ ...folder, answer }), () => undefined); }}
    />
  );
}
