import { useEffect, useState } from 'react';
import { ApiError, get, put } from '../api.js';
import { MONEY_WORDS, moneyFrom } from '../money.js';
import { Card } from '../parts.js';
import { Section, useSaved } from './Section.js';

const ROUTE = '/api/restore/settings';
type Values = Record<string, unknown>;
/** `none`: the stored value that means "no limit", drawn as an empty box. */
interface Field { key: string; label: string; none: 0 | null; dollars?: boolean; max?: number; hint?: string }
const whole = (key: string, label: string, more: Partial<Field> = {}): Field => ({ key, label, none: 0, ...more });
const money = (key: string, label: string, hint?: string): Field => ({ key, label, none: 0, dollars: true, ...(hint ? { hint } : {}) });

const OPEN: Array<[string, Field[]]> = [
  ['Chats', [money('chatCapUsd', 'Dollars per chat', 'Reins asks before it spends more.'), whole('maxCallsPerTurn', 'Model calls per reply')]],
  ['Goals and parallel runs', [
    whole('goal.rounds', 'Goal rounds'),
    whole('parallel.fixRounds', 'Fix rounds per parallel copy', { max: 10, hint: '3 unless you change it. Takes 1 to 10. Empty or 0 is no limit.' }),
  ]],
];
/** Under More: what few people need. */
const FOLDED: Array<[string, Field[]]> = [
  ['Failed parallel tasks', [
    whole('jobs.fixTries', 'Fix tries per task', { none: null, max: 10, hint: 'Takes 0 to 10, and 0 is no try. When set, it is used in place of Fix rounds, and it also lifts the stop on new directions.' }),
    whole('jobs.redirects', 'New directions per failed task', { none: null, max: 10, hint: 'Takes 0 to 10. Empty: no new directions while Fix rounds is the limit, else no limit.' }),
  ]],
  ['Scheduled jobs', [money('cron.capUsd', 'Dollars per scheduled run'), money('cron.dayUsd', 'Dollars a day, all scheduled runs'), whole('cron.maxMinutes', 'Minutes per scheduled run'), whole('cron.maxRunning', 'Scheduled runs at once')]],
  ['Background work', [whole('bg.maxMinutes', 'Minutes per background command')]],
  ['Learning', [whole('learn.dayMax', 'Lessons a day'), whole('learn.dayPasses', 'Lesson checks a day'), money('learn.dayUsd', 'Dollars a day for lessons')]],
];

const say = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);

/** Settings > Limits: every limit a person can set, in one place. The server's words answer a refused value. */
export function LimitsBody() {
  const [values, setValues] = useState<Values>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [saved, mark] = useSaved();
  const load = () => get<Values>(ROUTE).then(setValues, (e) => setProblem(say(e)));
  useEffect(() => { void load(); }, []);
  const save = async (key: string, value: number | null) => {
    try { await put(ROUTE, { key, value }); setProblem(''); mark(); } catch (e) { setProblem(say(e)); }
    await load();   // puts the server's value back when it refused
    setDrafts((d) => { const { [key]: _gone, ...rest } = d; return rest; });
  };
  const field = ({ key, label, none, dollars, max, hint }: Field) => (
    <div key={key} className="lim-field">
      <label className="ffield">{label}
        <input {...(dollars ? { type: 'text', inputMode: 'decimal' as const } : { type: 'number', min: 0, max, step: 1 })} placeholder="None" aria-label={label}
          value={drafts[key] ?? (values![key] === none ? '' : String(values![key] ?? ''))}
          onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
          onWheel={(e) => e.currentTarget.blur()}   // a focused number box steps on scroll, and leaving it would save that
          onBlur={(e) => {
            const text = drafts[key];
            // A number box holding "1e" reports '': that is a typo, not "no limit".
            if (text === undefined || e.target.validity.badInput) return;
            const value = text.trim() === '' ? none : dollars ? moneyFrom(text) : Number(text);
            if (value === undefined) return setProblem(`${label}: ${MONEY_WORDS}`);   // the text stays in the box to be put right
            void save(key, value);
          }} />
      </label>
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
  const cards = (groups: Array<[string, Field[]]>) => groups.map(([name, fields]) => (
    <Card key={name} label={name}>
      <h2 className="lim-head">{name}</h2>
      <div className="lim-fields">{fields.map(field)}</div>
    </Card>
  ));
  return (
    <Section title="Limits" line="Empty means no limit." saved={saved} more={values && cards(FOLDED)}>
      {problem && <p className="ferr" role="alert">{problem}</p>}
      {values && cards(OPEN)}
    </Section>
  );
}
