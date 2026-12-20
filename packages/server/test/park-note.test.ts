// W48 T3: the park note is plain data from a log: no engine, no network.
import { describe, it, expect } from 'vitest';
import { noteOf } from '../src/park/note.js';
import type { LogRow } from '../src/store.js';

let seq = 0;
const row = (type: string, data: unknown, runId?: string): LogRow => ({ sessionId: 's1', seq: ++seq, ts: seq, type, data, ...(runId ? { runId } : {}) });
const eng = (data: Record<string, unknown>, runId?: string) => row('engine', data, runId);
const redact = (s: string) => s.replaceAll('sk-secret-123', '***');

describe('noteOf', () => {
  it('says what was doing, done, next and running, with exact strings', () => {
    const rows = [
      row('message', { role: 'user', text: 'old ask' }),
      row('message', { role: 'user', text: 'Fix the login bug\nsecond line' }),
      eng({ type: 'tool_call', tool: 'Write', input: { file_path: 'a.ts' }, id: 'c1' }),
      eng({ type: 'tool_result', tool: 'Write', output: 'ok', id: 'c1' }),
      eng({ type: 'tool_call', tool: 'Bash', input: { command: 'npm test' }, id: 'c2' }),
      eng({ type: 'tool_result', tool: 'Bash', output: { exit: 1 }, id: 'c2' }),
      eng({ type: 'tool_call', tool: 'Bash', input: { command: 'curl -H sk-secret-123 x' }, id: 'c3' }),
      eng({ type: 'tool_result', tool: 'Bash', output: { exit: 0 }, id: 'c3' }),
      eng({ type: 'text', text: 'Looking at it.\nNext I will run the build.' }),
      eng({ type: 'tool_call', tool: 'Bash', input: { command: 'npm run build' }, id: 'c4' }),
      row('bg_started', { bg: 'b1', kind: 'shell', name: 'dev', command: 'npm run dev', cwd: '/x' }),
    ];
    expect(noteOf(rows, { title: 'Login', cwd: '/x' }, redact)).toEqual({
      doing: 'Fix the login bug',
      done: 'Wrote a.ts. Ran "npm test" (exit 1). Ran "curl -H *** x" (exit 0).',
      next: 'Next I will run the build.',
      running: 'Bash: npm run build. Background dev: npm run dev.',
    });
  });

  it('names the open run and its step, and caps each string at 300 characters', () => {
    const rows = [
      row('message', { role: 'user', text: 'x'.repeat(500) }),
      row('run_started', {}, 'r1'),
      row('step_started', { step: 'build' }, 'r1'),
    ];
    const n = noteOf(rows, { title: 't', cwd: '/x' }, redact);
    expect(n.doing).toHaveLength(300);
    expect(n.running).toBe('Run r1 at step build.');
    expect(n.next).toBe('Step build.');
  });
});
