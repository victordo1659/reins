// W2 B3a: the Add menu lists the served families (menuEntries), then "More" with the served kinds that no family menu holds.
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { KINDS, registerView, setKinds, viewOf } from '../src/canvasKinds.js';
import { familyOf, menuEntries } from '../src/families.js';
import { AddMenu } from '../src/AddMenu.js';
import { served } from './app-pack.js';

const html = () => renderToStaticMarkup(createElement(AddMenu, { at: { x: 10, y: 20 }, onPick: () => {}, onClose: () => {} }));
const labels = (h: string) => [...h.matchAll(/<button[^>]*>(?:<i>.*?<\/i>)?([^<]*)(?:<small>[^<]*<\/small>)?<\/button>/g)].map((m) => m[1]!);
const more = () => Object.values(KINDS).filter((v) => v.card && !menuEntries().some((e) => e.family === familyOf(v.kind)));

afterEach(() => setKinds(served().kinds));

describe('the Add menu', () => {
  it('lists menuEntries() in order, then More with the served kinds of no family menu', () => {
    const out = labels(html());
    const top = menuEntries().map((e) => e.label);
    expect(top.length).toBeGreaterThan(0);
    expect(out.slice(0, top.length)).toEqual(top);
    expect(out.slice(top.length)).toEqual(more().map((v) => v.card!.label));
    expect(more().length).toBeGreaterThan(0);
    expect(html()).toMatch(/<h4[^>]*>More<\/h4>/);
  });

  it('offers a family by the name of its default kind, as the hint says', () => {
    const h = html();
    for (const e of menuEntries()) {
      expect(h).toContain(`data-family="${e.family}"`);
      expect(h).toContain(e.hint);
    }
  });

  it('is a menu that opens on its first entry', () => {
    expect(html()).toMatch(/role="menu"[^>]*aria-label="Add a step"/);
    expect(html()).toContain('left:10px;top:20px');
  });

  it('a kind a served family does not hold shows under More once a mod brings it', () => {
    const off = registerView({ kind: 'beep', fields: [], line: ['beep'], card: { label: 'Beep', section: 'Flow' } });
    expect(labels(html())).toContain('Beep');
    expect(html()).not.toContain('data-untrusted');
    off();
  });

  it('a block of a mod that is not trusted yet says so on its menu entry', () => {
    const off = registerView({ kind: 'beep', fields: [], line: ['beep'], card: { label: 'Beep', section: 'Flow' }, trusted: false });
    expect(html()).toMatch(/<button[^>]*data-family="beep"[^>]*data-untrusted="true"[^>]*title="This block&#x27;s code is not trusted yet, so it will not run\."/);
    off();
  });

  it('a kind with a family menu is not under More a second time', () => {
    const top = new Set(menuEntries().map((e) => e.label));
    const out = labels(html());
    for (const l of top) expect(out.filter((x) => x === l)).toHaveLength(1);
    expect(viewOf(menuEntries()[0]!.family).kind).toBe(menuEntries()[0]!.family);
  });

  it('names no family label in its source', () => {
    const src = fs.readFileSync(new URL('../src/AddMenu.tsx', import.meta.url), 'utf8');
    const all = ['Ask AI', 'Run command', 'Check', 'At the same time', 'Playbook'];
    for (const l of all) expect(src, l).not.toContain(l);
    for (const e of menuEntries()) expect(src, e.label).not.toContain(e.label);
  });
});
