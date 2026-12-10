// W34 O3b (spec D8): a draft's preview names each step's role, its why, and the model the role maps to now with its input price.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseWorkflow, type RunSnapshot } from '@reins/core';
import { createDrafts, type RoleStep } from '../src/drafts.js';
import type { GrowthMemory } from '../src/growth-types.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const WF = '---\nreins: 1\nname: sample\ntask: Add CSV export\nbudget: { turns: 10, minutes: 10 }\n---\n\n'
  + '## subagent design\nrole: plan\n> Design it.\n\n## subagent build\nrole: build\n> Build it.\n\n## phase check\n> Check it.\n';

let tmp: string;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-drafts-roles-')); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

async function previewOf(roleView?: Parameters<typeof createDrafts>[0]['roleView']): Promise<RoleStep[]> {
  const store = openStore(':memory:');
  const A = path.join(tmp, 'a');
  fs.mkdirSync(A, { recursive: true });
  const d = createDrafts({ store, home: path.join(tmp, 'home'), memory: { on: () => true, storeOf: async () => 'k' } as unknown as GrowthMemory, openCwds: () => [A], ...(roleView ? { roleView } : {}) });
  store.createSession({ id: 's1', cwd: A, engine: 'x' });
  store.createRun({ id: 'r1', workflowPath: path.join(tmp, 'r1.reins.md'), cwd: A });
  store.saveSnapshot('r1', { workflow: parseWorkflow(WF).workflow!, status: 'done', commandResults: [], events: [] } as unknown as RunSnapshot);
  store.appendLog('s1', { type: 'receipt', runId: 'r1', data: { workflow: 'sample', status: 'done', totalTurns: 1, totalTimeMs: 1, totalCostUsd: 0, unpricedTurns: 0 } });
  const made = await d.fromRun({ sessionId: 's1', cwd: A, runId: 'r1' });
  const id = (made as { draft: { id: string } }).draft.id;
  return ((await d.get(id, A)) as { preview: { steps: RoleStep[] } }).preview.steps;
}

describe('draft steps with roles', () => {
  it('a step with role: carries its role and the mapped model with its price', async () => {
    const steps = await previewOf((role) => (role === 'plan' ? { model: 'claude-sub:opus', label: 'Plan', inputPrice: 15 } : undefined));
    const design = steps[0]!; 
    expect(design).toMatchObject({ role: 'plan', model: { model: 'claude-sub:opus', label: 'Plan', inputPrice: 15 } });
  });
  it('a role with no model carries the role only, and a step with no role carries none', async () => {
    const steps = await previewOf((role) => (role === 'plan' ? { model: 'm', label: 'Plan' } : undefined));
    const build = steps[1]!;
    expect(build.role).toBe('build');
    expect('model' in build).toBe(false);
    expect('role' in steps[2]!).toBe(false);
  });
  it('an empty map (no roleView) is today: no step carries a role model', async () => {
    const steps = await previewOf();
    expect(steps.some((s) => 'model' in s)).toBe(false);
  });
});
