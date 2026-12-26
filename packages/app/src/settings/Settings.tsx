import { useEffect, useRef, useState } from 'react';
import { useModsData } from '../ModStore.js';
import { Card, Empty, ListRow, Page, PageHeader, PageSection } from '../parts.js';
import { findSections, SECTIONS, type SettingsSection } from './index.js';
import { Mark } from '../toolLook.js';
import './settings.css';

// Usage is a page of its own, so this component is gone while it shows: kept here to put the focus back on its row
let leftForUsage = false;

/** The Settings page: the list of sections with a search box (`open` is `all`, or an id nothing has), or one section with Back. */
export function Settings({ open, onOpen, onUsage, folders }: { open: string; onOpen: (id: string) => void; onUsage: () => void; folders: string[] }) {
  const cur = SECTIONS.find((s) => s.id === open);
  const [text, setText] = useState('');
  const from = useRef<string | null>(leftForUsage ? 'usage' : null);
  useEffect(() => {
    leftForUsage = false;
    if (cur) { from.current = cur.id; setText(''); }
    else if (from.current) document.querySelector<HTMLElement>(`.page li[data-id="${from.current}"] .ropen`)?.focus();
  }, [cur]);
  if (cur) return <SectionPage cur={cur} onOpen={onOpen} folders={folders} />;
  const hits = findSections(text);
  // as a section does: the focus goes to Back of the Usage page, once it is drawn
  const openRow = (id: string) => { if (id === 'usage') { leftForUsage = true; onUsage(); setTimeout(() => document.querySelector<HTMLElement>('.page .pback button')?.focus()); } else onOpen(id); };
  return (
    <Page label="Settings">
      <PageHeader title="Settings" line="How Reins works for you." />
      <form role="search" onSubmit={(e) => { e.preventDefault(); if (text.trim() && hits[0]) openRow(hits[0].id); }}>
        <input type="search" className="ssearch" aria-label="Search settings" placeholder="Search settings" value={text} onChange={(e) => setText(e.target.value)} />
      </form>
      {hits.length === 0 && <Empty words="No setting matches." />}
      {[...new Set(hits.map((s) => s.group))].map((g) => (
        <PageSection key={g} title={g}>
          <Card list>{hits.filter((s) => s.group === g).map((s) => <ListRow key={s.id} id={s.id} lead={<Mark name={s.mark[0]} tone={s.mark[1]} />} label={s.label} line={s.line} onOpen={() => openRow(s.id)} />)}</Card>
        </PageSection>
      ))}
    </Page>
  );
}

// its own component: what GET /api/mods says is read only while a section shows
function SectionPage({ cur, onOpen, folders }: { cur: SettingsSection; onOpen: (id: string) => void; folders: string[] }) {
  const { problem, ...mods } = useModsData();
  // as Mods, Schedule and Memory do: the focus goes to Back
  useEffect(() => { document.querySelector<HTMLElement>('.page .pback button')?.focus(); }, [cur.id]);
  return (
    <Page label="Settings">
      <PageHeader title={cur.label} back={{ label: 'Settings', onBack: () => onOpen('all') }} />
      {problem && <p className="ferr" role="alert">{problem}</p>}
      <cur.Body mods={mods} folders={folders} />
    </Page>
  );
}
