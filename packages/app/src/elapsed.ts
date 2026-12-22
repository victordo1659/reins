const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A date in words, seen from `from` (the clock): "today 18:49", "tomorrow 18:49", "Tue 18:49" within a week, else "29 Dec 18:49". */
export function whenWords(t: number, from: number): string {
  const d = new Date(t);
  const midnight = (x: number) => new Date(x).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(t) - midnight(from)) / 86_400_000);
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const near = days === 0 ? 'today' : days === 1 ? 'tomorrow' : days === -1 ? 'yesterday'
    // a week ahead is still "Tue"; a week back would read as today, so it gets its date
    : days > -7 && days <= 7 ? DAY_NAMES[d.getDay()]!
    : `${d.getDate()} ${MONTHS[d.getMonth()]}${Math.abs(days) > 300 ? ` ${d.getFullYear()}` : ''}`;
  return `${near} ${time}`;
}

/** A span as short words: "<1 s", "12 s", "1m 05s", "2h 03m". */
export const duration = (ms: number) => {
  const s = Math.round(ms / 1000);
  if (s < 1) return '<1 s';
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
};
