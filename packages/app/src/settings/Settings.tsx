import { useModsData } from '../ModStore.js';
import { Card, ListRow, Page, PageHeader, PageSection } from '../parts.js';
import { SECTIONS, type SettingsSection } from './index.js';
import './settings.css';

/** The Settings page: the list of sections (`open` is `all`, or an id nothing has), or one section with Back. */
export function Settings({ open, onOpen, onUsage, folders }: { open: string; onOpen: (id: string) => void; onUsage: () => void; folders: string[] }) {
  const cur = SECTIONS.find((s) => s.id === open);
  if (cur) return <SectionPage cur={cur} onOpen={onOpen} folders={folders} />;
  return (
    <Page label="Settings">
      <PageHeader title="Settings" line="How Reins works for you." />
      {[...new Set(SECTIONS.map((s) => s.group))].map((g) => (
        <PageSection key={g} title={g}>
          <Card list>{SECTIONS.filter((s) => s.group === g).map((s) => <ListRow key={s.id} id={s.id} label={s.label} line={s.line} onOpen={() => onOpen(s.id)} />)}</Card>
        </PageSection>
      ))}
      <PageSection title="Usage">
        <Card list><ListRow id="usage" label="Usage" line="Tokens and cost of the last 7, 30 or 90 days." onOpen={onUsage} /></Card>
      </PageSection>
    </Page>
  );
}

// its own component: what GET /api/mods says is read only while a section shows
function SectionPage({ cur, onOpen, folders }: { cur: SettingsSection; onOpen: (id: string) => void; folders: string[] }) {
  const { problem, ...mods } = useModsData();
  return (
    <main className="providers" aria-label="Settings">
      <div className="pback"><button type="button" onClick={() => onOpen('all')}>Back</button><span className="pcrumb">Settings &gt; {cur.label}</span></div>
      {problem && <p className="ferr" role="alert">{problem}</p>}
      <cur.Body mods={mods} folders={folders} />
    </main>
  );
}
