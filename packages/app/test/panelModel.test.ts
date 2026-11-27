import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Step } from '@reins/core';
import { PanelField } from '../src/BlockPanel.js';
import { KINDS } from '../src/canvasKinds.js';

// The dropdown draws open here, so the markup holds its entries (a closed one has only its button).
vi.mock('../src/Dropdown.js', async (orig) => {
  const m = await orig<typeof import('../src/Dropdown.js')>();
  return { ...m, Dropdown: (p: object) => createElement(m.Dropdown, { ...p, startOpen: true } as never) };
});

const step = { id: 'subagent-1', kind: 'subagent', attrs: {}, cards: [], links: [] } as Step;
const models = [{ id: 'm1', label: 'Model One' }];
const efforts = [{ id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }];
const html = (f: (typeof KINDS)['model']['fields'][number]) =>
  renderToStaticMarkup(createElement(PanelField, { f, step, ids: [], models, sessionModel: { id: 'm1', label: 'Model One' }, efforts, sessionEffort: { id: 'medium', label: 'Medium' }, rev: 0, onCommit: () => {} }));

// what the open list holds, in order: "*" marks the chosen one, then value=words
const entries = (h: string) => [...h.matchAll(/aria-selected="(true|false)"[^>]*data-value="([^"]*)"[^>]*><span>([^<]*)<\/span>/g)].map((m) => `${m[1] === 'true' ? '*' : ''}${m[2]}=${m[3]}`);

describe("the panel's Model picker", () => {
  it("shows the session's model by name when the field inherits it", () => {
    const f = KINDS.subagent.fields.find((x) => x.key === 'model')!;
    expect(entries(html(f))).toEqual(['*=Model One', 'm1=Model One', '__other__=Other model...']);
    expect(html(f)).not.toContain('Pick a model');
    expect(html(f)).not.toContain('(the session');
  });
  it("the Reasoning field lists the provider's levels and shows the session's by name when blank", () => {
    const f = KINDS.subagent.fields.find((x) => x.key === 'reasoning')!;
    expect(entries(html(f))).toEqual(['*=Medium', 'medium=Medium', 'high=High']);
    expect(html(f)).not.toContain('Model One');
  });
  it('asks to pick a model without it', () => {
    expect(entries(html(KINDS.model.fields[0]!))).toEqual(['*=Pick a model', 'm1=Model One', '__other__=Other model...']);
    expect(html(KINDS.model.fields[0]!)).toContain('aria-disabled="true"');
  });
});
