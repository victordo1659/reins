import os from 'node:os';
import type { MachineSample } from './job-limits.js';

export interface CpuTimes { idle: number; total: number }

const MIN_GAP_MS = 4500;
// T0: tasklist idle median 545 ms, over the 200 ms line in plan P4, so the list refreshes every 30 s.
const APPS_MS = 30000;
const GB = 2 ** 30;

export function busyCores(prev: CpuTimes[], next: CpuTimes[]): number | undefined {
  if (prev.length !== next.length) return undefined;
  const idle = next.reduce((n, c, i) => n + c.idle - prev[i].idle, 0);
  const total = next.reduce((n, c, i) => n + c.total - prev[i].total, 0);
  if (total <= 0) return undefined;
  return (1 - idle / total) * next.length;
}

export const realCpus = (): CpuTimes[] =>
  os.cpus().map((c) => ({ idle: c.times.idle, total: c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq }));

export function createSampler(o: {
  clock(): number;
  cpus(): CpuTimes[];
  freeBytes(): number;
  totalBytes(): number;
  listApps(): Promise<string[]>;
  wantApps(): boolean;
  caseless: boolean;
}): { read(): MachineSample } {
  let cached: MachineSample | undefined;
  let readAt = 0;
  let prev: CpuTimes[] | undefined;
  let apps: string[] = [];
  let appsAt: number | undefined;
  let pending = false;

  function refreshApps(t: number) {
    if (pending || !o.wantApps() || (appsAt !== undefined && t - appsAt < APPS_MS - 500)) return;
    pending = true;
    appsAt = t;
    o.listApps().then(
      (list) => {
        apps = list;
        if (cached) cached = { ...cached, apps };
      },
      () => {}, // keep the last good list
    ).finally(() => { pending = false; });
  }

  return {
    read() {
      const t = o.clock();
      refreshApps(t);
      if (cached && t - readAt < MIN_GAP_MS) return cached;
      const next = o.cpus();
      cached = {
        cores: Math.max(1, next.length),
        ramGb: o.totalBytes() / GB,
        freeGb: o.freeBytes() / GB,
        ...(prev ? { busyCores: busyCores(prev, next) } : {}),
        apps: o.wantApps() ? apps : [],
        caseless: o.caseless,
      };
      prev = next;
      readAt = t;
      return cached;
    },
  };
}
