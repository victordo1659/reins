// W53: the Mods page. First version: today's list inline, with Import and Export.
import { useState } from 'react';
import { ImportPanel } from './ImportSummary.js';
import { ModStore, useModsData } from './ModStore.js';
import { Page, PageHeader } from './parts.js';
import { ExportMine } from './ShareWorkflow.js';

export function ModsPage({ detail, onChanged }: { detail: string | null; onDetail: (id: string | null) => void; onChanged: () => void }) {
  const { problem, ...mods } = useModsData();
  const [importing, setImporting] = useState(false);
  // A built-in pack mod being customized: its copy, as the text of a mod file, opens in the import dialog.
  const [customizing, setCustomizing] = useState<string | undefined>();
  const [said, setSaid] = useState('');
  const done = (m: string) => { setSaid(m); void mods.reload().then(onChanged); };
  return (
    <Page label="Mods" wide>
      <PageHeader title="Mods" line="Everything Reins runs on, and what you added." actions={<>
        <button type="button" onClick={() => setImporting(true)}>Import</button>
        <ExportMine ids={mods.rows.filter((r) => !r.bundled).map((r) => r.id)} />
      </>} />
      {problem && <p className="ferr" role="alert">{problem}</p>}
      {said && <p className="pmsg" role="status">{said}</p>}
      {importing && <ImportPanel onCancel={() => setImporting(false)} onDone={(m) => { setImporting(false); done(m); }} />}
      {customizing !== undefined && <ImportPanel initial={customizing} onCancel={() => setCustomizing(undefined)} onDone={(m) => { setCustomizing(undefined); done(m); }} />}
      <ModStore mods={mods} customize={setCustomizing} onChanged={onChanged} {...(detail ? { open: detail } : {})} />
    </Page>
  );
}
