// W6 V1c (plan section 8, V1d): two lean calls through the real extraction path with the same fixed mini batch, to measure what they cost and to check that the
// two sentences that only describe things are not kept by the real model. Skips unless REINS_LIVE_CLAUDE=1: it spends the owner's money (about $0.02) and needs a
// logged-in `claude` on PATH (or REINS_CLAUDE_BIN). Writes spike/tmp/w6-cost.json. Never part of a gate.
// What this file cannot record: the init line of the raw stream (mcp_servers, plugins, tools, hooks) and the token counts of `usage`. The engine hands the host a
// TurnResult and typed events, not the raw lines, and the engine file is not part of this task. Those were measured by hand at wave 0 (plan section 8, P2 and P3).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import type { TurnResult } from '@reins/core';
import { claudeEngine } from '../src/mods/claude-code-cli/engine.js';
import { findClaude } from '../src/mods/claude-code-cli/find.js';
import { clean, cheapestModel, lowestEffort, promptOf, verifyTake, type Candidate, type ExtractMod } from '../src/extract.js';

const live = process.env.REINS_LIVE_CLAUDE === '1';
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const OUT = path.join(ROOT, 'spike', 'tmp', 'w6-cost.json');
const MODS = fileURLToPath(new URL('../src/mods/', import.meta.url));
const MIXED = fileURLToPath(new URL('./fixtures/auto-messages-mixed.json', import.meta.url));
// The product's own lookup (findClaude), not a bare 'claude': on Windows a bare name can resolve to another, older claude.exe on PATH.
const BIN = process.env.REINS_CLAUDE_BIN ?? findClaude(process.env)?.path ?? 'claude';
const MAX_USD_CALL = 0.02;
const MAX_MS_CALL = 30_000;
const MAX_CHARS = 2_000;
const BATCH = ['always use two decimals', 'đừng sửa file test', 'the test always fails', 'làm luôn đi'];
const DESCRIPTIONS = ['the test always fails', 'làm luôn đi'];

const json = (file: string) => JSON.parse(fs.readFileSync(path.join(MODS, file), 'utf8')) as Record<string, any>;

describe.skipIf(!live)('W6 live cost of two lean extraction calls', () => {
  it('both calls stay under the cap, and a description of what happens is not kept', async () => {
    const provider = json('claude-code/mod.json');
    const extract = json('extract-default/mod.json');
    const mod: ExtractMod = {
      id: String(extract.id ?? 'extract-default'), generation: 0, prompt: fs.readFileSync(path.join(MODS, 'extract-default', String(extract.prompt)), 'utf8'),
      hints: extract.hints ?? [], refuse: extract.refuse ?? [], danger: extract.danger ?? [], maxItems: extract.maxItems ?? 5,
    };
    const messages = BATCH.flatMap((text, i) => { const t = clean(text, MAX_CHARS); return t === undefined ? [] : [{ seq: i + 1, text: t }]; });
    const prompt = promptOf(mod.prompt, { messages, rules: [], hints: mod.hints, max: mod.maxItems });
    const model = cheapestModel(provider as Parameters<typeof cheapestModel>[0]);
    const effort = lowestEffort(provider as Parameters<typeof lowestEffort>[0]);
    const lean = provider.lean as NonNullable<Parameters<typeof claudeEngine>[0]['lean']>;
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-cost-'));

    const calls: Array<Record<string, unknown>> = [];
    for (const which of ['cold', 'warm'] as const) {
      const started = Date.now();
      const engine = claudeEngine({ bin: BIN, lean, model, ...(effort ? { effort } : {}), onApprove: async () => ({ behavior: 'deny', message: 'No tools here.' }), onLive: () => {} });
      const es = await engine.open({ cwd: home, readOnly: true, policy: () => ({ mode: 'read-only', guards: [], allowShell: false }), maxUsd: MAX_USD_CALL, lean: true });
      let r: TurnResult | undefined;
      let thrown: string | undefined;
      try { r = await es.turn(prompt); } catch (e) { thrown = e instanceof Error ? e.message : String(e); } finally { await es.close().catch(() => undefined); }
      const ms = Date.now() - started;
      const kept: Candidate[] = r && !r.isError ? verifyTake(r.text, { messages, ruleIds: [], max: mod.maxItems, refuse: mod.refuse, danger: mod.danger, has: () => false }).kept : [];
      calls.push({
        which, model, effort, ms, cost: r?.cost, unknownCost: r?.unknownCost, isError: r?.isError ?? true,
        ...(r?.isError || thrown ? { result: r?.text ?? thrown } : {}), reply: r?.text, kept,
        events: (r?.events ?? []).map((e) => e.type),
      });
    }
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), bin: BIN, batch: BATCH, calls, mixedFixture: fs.existsSync(MIXED) ? 'present, not scored here' : 'absent' }, null, 1));

    for (const c of calls) {
      expect(c.isError, JSON.stringify(c)).toBe(false);
      expect(c.cost as number).toBeLessThan(MAX_USD_CALL);
      expect(c.ms as number).toBeLessThan(MAX_MS_CALL);
      const quotes = (c.kept as Candidate[]).map((k) => k.quote);
      for (const d of DESCRIPTIONS) expect(quotes, `${d} must not be kept`).not.toContain(d);
    }
  }, 120_000);
});
