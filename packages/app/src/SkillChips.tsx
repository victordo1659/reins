import { useEffect, useState, type KeyboardEvent } from 'react';
import type { Palette } from '@reins/server/palette.js';
import { get } from './api.js';
import { SKILLS_MAX, addSkill, parseSkills, removeSkill, suggestFor } from './skillNames.js';

const installed = new Map<string, Promise<string[]>>();

/** The names of the skills this folder's popup lists; one read per folder, `[]` when it fails. */
const namesIn = (cwd: string) => {
  if (!installed.has(cwd)) installed.set(cwd, get<Palette>(`/api/palette?cwd=${encodeURIComponent(cwd)}`).then((p) => p.items.filter((i) => i.chip === 'skills').map((i) => i.name), () => { installed.delete(cwd); return []; }));
  return installed.get(cwd)!;
};

/** The `skills` field of a step: chips for the names, a box that suggests installed skills as you type; Enter adds, x removes. It commits the text `a, b`. */
export function SkillChips({ label, value, cwd, commit, alert }: { label: string; value: string; cwd?: string; commit: (v: string) => void; alert?: string }) {
  const [names, setNames] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const [bad, setBad] = useState('');
  const [focus, setFocus] = useState(false);
  useEffect(() => { let on = true; if (cwd) void namesIn(cwd).then((n) => on && setNames(n)); return () => { on = false; }; }, [cwd]);
  const have = parseSkills(value);
  const sugg = suggestFor(names, have, q);
  const add = (name: string) => {
    const r = addSkill(value, name);
    setBad(r.error ?? '');
    if (r.error === undefined) { setQ(''); setIdx(0); if (r.text !== value) commit(r.text); }
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (sugg.length) { e.preventDefault(); setIdx((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + sugg.length) % sugg.length); } return; }
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); const pick = sugg[idx % Math.max(sugg.length, 1)] ?? (q.trim() ? q.trim().toLowerCase() : undefined); if (pick) add(pick); }
    else if (e.key === 'Backspace' && q === '' && have.length) commit(removeSkill(value, have.at(-1)!));
  };
  return (
    <div className="bfield skchips">{label}
      <div className="chips" role="list" aria-label={`${label} chosen`}>
        {have.map((n) => (
          <span className="chip tag" role="listitem" key={n}>{n}{!names.includes(n) && names.length > 0 && <span className="faint"> not installed</span>}
            <button aria-label={`Remove ${n}`} onClick={() => commit(removeSkill(value, n))}>×</button>
          </span>
        ))}
      </div>
      <input aria-label={`Add to ${label}`} placeholder={have.length >= SKILLS_MAX ? `at most ${SKILLS_MAX}` : 'type a skill name, Enter adds'} value={q} disabled={have.length >= SKILLS_MAX}
        onChange={(e) => { setQ(e.target.value); setIdx(0); setBad(''); }} onKeyDown={onKey} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} aria-invalid={alert ? true : undefined} aria-describedby={alert} />
      {focus && sugg.length > 0 && (
        <div className="dd-menu skpick" role="listbox" aria-label="Installed skills">
          {sugg.map((n, i) => <div key={n} role="option" aria-selected={i === idx % sugg.length} className={`dd-opt${i === idx % sugg.length ? ' cur' : ''}`} onMouseDown={(e) => { e.preventDefault(); add(n); }}><span>{n}</span></div>)}
        </div>
      )}
      {bad && <div className="bad" role="alert">{bad}</div>}
    </div>
  );
}
