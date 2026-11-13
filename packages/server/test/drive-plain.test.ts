import { describe, it, expect } from 'vitest';
import { askTool, type DriveIo, type Question } from '../src/drive.js';
import { toolWords } from '../src/tool-words.js';

function asked(words?: DriveIo['words'], redact?: (s: string) => string) {
  const questions: Question[] = [];
  const io: DriveIo = {
    ask: async (q) => { questions.push(q); return 'y'; },
    say: () => {}, write: () => {},
    ...(words ? { words } : {}), ...(redact ? { redact } : {}),
  };
  return { io, questions };
}

const bash = (command: string) => ({ tool: 'Bash', input: { command } });
const KEY = 'sk-live-' + 'k'.repeat(32);
const redact = (s: string) => s.split(KEY).join('[hidden]');

describe('askTool plain words', () => {
  it('sets plain from io.words and leaves the prompt as it is without words', async () => {
    const a = asked(() => ({ text: 'Run a command: npm test', more: 0 }));
    const b = asked();
    await askTool(a.io, bash('npm test'));
    await askTool(b.io, bash('npm test'));
    expect(a.questions[0]!.plain).toBe('Run a command: npm test');
    expect(a.questions[0]!.prompt).toBe(b.questions[0]!.prompt);
    expect('plain' in b.questions[0]!).toBe(false);
  });

  it('says how many characters the details hold when the words cut some', async () => {
    const a = asked(() => ({ text: 'Run a command: aaa', more: 180 }));
    await askTool(a.io, bash('a'.repeat(300)));
    expect(a.questions[0]!.plain).toBe('Run a command: aaa (180 more characters, see Details)');
    expect(a.questions[0]!.long).toBe(true);
  });

  it('points at Details when only the prompt line was cut', async () => {
    const a = asked(() => ({ text: 'Run a command: aaa', more: 0 }));
    await askTool(a.io, bash('a'.repeat(300)));
    expect(a.questions[0]!.plain).toBe('Run a command: aaa (see Details)');
    expect(a.questions[0]!.long).toBe(true);
  });

  it('hides a key that is in the words', async () => {
    const a = asked(() => ({ text: `Run a command: ${KEY}`, more: 0 }), redact);
    await askTool(a.io, bash('x'));
    expect(a.questions[0]!.plain).toBe('Run a command: [hidden]');
  });

  it('redacts before the cut: a key that spans character 120 leaves no part of itself', async () => {
    const command = 'a'.repeat(110) + KEY;
    const src = { protocolWords: () => ({ Bash: 'Run a command: {command}' }), loopText: () => undefined, loopWords: () => undefined, served: () => undefined };
    const a = asked((tool, input) => toolWords(src, 'p', tool, input, { redact }), redact);
    await askTool(a.io, bash(command));
    const plain = a.questions[0]!.plain!;
    expect(plain).toContain('[hidden]');
    expect(plain).not.toContain(KEY.slice(0, 8));
  });
});
