import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// The header's pickers, without a browser: the real Chat renders on the server, a stand-in picker keeps the props Chat gave each one, and `post` is a spy.
const seen: Record<string, any> = {};
const post = vi.fn(() => Promise.resolve());
vi.mock('../src/OptionPicker.js', () => ({ OptionPicker: (p: any) => { seen[p.label] = p; return null; } }));
vi.mock('../src/api.js', async (original) => ({ ...(await original<object>()), post }));

const { Chat } = await import('../src/Chat.js');
const { typedModel } = await import('../src/usage.js');
const { Rail } = await import('../src/Rail.js');

const providers = [
  { id: 'alpha', label: 'Alpha', defaultModel: 'a1', defaultEffort: 'low', efforts: [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High' }], models: [{ id: 'a1', label: 'A One', window: 1000 }, { id: 'a2', label: 'A Two' }] },
  { id: 'beta', label: 'Beta', defaultModel: 'b1', defaultEffort: '', efforts: [], models: [{ id: 'b1', label: 'B One', window: 64000 }] },
  { id: 'gamma', label: 'Gamma', defaultModel: 'g1', defaultEffort: '', efforts: [], models: [{ id: 'g1', label: 'G One' }] },
];
const sess = (more: object = {}) => ({
  id: 's1', cwd: 'D:\\p', status: 'idle', rows: [], lastSeq: 0, lastTs: 0, cost: 0, open: [], answers: {}, closed: {}, detached: [], calls: {}, queue: [],
  engine: 'alpha', model: 'a1', effort: 'low', installed: ['alpha', 'beta'], ...more,
}) as any;
const render = (s: any, extra: object = {}) => renderToStaticMarkup(createElement(Chat, {
  sess: s, providers, takeRefill: (text: string) => ({ text }), tab: 'chat', onTab: () => {}, onRename: () => {}, onState: () => {}, onDirty: () => {}, onError: () => {}, ...extra,
}));

beforeEach(() => { post.mockClear(); for (const k of Object.keys(seen)) delete seen[k]; });

describe('the Reasoning picker', () => {
  it('posts to this session, not to the site root (F6)', () => {
    render(sess());
    seen.Reasoning.onChange('high');
    expect(post).toHaveBeenCalledWith('/api/sessions/s1/settings', { effort: 'high' });
  });
  it("lists the efforts of the current model's provider; none disables nothing but is empty", () => {
    render(sess());
    expect(seen.Reasoning.options.map((o: any) => o.id)).toEqual(['low', 'high']);
    render(sess({ engine: 'beta', model: 'b1', effort: undefined }));
    expect(seen.Reasoning.options).toEqual([]);
  });
});

describe('the Model picker', () => {
  it('lists the session provider first, then the other usable providers, as provider:model', () => {
    render(sess({ engine: 'beta', model: 'b1' }));
    expect(seen.Model.options.map((o: any) => [o.group, o.id])).toEqual([['Beta', 'beta:b1'], ['Alpha', 'alpha:a1'], ['Alpha', 'alpha:a2']]);
    expect(seen.Model.value).toBe('beta:b1');
  });
  it('leaves out a provider the server does not list as installed and enabled, and one whose probe is not well', () => {
    render(sess({ installed: ['alpha', 'beta', 'gamma'] }), { providers: providers.map((p) => (p.id === 'beta' ? { ...p, ready: false, words: 'Beta needs a login.' } : p)) });
    expect(seen.Model.options.map((o: any) => o.id)).toEqual(['alpha:a1', 'alpha:a2', 'gamma:g1']);
    render(sess());
    expect(seen.Model.options.map((o: any) => o.id)).toEqual(['alpha:a1', 'alpha:a2', 'beta:b1']);
  });
  it('posts the chosen provider:model to this session', () => {
    render(sess());
    seen.Model.onChange('beta:b1');
    expect(post).toHaveBeenCalledWith('/api/sessions/s1/settings', { model: 'beta:b1' });
  });
  it('a typed id is a model on the session provider; with a colon it names its own provider', () => {
    render(sess());
    const own = seen.Model.other.own;
    expect(own).toBe('alpha');
    expect(typedModel('some-model', own)).toBe('alpha:some-model');
    expect(typedModel('beta:other', own)).toBe('beta:other');
  });
});

describe('a session whose provider is gone', () => {
  const words = 'This session uses zeta, which is not installed. Add it in Settings > Mods, or start a new session.';
  it('shows the server words, locks the Composer and the pickers', () => {
    const html = render(sess({ engine: 'zeta', model: 'z1', missing: words, installed: ['alpha'] }));
    expect(html).toContain(words.replace('>', '&gt;'));
    expect(html).toMatch(/<textarea[^>]*disabled/);
    expect(seen.Model.disabled).toBe(true);
    expect(seen.Model.title).toBe(words);
    expect(seen.Reasoning.disabled).toBe(true);
  });
  it('a healthy session has none of that', () => {
    const html = render(sess());
    expect(html).not.toMatch(/<textarea[^>]*disabled/);
    expect(seen.Model.disabled).toBe(false);
  });
  it('is greyed in the rail, with the words as its title', () => {
    const s = sess({ missing: words, status: 'closed' });
    vi.stubGlobal('localStorage', { getItem: () => '{"all":true,"not":[]}' });   // W63: a folder is closed at first; this one was opened
    const html = renderToStaticMarkup(createElement(Rail, {
      state: { sessions: { s1: { ...s, status: 'idle' }, s2: { ...sess({ id: 's2' }) } } }, selected: null, onSelect: () => {}, onNew: () => {}, onPlus: () => {}, onRename: () => {}, pathBox: null,
    }));
    vi.unstubAllGlobals();
    expect(html).toContain('class="dim"');
    expect(html.match(/class="dim"/g)).toHaveLength(1);
    expect(html).toContain(`title="${words.replace('>', '&gt;')}"`);
  });
  it('shows the title box on the session App says is being renamed, and on no other', () => {
    const state = { sessions: { s1: sess(), s2: sess({ id: 's2' }) } } as any;
    const html = (renaming: string | null) => renderToStaticMarkup(createElement(Rail, {
      state, selected: null, onSelect: () => {}, onNew: () => {}, onPlus: () => {}, onRename: () => {}, pathBox: null, renaming, onRenaming: () => {},
    }));
    expect(html('s2').match(/aria-label="Chat title"/g)).toHaveLength(1);
    expect(html(null)).not.toContain('Chat title');
  });
});

describe('the composer', () => {
  const live = [
    { sessionId: 's1', seq: 1, ts: 1000, type: 'run_started', runId: 'r1', data: { workflow: 'wf', steps: [{ id: 'plan', kind: 'phase', title: 'Plan' }] } },
    { sessionId: 's1', seq: 2, ts: 2000, type: 'step_started', runId: 'r1', data: { step: 'plan', parents: [] } },
  ];
  const stops = (html: string) => html.match(/>Stop</g)?.length ?? 0;
  it('holds the pickers and the auto-approve switch', () => {
    const html = render(sess());
    expect(seen.Model).toBeDefined();
    expect(html).toMatch(/<label[^>]*class="cchip sw"[^>]*><input type="checkbox" role="switch"/);
    expect(html).toContain('aria-label="Send"');
  });
  it('shows Stop when the session is busy and no run line shows', () => {
    const html = render(sess({ status: 'running' }));
    expect(stops(html)).toBe(1);
    expect(html).not.toContain('class="runline"');
  });
  it('hides its Stop with a live run: the run line has the one Stop', () => {
    const html = render(sess({ status: 'running', rows: live, lastSeq: 2 }));
    expect(html).toContain('class="runline"');
    expect(stops(html)).toBe(1);
    expect(html).toContain('placeholder="Tell the agent something, or type skip or stop"');
  });
});

describe('the title bar', () => {
  it('holds the tabs and the pickers; the status, context and cost are in the status bar', () => {
    const html = render(sess());
    expect(html).toContain('class="titlebar"');
    expect(html).not.toContain('chead');
    expect(html).not.toContain('Chat cost');
    expect(html).not.toContain('Context');
    expect(html).toContain('aria-label="More"');
  });
  it('shows one calm line, not "Say something to start", when the provider has a problem and the log is empty', () => {
    const calm = render(sess(), { providers: providers.map((p) => (p.id === 'alpha' ? { ...p, ready: false, words: 'broken' } : p)) });
    expect(calm).toContain('The provider is not ready');
    expect(calm).not.toContain('Say something to start');
    expect(render(sess())).toContain('Say something to start');
  });
});
