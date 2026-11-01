export interface Limit { pct: number; min: number; max: number }
export interface JobSettings { ceiling: Limit; cpuFree: Limit; ramFree: Limit; limited: Limit; limitApps: string[]; groups: Record<string, number> }
export interface MachineSample { cores: number; ramGb: number; freeGb: number; busyCores?: number; apps: string[]; caseless: boolean }

export const clampPct = (l: Limit, total: number): number => Math.min(l.max, Math.max(l.min, (l.pct / 100) * total));

export function resolveJobs(s: JobSettings, t: { cores: number; ramGb: number }): { ceiling: number; limited: number; cpuFree: number; ramFree: number } {
  const ceiling = Math.floor(clampPct(s.ceiling, t.cores));
  const limited = Math.min(Math.floor(clampPct(s.limited, t.cores)), ceiling);
  return { ceiling, limited, cpuFree: clampPct(s.cpuFree, t.cores), ramFree: clampPct(s.ramFree, t.ramGb) };
}

const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p;

export function sameApp(listed: string, running: string, caseless: boolean): boolean {
  const a = baseName(listed);
  const b = baseName(running);
  if (caseless) {
    const norm = (n: string) => n.toLowerCase().replace(/\.exe$/, '');
    return norm(a) === norm(b);
  }
  return a === b || b === a.slice(0, 15);
}

export function slotsNow(s: JobSettings, m: MachineSample): { slots: number; limiting?: string; busy?: { cpuPct: number; freeGb: number } } {
  const r = resolveJobs(s, { cores: m.cores, ramGb: m.ramGb });
  const hit = s.limitApps.find((l) => m.apps.some((a) => sameApp(l, a, m.caseless)));
  const cpuOver = m.busyCores !== undefined && m.cores - m.busyCores < r.cpuFree;
  const busy = cpuOver || m.freeGb < r.ramFree
    ? { cpuPct: m.busyCores === undefined ? 0 : Math.round((100 * m.busyCores) / m.cores), freeGb: m.freeGb }
    : undefined;
  return { slots: hit === undefined ? r.ceiling : r.limited, ...(hit === undefined ? {} : { limiting: hit }), ...(busy ? { busy } : {}) };
}
