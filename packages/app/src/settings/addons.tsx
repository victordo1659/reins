import { useState } from 'react';
import { ImportPanel } from '../ImportSummary.js';
import { Row } from '../Providers.js';
import { usedBy } from '../providersStatus.js';
import { ExportMine } from '../ShareWorkflow.js';
import { Section } from './Section.js';
import type { SectionProps } from './index.js';

export function AddonsBody({ mods }: SectionProps) {
  const [importing, setImporting] = useState(false);
  // A built-in pack mod being customized: its copy, as the text of a mod file, opens in the import dialog.
  const [customizing, setCustomizing] = useState<string | undefined>();
  const [said, setSaid] = useState('');
  const done = (m: string) => { setSaid(m); void mods.reload(); };
  return (
    <Section title="Add-ons" line="The parts Reins runs on, and any you added.">
      <div className="pactions">
        <button onClick={() => setImporting(true)}>Import</button>
        <ExportMine ids={mods.rows.filter((r) => !r.bundled).map((r) => r.id)} />
      </div>
      {said && <p className="pmsg" role="status">{said}</p>}
      {importing && <ImportPanel onCancel={() => setImporting(false)} onDone={(m) => { setImporting(false); done(m); }} />}
      {customizing !== undefined && <ImportPanel initial={customizing} onCancel={() => setCustomizing(undefined)} onDone={(m) => { setCustomizing(undefined); done(m); }} />}
      {mods.loaded && (
        <ul className="plist" aria-label="Add-ons">
          {mods.rows.filter((r) => r.kind !== 'provider').map((r) => <Row key={`${r.id}:${r.bundled}`} row={r} used={usedBy(mods.rows, r.id)} reload={mods.reload} edit={() => {}} customize={setCustomizing} />)}
        </ul>
      )}
    </Section>
  );
}
