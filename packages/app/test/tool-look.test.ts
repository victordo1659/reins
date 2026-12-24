import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { QuestionCard } from '../src/QuestionCard.js';
import { paint, paintLines } from '../src/paint.js';
import { editLines, inputText } from '../src/toolLook.js';

const ask = (over: object) => renderToStaticMarkup(createElement(QuestionCard, {
  row: { sessionId: 's', seq: 1, ts: 1, type: 'question', data: { id: 'q', kind: 'tool', prompt: '? Allow Bash', ...over } }, sess: { answers: {}, closed: {} } as never, answer: async () => {},
}));

describe('what a tool is asked to do reads as it was written', () => {
  it('a command keeps its lines, and a hidden character shows', () => {
    expect(inputText({ command: 'a\n  b\u202E', description: 'x' })).toBe('a\n  b<U+202E>\n\n{\n  "description": "x"\n}');   // on some tools it is an input that runs: never left out
    expect(inputText({ command: 'a', timeout: 5 })).toBe('a\n\n{\n  "timeout": 5\n}');
    expect(inputText({ name: 'ship', text: '# Ship\n- run' })).toBe('{\n  "name": "ship"\n}\n\ntext:\n# Ship\n- run');
    expect(inputText({})).toBe('{}');
    expect(inputText({ path: 'a' })).toBe('{\n  "path": "a"\n}');
  });
  it('a long command stands once, whole, in open Details', () => {
    const command = `echo one\n${'echo two\n'.repeat(60)}rm -rf last`;
    const html = ask({ plain: 'Run a command: echo one\\necho two (300 more characters, see Details)', long: true, detail: JSON.stringify({ command }) });
    expect(html).toContain('<div class="qprompt">Run a command:</div>');
    expect(html).toContain('<details class="qdetails" open="">');
    expect(html).toContain('echo two\nrm -rf last</pre>');
  });
  it('an edit shows its lines on the card, before any click', () => {
    const html = ask({ plain: 'Change the file a.ts', detail: JSON.stringify({ file_path: 'a.ts', old_string: 'x\nold\ny', new_string: 'x\nnew\ny' }) });
    expect(html).toContain('<div class="dl del">- old</div><div class="dl add">+ new</div>');
  });
});

describe('editLines', () => {
  it('counts only what changed; the shared start and end are context', () => {
    const e = editLines({ old_string: 'a\nb\nc', new_string: 'a\nB\nB2\nc' })!;
    expect([e.add, e.del, e.lines.map((l) => l.text)]).toEqual([2, 1, ['  a', '- b', '+ B', '+ B2', '  c']]);
    expect(editLines({ old_string: 'a', new_string: 'a\na' })).toMatchObject({ add: 1, del: 0 });
    expect(editLines({ old_string: 'a', new_string: '' })).toMatchObject({ add: 0, del: 1 });
    expect(editLines({ command: 'ls' })).toBeUndefined();
    const said = (i: object) => editLines(i)!.lines.filter((l) => l.cls === 'hunk').map((l) => l.text);
    expect(said({ old_string: 'a', new_string: 'b' })).toEqual([]);
    expect(said({ old_string: 'a', new_string: 'b', replace_all: true })).toEqual(['Every match in the file is replaced:']);
    expect(said({ old_string: 'a\n', new_string: 'a' })).toEqual(['The line break at the end is removed.']);
  });
});

describe('paint', () => {
  it('escapes the code it colours; a language it does not know is left to the plain block', () => {
    expect(paint('const a = "<img onerror=x>";', 'js')).toBe('<span class="hljs-keyword">const</span> a = <span class="hljs-string">&quot;&lt;img onerror=x&gt;&quot;</span>;');
    expect(paint('x', 'no-such-language')).toBeUndefined();
  });
  it('by line: a comment over two lines is closed and opened again, so each line stands alone', () => {
    expect(paintLines('/* a\nb */\nx', 'js')).toEqual(['<span class="hljs-comment">/* a</span>', '<span class="hljs-comment">b */</span>', 'x']);
  });
});
