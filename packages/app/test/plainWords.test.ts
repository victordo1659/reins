import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { Activity } from '../src/Activity.js';
import { Rail } from '../src/Rail.js';
import { QuestionCard } from '../src/QuestionCard.js';
import { toolGroupWords, workingWords } from '../src/feed.js';
import { renderRow } from '../src/rows.js';
import { initial, reduce, type Sess, type State } from '../src/state.js';
import { whereOf, type AgentRow } from '../src/agents.js';

let seq = 0;
const row = (type: string, data: unknown = {}): LogRow => ({ sessionId: 's', seq: ++seq, ts: 1, type, data });
const sess = reduce(initial(), row('note'), 0).sessions.s!;
const tool = (plain: string | undefined, name = 'Bash') => row('engine', { type: 'tool_call', tool: name, input: { command: 'npm test' }, ...(plain === undefined ? {} : { plain }) });

const draw = (q: object) => renderToStaticMarkup(createElement(QuestionCard, { row: row('question', q), sess, answer: async () => {} }));
const ask = { id: 'q1', kind: 'tool', prompt: '? Allow Bash: npm test  [y / n <reason>]', detail: '{"command":"npm test"}' };

describe('the question card in plain words', () => {
  it('headlines the plain line and keeps only the JSON inside a closed Details (no terminal prompt, no key hint)', () => {
    const html = draw({ ...ask, plain: 'Run a command: npm test' });
    expect(html).toContain('Run a command: npm test');
    expect(html).toMatch(/<details[^>]*><summary>Details<\/summary>/);
    expect(html).not.toMatch(/<details[^>]*open/);
    const inside = html.split('<summary>Details</summary>')[1]!;
    expect(inside).toContain('&quot;command&quot;');
    expect(html).not.toContain('Allow Bash');
    expect(html).not.toContain('[y / n');
  });
  it('a plain question with no JSON has no Details to open', () => {
    expect(draw({ id: 'q1', kind: 'tool', prompt: '? Allow Bash: x  [y / n <reason>]', plain: 'Run a command: x' })).not.toContain('Details');
  });
  it('an answered tool question says what the user did, not the typed key', () => {
    const line = (answers: Record<string, string>, extra: object = {}) => renderToStaticMarkup(createElement(QuestionCard, { row: row('question', { ...ask, ...extra }), sess: { ...sess, answers }, answer: async () => {} })).replace(/<[^>]+>/g, '');
    expect(line({ q1: 'y' })).toBe('you allowed it');
    expect(line({ q1: 'n' })).toBe('you said no');
    expect(line({ q1: 'n no way' })).toBe('you said no: no way');
    expect(line({ q1: 'y' }, { title: 'Subagent research' })).toBe('Subagent research · you allowed it');
    expect(line({ q1: 'approve' }, { kind: 'gate' })).toBe('gate · answered: approve');   // pair: another kind keeps its words
  });
  it('opens the Details when the question is long (pair)', () => {
    expect(draw({ ...ask, plain: 'Run a command: npm test (see Details)', long: true })).toMatch(/<details[^>]*open=""/);
  });
  it('is the old card byte for byte without a plain line (pair)', () => {
    const html = draw(ask);
    expect(html).not.toContain('Details');
    expect(html).toContain('<pre class="qdetail">');
  });
});

describe('tool words in the feed', () => {
  it('a group names the first two plain lines cut at the colon', () => {
    const rows = [tool("Search this project's memory: x", 'q'), tool('Run a command: npm test')];
    expect(toolGroupWords(rows)).toBe("Ran 2 tools: Search this project's memory, Run a command");
  });
  it('a line that ends in a period loses it inside the list (no ".," between names)', () => {
    expect(toolGroupWords([tool('Load the skill release-notes.'), tool('Run a command: git log')])).toBe('Ran 2 tools: Load the skill release-notes, Run a command');
  });
  it('a Windows path in a line is not cut at its drive colon (pair: the words colon still cuts)', () => {
    const rows = [tool('Change the file C:\\Users\\a\\b.js'), tool('Run a command: npm test')];
    expect(toolGroupWords(rows)).toBe('Ran 2 tools: Change the file C:\\Users\\a\\b.js, Run a command');
  });
  it('a group with no plain lines says only the count (pair)', () => {
    expect(toolGroupWords([tool(undefined), tool(undefined)])).toBe('Ran 2 tools');
  });
  it('a bead shows the plain line, the tool name in its title, the JSON behind Details', () => {
    const html = renderToStaticMarkup(renderRow({ ...tool('Change the file a.ts', 'Edit'), seq: 7 }, { sess, act: { answer: async () => {}, resume: () => {} } }) as never);
    expect(html).toContain('<summary title="Edit">');   // the tool name sits in the title, not in bold
    expect(html).not.toContain('<b>');
    expect(html).toContain('Change the file a.ts');
    expect(html).not.toContain('class="arg"');   // the plain line already says the path
  });
  it('a bead with no plain line has no extra text (pair)', () => {
    const html = renderToStaticMarkup(renderRow({ ...tool(undefined, 'Edit'), seq: 8 }, { sess, act: { answer: async () => {}, resume: () => {} } }) as never);
    expect(html).toContain('<b>Edit</b>');
    expect(html).not.toContain('sx-plain');
    expect(html).toContain('class="arg"');
  });
  it('a delivered note and an unknown engine row use plain words', () => {
    const at = (type: string, data: object) => renderToStaticMarkup(renderRow({ ...row('engine', { type, ...data }), seq: 5 }, { sess, act: { answer: async () => {}, resume: () => {} } }) as never);
    expect(at('card_delivered', { channel: 'mid-turn' })).toContain('Your note reached the agent while it worked');
    expect(at('card_delivered', { channel: 'next-turn' })).toContain('Your note reached the agent at the next reply');
    expect(at('zz_new', { a: 1 })).toContain('Something the agent did that Reins cannot show yet');
    expect(renderToStaticMarkup(renderRow(row('closed'), { sess, act: { answer: async () => {}, resume: () => {} } }) as never)).toContain('Chat archived. A new message opens it again.');
  });
  it('the working line says Checking while a check runs, and nothing otherwise (pair)', () => {
    expect(workingWords([row('note'), row('check_started', { command: 'npm test' })])).toBe('Checking: npm test');
    expect(workingWords([row('check_started', { command: 'npm test' }), row('note')])).toBeUndefined();
    expect(workingWords([])).toBeUndefined();
  });
});

