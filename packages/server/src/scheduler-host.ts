import type { Mods, SchedulerFactory } from './mods/types.js';

export type { Scheduler, SchedulerFactory, SchedulerHost } from './mods/types.js';

/** The scheduler mod in force: an enabled `user` scheduler mod, else the bundled one (the rule of `activeMemory`). */
export function activeScheduler(mods: Mods): { id: string; factory: SchedulerFactory } | { words: string } {
  const all = mods.mods.filter((m) => m.kind === 'scheduler');
  const order = [...all.filter((m) => m.enabled && m.source === 'user'), ...all.filter((m) => m.source === 'bundled')];
  for (const m of order) {
    const factory = mods.registry.get<SchedulerFactory>('scheduler-impl', m.id);
    if (typeof factory === 'function') return { id: m.id, factory };
  }
  return { words: 'No scheduler mod is installed.' };
}
