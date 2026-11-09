// W5 A6: a chat saved as the text of a playbook draft (spec 9.1, 13).
import { describe, expect, it } from 'vitest';
import { parseWorkflow, validate, type Workflow } from '@reins/core';
import { chatDefaults, chatDraftText } from '../src/chat-draft.js';
import { usePack } from './pack-helper.js';

usePack();

const parse = (text: string): Workflow => {
  const r = parseWorkflow(text);
  expect(r.workflow).toBeDefined();
  return r.workflow!;
};
const errors = (text: string): string[] => {
  const r = parseWorkflow(text);
  const diagnostics = [...r.diagnostics, ...(r.workflow ? validate(r.workflow) : [])];
  return diagnostics.filter((d) => d.severity === 'error').map((d) => d.message);
};
const messages = [
  { seq: 3, text: 'Add a CSV export' },
  { seq: 7, text: 'Now test it' },
];

describe('chatDraftText', () => {
  it('parses and validates with no error, one step per kept message, with the test line', () => {
    const text = chatDraftText({ messages, keep: ['3', '7'], name: 'csv', task: 'Add a CSV export', test: 'npm test' });
    expect(errors(text)).toEqual([]);
    const w = parse(text);
    expect(w.name).toBe('csv');
    expect(w.task).toBe('Add a CSV export');
    expect(w.steps.map((s) => s.prompt?.trim())).toEqual(['Add a CSV export', 'Now test it']);
    expect(text).toMatch(/^test: "npm test"$/m);
  });

  it('without a test there is no test line', () => {
    const text = chatDraftText({ messages, keep: ['3', '7'], name: 'csv', task: 'Add a CSV export' });
    expect(errors(text)).toEqual([]);
    expect(text).not.toMatch(/^test:/m);
    expect(text).toMatch(/^task: "Add a CSV export"$/m);
  });

  it('keep takes only the listed messages', () => {
    const text = chatDraftText({ messages, keep: ['7'], name: 'csv', task: 'Add a CSV export' });
    expect(errors(text)).toEqual([]);
    const w = parse(text);
    expect(w.steps.map((s) => s.prompt?.trim())).toEqual(['Now test it']);
  });

  it('a message holding a rule line and a heading stays inside its step', () => {
    const text = chatDraftText({ messages: [{ seq: 1, text: 'Plan:\n---\n## phase x\nFinished' }], keep: ['1'], name: 'p', task: 'Plan' });
    expect(errors(text)).toEqual([]);
    const w = parse(text);
    expect(w.steps).toHaveLength(1);
    expect(w.steps[0]!.prompt).toContain('## phase x');
    expect(w.steps[0]!.prompt).toContain('---');
  });
});

describe('chatDefaults', () => {
  it('task is the first line of the first message, the name its slug, keep every seq as a string', () => {
    const d = chatDefaults([{ seq: 3, text: 'Add a CSV export\nwith headers' }, { seq: 7, text: 'Now test it' }]);
    expect(d).toEqual({ name: 'add-a-csv-export', task: 'Add a CSV export', keep: ['3', '7'] });
  });

  it('a slash message is skipped for the task and for keep', () => {
    const d = chatDefaults([{ seq: 2, text: '/help' }, { seq: 3, text: 'Add a CSV export' }]);
    expect(d).toEqual({ name: 'add-a-csv-export', task: 'Add a CSV export', keep: ['3'] });
  });

  it('a task cut to 200 characters', () => {
    const d = chatDefaults([{ seq: 1, text: 'a'.repeat(300) }]);
    expect(d.task).toHaveLength(200);
  });

  it('a task of only symbols gives an empty name', () => {
    expect(chatDefaults([{ seq: 1, text: '!!! ???' }]).name).toBe('');
  });
});
