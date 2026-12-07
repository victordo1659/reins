// W31 T2: the Playbooks list shows a small "runs steps" tag after the name of a skill folder playbook, and only there.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WorkflowName } from '../src/TextTab.js';

const html = (w: object) => renderToStaticMarkup(createElement(WorkflowName, { w: { path: '/p/x.reins.md', name: 'x', scope: 'user', diagnostics: [], ...w } }));

describe('WorkflowName', () => {
  it('a skill folder playbook has the runs steps tag after its name', () => {
    const out = html({ name: 'csv-report', skill: true });
    expect(out).toContain('csv-report');
    expect(out).toMatch(/csv-report<\/span><small class="hint"> runs steps<\/small>/);
  });

  it('a plain playbook has no tag, and an error still shows its dot', () => {
    expect(html({})).not.toContain('runs steps');
    expect(html({ diagnostics: [{ severity: 'error', message: 'x' }] })).toContain('class="bad"');
  });
});
