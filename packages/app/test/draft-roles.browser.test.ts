import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/api.js', () => ({ get: vi.fn(() => new Promise(() => {})), put: vi.fn(), post: vi.fn(), ApiError: class extends Error {} }));

const { StepRole, priceLine } = await import('../src/DraftPlaybook.js');
const { taskNote } = await import('../src/ParallelGroup.js');
const { PanelField } = await import('../src/BlockPanel.js');
import type { Step } from '@reins/core';

const opus = { model: 'claude-opus-5-5', label: 'Opus', inputPrice: 5 };

describe('the draft card steps', () => {
  it('shows role -> model and the why', () => {
    const out = renderToStaticMarkup(createElement(StepRole, { step: { role: 'plan', model: opus, why: 'hard core parser' } }));
    expect(out).toContain('plan -&gt; claude-opus-5-5');
    expect(out).toContain('(why: hard core parser)');
  });

  it("says chat's model when the role has no model, and nothing for a step with no role", () => {
    expect(renderToStaticMarkup(createElement(StepRole, { step: { role: 'plan' } }))).toContain("plan -&gt; chat&#x27;s model");
    expect(renderToStaticMarkup(createElement(StepRole, { step: {} }))).toBe('');
  });

  it('one price line per model; none with no map', () => {
    expect(priceLine([{ role: 'plan', model: opus }, { role: 'review', model: opus }, { role: 'build', model: { model: 'claude-sonnet-5-5', label: 'S', inputPrice: 3 } }]))
      .toBe('Input price per million tokens: claude-opus-5-5 $5, claude-sonnet-5-5 $3.');
    expect(priceLine([{ role: 'plan' }, {}])).toBe('');
  });
});

describe('the step panel and the task rows', () => {
  it('a subagent step gets a role picker', () => {
    const step = { id: 'a', kind: 'subagent', attrs: { role: 'plan' }, cards: [], links: [] } as unknown as Step;
    const out = renderToStaticMarkup(createElement(PanelField, { f: { key: 'role', label: 'Role', input: 'role', inherits: true }, step, ids: [], models: [], efforts: [], rev: 0, onCommit: () => {} }));
    expect(out).toContain('aria-label="Role"');
    expect(out).toContain('data-value="plan"');
  });

  it('a task row names role, model and why', () => {
    expect(taskNote({ role: 'build', model: 'claude-sonnet-5-5', effort: 'medium' })).toBe('build: claude-sonnet-5-5, medium');
    expect(taskNote({ role: 'plan', model: 'claude-opus-5-5', why: 'hard core parser' })).toBe('plan: claude-opus-5-5 (why: hard core parser)');
    expect(taskNote({})).toBe('');
  });
});
