import { useState } from 'react';
import { Dropdown, type DropOption } from './Dropdown.js';
import { groupOptions, modelOptions, OTHER, typedModel, type PickOption } from './usage.js';

type Props = {
  options: PickOption[]; value: string; onChange: (v: string) => void; label: string;
  blank?: string; className?: string; disabled?: boolean; title?: string; other?: { own?: string };
};

// The one picker (model and reasoning): the Chat header, the Blocks panel and the block face. `options` is one list; entries tagged with a `group`
// (the provider's label) are drawn under a group heading when they span more than one. A value the list lacks (typed in Text) stays selectable. `blank` is the words for
// "none of its own" (a field that inherits the session's). `other` adds the last option, "Other model...", a typed id: with a `:` it is `provider:model`,
// without it is a model on `other.own` (the session's provider), or the plain id when there is none.
export function OptionPicker(p: Props) {
  return p.other ? <WithOther {...p} /> : pick(p);
}

/** The entries the dropdown lists, in order: the blank (or the "Pick a model" that cannot be chosen), the models by group, "Other model...". */
export function pickerList({ options, value, blank, other }: Pick<Props, 'options' | 'value' | 'blank' | 'other'>): DropOption[] {
  const head: DropOption[] = blank !== undefined ? [{ value: '', label: blank }] : value === '' ? [{ value: '', label: 'Pick a model', disabled: true }] : [];
  const models = groupOptions(modelOptions(options, value)).flatMap((g) => g.options.map((m) => ({ value: m.id, label: m.label, ...(m.short !== undefined ? { short: m.short } : {}), ...(g.label !== undefined ? { group: g.label } : {}) })));
  return [...head, ...models, ...(other ? [{ value: OTHER.id, label: OTHER.label }] : [])];
}

function pick(p: Props, onOther?: () => void) {
  return (
    <Dropdown label={p.label} {...(p.className !== undefined ? { className: p.className } : {})} value={p.value} {...(p.disabled !== undefined ? { disabled: p.disabled } : {})}
      {...(p.title !== undefined ? { title: p.title } : {})} options={pickerList(p)} onChange={(v) => (v === OTHER.id ? onOther?.() : p.onChange(v))} />
  );
}

function WithOther(p: Props) {
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState('');
  if (!typing) return pick(p, () => setTyping(true));
  const close = () => { setTyping(false); setDraft(''); };
  return (
    <input aria-label={`${p.label}: other model`} className={p.className} autoFocus value={draft} placeholder="model or provider:model"
      onChange={(e) => setDraft(e.target.value)} onBlur={close}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
        if (e.key !== 'Enter') return;
        const v = typedModel(draft, p.other?.own);
        close();
        if (v !== undefined) p.onChange(v);
      }} />
  );
}
