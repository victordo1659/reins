import { describe, expect, it } from 'vitest';
import { fillWords, firstSentence, toolWords, type WordSources } from '../src/tool-words.js';

const KEY = 'sk-test-0123456789abcdefghijklmnopqrstuv';
const hide = (s: string): string => s.split(KEY).join('[hidden]');

function sources(over: Partial<WordSources> = {}): WordSources {
  return { protocolWords: () => undefined, loopText: () => undefined, loopWords: () => undefined, ...over };
}

describe('toolWords sources', () => {
  it('protocol words win over loop text, loop text over generic', () => {
    const all = sources({ protocolWords: () => ({ Bash: 'Run a command: {command}' }), loopText: () => 'Loop text. More.' });
    expect(toolWords(all, 'p', 'Bash', { command: 'ls' }).text).toBe('Run a command: ls');
    const noProto = sources({ loopText: () => 'Loop text. More.' });
    expect(toolWords(noProto, 'p', 'Bash', { command: 'ls' }).text).toBe('Loop text: ls');
  });

  it('loop words fill in where the provider table has no entry, and the table still wins', () => {
    const src = sources({
      protocolWords: () => ({ Bash: 'Provider text: {command}' }),
      loopWords: (t) => ({ Read: 'Read the file {file_path}', Bash: 'Loop text: {command}' } as Record<string, string>)[t],
      loopText: () => 'Model-facing description. More.',
    });
    expect(toolWords(src, 'p', 'Read', { file_path: 'a.txt' }).text).toBe('Read the file a.txt');
    expect(toolWords(src, 'p', 'Bash', { command: 'ls' }).text).toBe('Provider text: ls');
  });

  it('generic words', () => {
    expect(toolWords(sources(), 'p', 'do_it', { x: 'v' }).text).toBe('Use the tool do_it: v');
    expect(toolWords(sources(), 'p', 'Grep', { pattern: 'abc' }).text).toBe('Use the tool Grep: abc');
  });
});

describe('a tool called through the loader (W64)', () => {
  it('reads as the tool itself', () => {
    const src = sources({ loopWords: (t) => ({ reins_call: 'Use {id}.', browser: 'Browser {action} {url}' } as Record<string, string>)[t] });
    expect(toolWords(src, 'p', 'reins_call', { id: 'tool:browser', input: { action: 'open', url: 'http://a.b' } }).text).toBe('Browser open http://a.b');
    expect(toolWords(src, 'p', 'reins_call', { id: 'tool:browser', input: { action: 'snapshot' } }).text).toBe('Browser snapshot');
    expect(toolWords(src, 'p', 'reins_call', { id: 'skill:x' }).text).toBe('Use skill:x.');
  });
});

describe('fillWords and firstSentence', () => {
  it('fills holes, empties a missing field, returns a bad template as is', () => {
    expect(fillWords('Run a command: {command}', { command: 'npm test' })).toBe('Run a command: npm test');
    expect(fillWords('Run a command: {command}', {})).toBe('Run a command: ');
    expect(fillWords('Run a {', { command: 'x' })).toBe('Run a {');
  });

  it('cuts at the first sentence and at max', () => {
    expect(firstSentence('Reads a file. Then more.')).toBe('Reads a file');
    expect(firstSentence('Line one\nline two')).toBe('Line one');
    expect(firstSentence('a'.repeat(300))).toBe('a'.repeat(120));
  });
});

describe('detail', () => {
  it('picks the field in order, else the first string', () => {
    expect(toolWords(sources(), 'p', 'T', { path: 'p', command: 'c' }).text).toBe('Use the tool T: c');
    expect(toolWords(sources(), 'p', 'T', { x: 'only' }).text).toBe('Use the tool T: only');
  });

  it('cuts at 120 and counts the rest', () => {
    const r = toolWords(sources(), 'p', 'T', { command: 'c'.repeat(300) });
    expect(r.more).toBe(180);
    expect(r.text).toBe(`Use the tool T: ${'c'.repeat(120)}`);
  });

  it('shows a hidden character', () => {
    expect(toolWords(sources(), 'p', 'T', { command: 'a\u202eb' }).text).toBe('Use the tool T: a<U+202E>b');
  });
});

describe('redact before cut', () => {
  const input = { command: `${'a'.repeat(110)}${KEY}` };
  it('hides a key that spans the cut', () => {
    const r = toolWords(sources(), 'p', 'T', input, { redact: hide });
    expect(r.text).toContain('[hidden]');
    expect(r.text).not.toContain(KEY.slice(0, 8));
    expect(toolWords(sources(), 'p', 'T', input).text).toContain(KEY.slice(0, 10));
  });

  it('does the same through fillWords', () => {
    const t = 'Run a command: {command}';
    expect(fillWords(t, input, hide)).toContain('[hidden]');
    expect(fillWords(t, input, hide)).not.toContain(KEY.slice(0, 8));
    expect(fillWords(t, input)).toContain(KEY.slice(0, 10));
  });

  it('matches a key that holds a hidden character', () => {
    const odd = `sk-\u202e-test-0123456789abcdefghijklmnop`;
    const r = toolWords(sources(), 'p', 'T', { command: `x ${odd}` }, { redact: (s) => s.split(odd).join('[hidden]') });
    expect(r.text).toBe('Use the tool T: x [hidden]');
  });
});
