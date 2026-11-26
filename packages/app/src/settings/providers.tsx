import { useState } from 'react';
import { FormView, Row } from '../Providers.js';
import { emptyForm, manifestToForm, type ProviderForm } from '../providerForm.js';
import { AGENTS_LINE, apiProtocols, keysLine, nextDefault } from '../providersStatus.js';
import { Section } from './Section.js';
import type { SectionProps } from './index.js';

export function ProvidersBody({ mods }: SectionProps) {
  const [form, setForm] = useState<{ initial: ProviderForm; editing: boolean; original?: unknown } | undefined>();
  const protocols = apiProtocols(mods.rows);
  return (
    <Section title="Providers" line="The AI services your chats can use."
      details={<>{mods.secretsPath && <p className="hint">{keysLine(mods.secretsPath)}</p>}<p className="hint">{AGENTS_LINE}</p></>}>
      <p className="hint">Keys you type are saved on this computer, not encrypted. More providers: Settings &gt; Mods.</p>
      <div className="pactions">
        <button className="primary" onClick={() => setForm({ initial: emptyForm(protocols[0]?.id ?? ''), editing: false })}>Add custom endpoint</button>
      </div>
      {form && (
        <FormView key={form.initial.id || 'new'} {...form} protocols={protocols} onCancel={() => setForm(undefined)} onDone={() => { setForm(undefined); void mods.reload(); }} />
      )}
      {!mods.loaded ? <p className="hint">Loading...</p> : (
        <ul className="plist" aria-label="Providers">
          {mods.rows.filter((r) => r.kind === 'provider' && r.enabled).map((r) => (
            <Row key={r.id} row={r} used={[]} next={nextDefault(mods.rows, r.id, mods.defaultProvider)} served={mods.served[r.id]} reload={mods.reload} edit={(x) => setForm({ initial: manifestToForm(x.manifest), editing: true, original: x.manifest })} />
          ))}
        </ul>
      )}
    </Section>
  );
}