describe('chat words in the rails', () => {
  const sessOf = (id: string): Sess => ({ id, cwd: '/shop', status: 'idle', rows: [], lastSeq: 1, lastTs: 1, cost: 0, open: [], answers: {}, closed: {}, detached: [], calls: {}, queue: [], explicitTitle: 't' });
  const props = { state: { sessions: {} } as State, selected: null, onSelect: () => {}, onNew: () => {}, onPlus: () => {}, onRename: () => {}, pathBox: null };
  it('the activity bar shows a word under each icon, and keeps its other labels', () => {
    const html = renderToStaticMarkup(createElement(Activity, { side: 'sessions', settings: false, needs: false, theme: 'dark', onSide: () => {}, onSettings: () => {}, onMarketplace: () => {}, onTheme: () => {} }));
    for (const w of ['Chats', 'Playbooks', 'Agents', 'Memory', 'Mods', 'Settings']) expect(html).toMatch(new RegExp(`class="ilabel"[^>]*>${w}<`));
    expect(html).toContain('aria-label="Views"');
    expect(html).toContain('aria-label="Settings"');
    expect(html).toContain('aria-label="Chats"');
  });
  it('the rail says chat', () => {
    const empty = renderToStaticMarkup(createElement(Rail, props));
    expect(empty).toContain('aria-label="Chats"');
    expect(empty).toContain('aria-label="New chat"');
    expect(empty).toContain('No chats yet. New chat, or Ctrl+O');
    expect(empty).not.toContain('ession');
    const some = renderToStaticMarkup(createElement(Rail, { ...props, state: { sessions: { a: sessOf('a') } } as State }));
    expect(some).toContain('aria-label="New chat in shop"');
  });
});

describe('agent words', () => {
  const r = (o: Partial<AgentRow>) => ({ role: 'session', project: '/w/reins', branch: '', playbook: '', ...o }) as AgentRow;
  it('a task row says branch before the name', () => {
    expect(whereOf(r({ role: 'task', branch: 'par/core' }))).toBe('branch par/core');
  });
  it('a chat row says branch too, and only when there is one (pair)', () => {
    expect(whereOf(r({ branch: 'master' }))).toBe('reins · branch master');
    expect(whereOf(r({}))).toBe('reins');
  });
  it('the reasoning row says how the AI reasoned', () => {
    const think = { ...row('engine', { type: 'thinking', tokens: 210, text: 'x' }), seq: 99 };
    const html = renderToStaticMarkup(renderRow(think, { sess, act: { answer: async () => {}, resume: () => {} }, thinking: { heads: new Set([99]) } }) as never);
    expect(html).toContain('<summary title="about 210 tokens">How the AI reasoned</summary>');
  });
});

// T12 guard: no on-screen "chat" as session, "Marketplace", "add-on", "engine" or "fence". Reads the TSX with the TypeScript parser, so a template string is checked too.
describe('no old words on screen', () => {
  const BAD = /\b(sessions?|marketplace|add-ons?|engine|fence)\b/i;
  // exact text that may keep a banned word, each with its reason
  const ALLOW: Record<string, string> = {};
  const here = path.dirname(fileURLToPath(import.meta.url));
  const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? files(path.join(dir, d.name)) : d.name.endsWith('.tsx') ? [path.join(dir, d.name)] : []);
  const textOf = (n: ts.Node): string | undefined => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text : ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map((s) => '${}' + s.literal.text).join('') : undefined;
  const ATTRS = new Set(['title', 'aria-label', 'placeholder', 'label']);
  it('has none in JSX text, titles, labels, placeholders or say()', () => {
    const hits: string[] = [];
    for (const file of files(path.join(here, '../src'))) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const check = (n: ts.Node, text: string | undefined) => {
        if (text === undefined || !BAD.test(text) || text in ALLOW) return;
        hits.push(`${path.basename(file)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${JSON.stringify(text.trim())}`);
      };
      const walk = (n: ts.Node) => {
        if (ts.isJsxText(n)) check(n, n.text);
        else if (ts.isJsxExpression(n) && n.expression && ts.isJsxElement(n.parent)) check(n, textOf(n.expression));
        else if (ts.isJsxAttribute(n) && ATTRS.has(n.name.getText()) && n.initializer) check(n, ts.isJsxExpression(n.initializer) ? n.initializer.expression && textOf(n.initializer.expression) : textOf(n.initializer));
        else if (ts.isCallExpression(n) && n.expression.getText() === 'say' && n.arguments[0]) check(n, textOf(n.arguments[0]));
        ts.forEachChild(n, walk);
      };
      walk(sf);
    }
    expect(hits).toEqual([]);
  });
});