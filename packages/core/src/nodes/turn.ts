import type { Step } from '../model.js';
import type { Instr, Policy } from '../compile.js';
import type { ValidateCtx } from './index.js';
import { CARDS } from '../cards/index.js';

export function checkMode(step: Step, ctx: ValidateCtx): void {
  const m = step.attrs.mode;
  if (m !== undefined && m !== 'read-only' && m !== 'write') {
    ctx.push({ severity: 'error', message: `mode must be read-only or write, not "${m}" (step "${step.id}")`, pos: ctx.pos });
  }
}

/** The skill names a step lists in `skills:`, in order. */
export function skillNames(step: Step): string[] {
  return (step.attrs.skills ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

// Same rule as SKILL_NAME in server/src/skills.ts (core cannot import the server).
const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SKILLS_MAX = 5;

export function checkSkills(step: Step, ctx: ValidateCtx): void {
  const names = skillNames(step);
  if (names.length > SKILLS_MAX) {
    ctx.push({ severity: 'error', message: `skills: takes at most ${SKILLS_MAX} names, not ${names.length} (step "${step.id}")`, pos: ctx.pos });
  }
  for (const n of names) {
    if (!SKILL_NAME.test(n)) ctx.push({ severity: 'error', message: `skills: "${n}" is not a skill name (lower case letters, digits and dashes) (step "${step.id}")`, pos: ctx.pos });
  }
}

/** A step's policy: what its turn may do. A subagent's own session runs under the same one. */
export function policyOf(step: Step): Policy {
  const policy: Policy = { mode: step.attrs.mode === 'read-only' ? 'read-only' : 'write', guards: [], allowShell: true };
  for (const card of step.cards) CARDS.get(card.kind)?.policy?.(card, policy);
  return policy;
}

export function turnInstr(step: Step): Instr {
  return { op: 'TURN', step: step.id, policy: policyOf(step), src: step };
}
