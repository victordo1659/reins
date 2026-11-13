import { useRef, useState } from 'react';
import { ImportPanel } from '../ImportSummary.js';
import { Row } from '../Providers.js';
import { addonGroups, usedBy } from '../providersStatus.js';
import { ExportMine } from '../ShareWorkflow.js';
import { Section } from './Section.js';
import type { SectionProps } from './index.js';

export function AddonsBody({ mods }: SectionProps) {
  const [importing, setImporting] = useState(false);
  // A built-in pack mod being customized: its copy, as the text of a mod file, opens in the import dialog.
  const [customizing, setCustomizing] = useState<string | undefined>();
  const [said, setSaid] = useState('');
  // A group that once needed you stays open, so Trust does not shut it under the click.
  const seen = useRef(new Set<string>());
  const groups = addonGroups(mods.rows, mods.kinds);
  for (const g of groups) if (g.needs > 0) seen.current.add(g.label);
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
      {mods.loaded && groups.map((g) => (
        <details className="sgroup" key={g.label} open={seen.current.has(g.label)}>
          <summary>{`${g.label} (${g.rows.length})${g.needs ? `, ${g.needs} ${g.needs === 1 ? 'needs' : 'need'} you` : ''}`}</summary>
          <ul className="plist" aria-label={g.label}>
            {g.rows.map((r) => <Row fold key={`${r.id}:${r.bundled}`} row={r} used={usedBy(mods.rows, r.id)} reload={mods.reload} edit={() => {}} customize={setCustomizing} />)}
          </ul>
        </details>
      ))}
    </Section>
  );
}
