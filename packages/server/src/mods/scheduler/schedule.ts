// Schedule text to times. No imports: the DST test loads this file alone in a child process.
const MIN = 60_000;
const UNIT: Record<string, number> = { m: MIN, h: 60 * MIN, d: 24 * 60 * MIN };
const DUR = /^(\d+)\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?)$/i;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

export interface Fields { min: Set<number>; hour: Set<number>; dom: Set<number>; mon: Set<number>; dow: Set<number>; domStar: boolean; dowStar: boolean }
export type Schedule = { once: number } | { every: number } | { cron: Fields } | { error: string };
export type Good =Exclude<Schedule, { error: string }>;

const FORMS = 'Use one of: "30m" (once, after that long), "every 2h" (repeats), "0 9 * * 1-5" (cron line, local time), "2026-12-08T09:00" (once, local time).';

// One cron field to its set of numbers, or undefined when it is not valid.
function field(text: string, lo: number, hi: number): Set<number> | undefined {
  const out = new Set<number>();
  for (const part of text.split(',')) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    if (!m) return undefined;
    const step = m[4] === undefined ? 1 : Number(m[4]);
    const a = m[1] === '*' ? lo : Number(m[2]);
    const b = m[1] === '*' ? hi : m[3] === undefined ? (m[4] === undefined ? a : hi) : Number(m[3]);
    if (step < 1 || a < lo || b > hi || a > b) return undefined;
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}

function cronFields(parts: string[]): Fields | undefined {
  const [a, b, c, d, e] = parts;
  const min = field(a, 0, 59), hour = field(b, 0, 23), dom = field(c, 1, 31), mon = field(d, 1, 12), dow = field(e, 0, 7);
  if (!min || !hour || !dom || !mon || !dow) return undefined;
  if (dow.delete(7)) dow.add(0); // 7 is Sunday too
  return { min, hour, dom, mon, dow, domStar: c.startsWith('*'), dowStar: e.startsWith('*') };
}

// allowPast: the grace rule reads the kind of a saved schedule, whose one-shot time is long gone.
export function parseSchedule(text: string, now: number, allowPast = false): Schedule {
  const s = text.trim();
  const bad = (why: string): Schedule => ({ error: `${why} ${FORMS}` });
  const dur = (t: string): number | undefined => {
    const m = DUR.exec(t.trim());
    return m ? Number(m[1]) * UNIT[m[2][0].toLowerCase()] : undefined;
  };
  if (/^every\s/i.test(s)) {
    const ms = dur(s.slice(6));
    if (ms === undefined) return bad(`"${s}" is not a repeat time.`);
    if (ms < MIN) return bad('The shortest repeat is 1 minute.');
    return { every: ms };
  }
  const once = dur(s);
  if (once !== undefined) return once > 0 ? { once: now + once } : bad('That is no time at all.');
  if (STAMP.test(s)) {
    const at = new Date(s).getTime(); // date and time with no zone read as local
    if (Number.isNaN(at)) return bad(`"${s}" is not a real date.`);
    return at > now || allowPast ? { once: at } : { error: 'That time has passed.' };
  }
  const parts = s.split(/\s+/);
  if (parts.length === 5) {
    const cron = cronFields(parts);
    if (cron) return { cron };
    return bad(`"${s}" is not a good cron line.`);
  }
  return bad(`"${s}" is not a schedule.`);
}

const pad = (n: number): string => String(n).padStart(2, '0');
// The local wall-clock text of a time, as kept in a job's last fire.
export const wallText = (t: number): string => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const dayMatches = (f: Fields, d: Date): boolean => {
  if (!f.mon.has(d.getUTCMonth() + 1)) return false;
  const dom = f.dom.has(d.getUTCDate()), dow = f.dow.has(d.getUTCDay());
  return !f.domStar && !f.dowStar ? dom || dow : dom && dow; // both set: either one
};
/** `wall`: the local clock's figures as if they were UTC, so an hour the clock jumps over can be asked about too. */
const matches = (f: Fields, wall: number): boolean => {
  const d = new Date(wall);
  return f.min.has(d.getUTCMinutes()) && f.hour.has(d.getUTCHours()) && dayMatches(f, d);
};
/** Minutes the local clock is behind UTC. */
const behind = (t: number): number => new Date(t).getTimezoneOffset();

// The first time after t. A cron line with set hours, on the days the clocks change: a time the clock jumps over fires at the first minute after the jump,
// and a time it shows twice fires the first time only (lastFireText: the slot just fired). A line for every hour just goes on, once each real hour.
// ponytail: minute steps on days that can match, other days go by whole; step by field if a profile shows it.
export function nextAfter(s: Good, t: number, lastFireText?: string): number | undefined {
  if ('once' in s) return s.once > t ? s.once : undefined;
  if ('every' in s) return t + s.every;
  const DAY = 24 * 60 * MIN;
  const end = t + 9 * 366 * DAY; // 29 February can be 8 years off (2096 to 2104)
  const everyHour = s.cron.hour.size === 24;
  let was = behind(Math.floor(t / MIN) * MIN);
  for (let c = (Math.floor(t / MIN) + 1) * MIN; c <= end; c += MIN) {
    // The local date is within a day of the UTC one: with no day that can match near the next 24 hours, go over them at once.
    if (![-1, 0, 1, 2].some((n) => dayMatches(s.cron, new Date(c + n * DAY)))) {
      c += DAY - MIN;
      was = behind(c);
      continue;
    }
    const off = behind(c);
    const wall = c - off * MIN;
    const jumped = was - off;
    was = off;
    if (everyHour) {
      if (matches(s.cron, wall)) return c;
      continue;
    }
    for (let k = 1; k <= jumped; k++) if (matches(s.cron, wall - k * MIN)) return c;
    if (!matches(s.cron, wall) || wallText(c) === lastFireText) continue;
    const back = off - behind(c - 60 * MIN);
    if (back > 0 && behind(c - back * MIN) === off - back) continue; // the clock showed this minute already
    return c;
  }
  return undefined;
}

// The gap between the next two times; Infinity when there is no second one.
export function periodOf(s: Good, t: number): number {
  if ('once' in s) return Infinity;
  if ('every' in s) return s.every;
  const a = nextAfter(s, t), b = a === undefined ? undefined : nextAfter(s, a);
  return a === undefined || b === undefined ? Infinity : b - a;
}

// How late a due job may fire before it counts as missed, in ms.
export function graceOf(job: { schedule: string; graceMinutes?: number }, t: number): number {
  const s = parseSchedule(job.schedule, t, true);
  if ('error' in s || 'once' in s) return 2 * MIN;
  if (job.graceMinutes !== undefined) return Math.max(job.graceMinutes, 2) * MIN;
  return Math.min(Math.max(periodOf(s, t) / 2, 2 * MIN), 120 * MIN);
}
