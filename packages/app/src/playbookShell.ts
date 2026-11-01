import type { StepKind } from '@reins/core';
import { KINDS } from './canvasKinds.js';
import { COND_VIEWS } from './condKinds.js';
import { PHASE, type RunView } from './runState.js';
import type { StepState } from './stepStatus.js';

interface Listed { scope: 'project' | 'user' }

/** The Playbooks list in two groups, This project first. An empty group is left out. */
export function scopeGroups<T extends Listed>(list: T[]): Array<{ title: string; items: T[] }> {
  return ([['This project', 'project'], ['Mine', 'user']] as const)
    .map(([title, scope]) => ({ title, items: list.filter((w) => w.scope === scope) }))
    .filter((g) => g.items.length > 0);
}

/** The blocks (those with a card) and conditions whose label holds the search, any case. A blank search offers all. */
export function matchKinds(q: string): { kinds: StepKind[]; conds: string[] } {
  const n = q.trim().toLowerCase();
  const has = (label: string | undefined) => label !== undefined && label.toLowerCase().includes(n);
  return {
    kinds: (Object.keys(KINDS) as StepKind[]).filter((k) => KINDS[k]?.card && has(KINDS[k]?.card?.label)),
    conds: Object.keys(COND_VIEWS).filter((t) => has(COND_VIEWS[t]?.label)),
  };
}

/** The toolbar's words for a run that is not going: a start in flight or refused, else how the last run ended. A dismissed run says nothing. */
export function endedLine(run: RunView, starting: string | undefined, dismissed: string | undefined): string | undefined {
  if (starting) return starting;
  const phase = PHASE[run.phase];
  return phase.ended && !(run.runId !== undefined && run.runId === dismissed) ? phase.words(run) : undefined;
}

/** Line number ->the run's state of the step that starts there, for the code view's gutter. */
export function lineStates(steps: Array<{ id: string; pos?: { line: number } }>, status: Record<string, { state?: StepState } | undefined>): Map<number, StepState> {
  const m = new Map<number, StepState>();
  for (const s of steps) {
    const state = status[s.id]?.state;
    if (s.pos && state) m.set(s.pos.line, state);
  }
  return m;
}