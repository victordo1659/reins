import { useState } from 'react';
import { ImportPanel } from '../ImportSummary.js';
import { ModStore } from '../ModStore.js';
import { ExportMine } from '../ShareWorkflow.js';
import { DiscordSettings } from '../DiscordSettings.js';
import { SpeechSettings } from '../SpeechSettings.js';
import { Section } from './Section.js';
import type { SectionProps } from './index.js';

/** Settings > Mods: Import and Export, over the Marketplace list (the same component the Marketplace dialog shows). */
export function ModsBody({ mods }: SectionProps) {
  const [importing, setImporting] = useState(false);
  // A built-in pack mod being customized: its copy, as the text of a mod file, opens in the import dialog.
  const [customizing, setCustomizing] = useState<string | undefined>();
  const [said, setSaid] = useState('');
  const done = (m: string) => { setSaid(m); void mods.reload(); };
  return (
    <Section title="Mods" line="The Marketplace: every part Reins runs on, and any you added. Add what you want, remove what you do not.">
      <div className="pactions">
        <button onClick={() => setImporting(true)}>Import</button>
        <ExportMine ids={mods.rows.filter((r) => !r.bundled).map((r) => r.id)} />
      </div>
      {said && <p className="pmsg" role="status">{said}</p>}
      {importing && <ImportPanel onCancel={() => setImporting(false)} onDone={(m) => { setImporting(false); done(m); }} />}
      {customizing !== undefined && <ImportPanel initial={customizing} onCancel={() => setCustomizing(undefined)} onDone={(m) => { setCustomizing(undefined); done(m); }} />}
      <SpeechSettings />
      <DiscordSettings />
      <ModStore mods={mods} customize={setCustomizing} />
    </Section>
  );
}
