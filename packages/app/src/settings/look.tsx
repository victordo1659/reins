import { useEffect, useState } from 'react';
import { Card } from '../parts.js';
import { applySize, applyTheme, readSize, readTheme, THEME_EVENT, type TextSize, type ThemeChoice } from '../theme.js';
import { Section } from './Section.js';

const THEMES: Array<[ThemeChoice, string]> = [['dark', 'Dark'], ['light', 'Light'], ['system', 'Same as Windows']];
const TEXT: Array<[TextSize, string]> = [['small', 'Small'], ['normal', 'Normal'], ['big', 'Big']];

function Choice<V extends string>({ label, options, value, onPick }: { label: string; options: Array<[V, string]>; value: V; onPick: (v: V) => void }) {
  return (
    <div className="lookrow">
      <span>{label}</span>
      <span className="seg" role="group" aria-label={label}>
        {options.map(([v, words]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onPick(v)}>{words}</button>)}
      </span>
    </div>
  );
}

export function LookBody() {
  const [theme, setTheme] = useState(() => readTheme(localStorage));
  const [size, setSize] = useState(() => readSize(localStorage));
  // the sidebar's sun and moon button changes the theme while this shows
  useEffect(() => {
    const read = () => setTheme(readTheme(localStorage));
    window.addEventListener(THEME_EVENT, read);
    return () => window.removeEventListener(THEME_EVENT, read);
  }, []);
  return (
    <Section title="Appearance" line="Light or dark, and how big the text is.">
      <Card>
        <Choice label="Theme" options={THEMES} value={theme} onPick={(v) => { setTheme(v); applyTheme(v); }} />
        <Choice label="Text size" options={TEXT} value={size} onPick={(v) => { setSize(v); applySize(v); }} />
      </Card>
    </Section>
  );
}
