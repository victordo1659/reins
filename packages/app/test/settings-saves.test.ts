// What Settings sends and says when a person changes something: against a small fake server behind `fetch`, with the real api.ts.
import { isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LogIn } from '../src/LogIn.js';
import { FormView } from '../src/Providers.js';
import { RestoreSettings } from '../src/RestoreSettings.js';
import { SpeechSettings } from '../src/SpeechSettings.js';
import { emptyForm, manifestToForm } from '../src/providerForm.js';
import { ProvidersBody } from '../src/settings/providers.js';
import { RolesBody } from '../src/settings/roles.js';

// A tiny hook store: state lives between draws, effects run on the first draw only.
const h = vi.hoisted(() => ({ states: [] as unknown[], i: 0, first: true }));
vi.mock('react', async (orig) => ({
  ...(await orig<typeof import('react')>()),
  useState: (init: unknown) => {
    const k = h.i++;
    if (!(k in h.states)) h.states[k] = typeof init === 'function' ? (init as () => unknown)() : init;
    return [h.states[k], (v: unknown) => { h.states[k] = typeof v === 'function' ? (v as (o: unknown) => unknown)(h.states[k]) : v; }];
  },
  useEffect: (f: () => void) => { if (h.first) f(); },
  useRef: (v?: unknown) => ({ current: v }),
}));

type El = { type: unknown; props: Record<string, any> };
/** The parts drawn along with the component under test; anything else is looked at from the outside. */
const DRAWN = ['RestoreSettingsView', 'SpeechSettingsView', 'LoginView', 'RolesView', 'FallbackSettings'];
const nameOf = (t: unknown) => (typeof t === 'function' ? t.name : String(t));
const flat = (n: ReactNode): El[] => {
  if (Array.isArray(n)) return n.flatMap(flat);
  if (!isValidElement(n)) return [];
  const el = n as unknown as El;
  const inside = DRAWN.includes(nameOf(el.type)) ? flat((el.type as (p: unknown) => ReactNode)(el.props)) : [];
  return [el, ...inside, ...flat(el.props.children as ReactNode), ...flat(el.props.more as ReactNode)];
};
const words = (n: ReactNode): string => (Array.isArray(n) ? n.map(words).join('') : isValidElement(n) ? words((n.props as { children?: ReactNode }).children) : typeof n === 'string' || typeof n === 'number' ? String(n) : '');
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

let stored: Record<string, any>;
let puts: Array<{ key: string; value: unknown }>;
/** The words the server refuses a PUT with; undefined takes it. */
let refuse: (key: string, value: unknown) => string | undefined;
let loginStep: (body: { code?: string }) => { status: number; body: unknown };

beforeEach(() => {
  h.states = []; h.i = 0; h.first = true;
  stored = {}; puts = []; refuse = () => undefined;
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('fetch', vi.fn(async (path: string, init: { method: string; body?: string }) => {
    const answer = (status: number, body: unknown) => ({ ok: status < 400, status, statusText: '', json: async () => JSON.parse(JSON.stringify(body)) });
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (path === '/api/mods') return answer(200, { roles: [{ id: 'plan', label: 'Plan', for: '' }, { id: 'build', label: 'Build', for: '' }] });
    if (path === '/api/state') return answer(200, { providers: [] });
    if (path.endsWith('/login')) { const r = loginStep(body); return answer(r.status, r.body); }
    if (init.method === 'GET') return answer(200, stored);
    const no = refuse(body.key, body.value);
    if (no) return answer(400, { error: no });
    puts.push(body);
    stored[body.key] = body.value;
    return answer(200, { ok: true });
  }));
});
afterEach(() => vi.unstubAllGlobals());

/** Draws the component again and gives everything in it. */
function screen(draw: () => ReactNode) {
  const all = () => { h.i = 0; const t = flat(draw()); h.first = false; return t; };
  const find = (f: (e: El) => boolean) => all().find(f)!;
  const box = (label: string) => find((e) => (e.type === 'input' || e.type === 'textarea') && (e.props['aria-label'] === label || words(e.props.children) === label));
  return {
    all, find, box,
    open: async () => { all(); await settle(); },
    /** Types into a box and leaves it. */
    fill: async (get: () => El, value: string) => {
      get().props.onChange({ target: { value } });
      get().props.onBlur({ target: { validity: {} } });
      await settle();
    },
    alerts: () => all().filter((e) => e.props.role === 'alert').map((e) => words(e.props.children)),
    saved: () => all().some((e) => e.props.saved === true),
    buttons: () => all().filter((e) => e.type === 'button').map((e) => words(e.props.children)),
  };
}

describe('two windows', () => {
  const entry = (model: string) => ({ provider: 'p', model });
  it('a role set in one window stays when another window sets another role', async () => {
    const s = screen(() => RolesBody({ mods: { loaded: true } } as never));
    await s.open();
    stored['roles.map'] = { plan: entry('a') };   // the other window
    s.find((e) => nameOf(e.type) === 'RoleRow' && e.props.role.id === 'build').props.onChange(entry('b'));
    await settle();
    expect(stored['roles.map']).toEqual({ plan: entry('a'), build: entry('b') });
    s.find((e) => nameOf(e.type) === 'RoleRow' && e.props.role.id === 'plan').props.onChange(undefined);
    await settle();
    expect(stored['roles.map']).toEqual({ build: entry('b') });
  });
  it('two quick changes in one window both stay', async () => {
    const s = screen(() => RolesBody({ mods: { loaded: true } } as never));
    await s.open();
    const row = (id: string) => s.find((e) => nameOf(e.type) === 'RoleRow' && e.props.role.id === id);
    const [plan, build] = [row('plan'), row('build')];
    plan.props.onChange(entry('a'));
    build.props.onChange(entry('b'));
    await settle(); await settle();
    expect(stored['roles.map']).toEqual({ plan: entry('a'), build: entry('b') });
  });
  it('a fallback model added, moved or removed in one window keeps what the other added', async () => {
    stored['fallback.models'] = ['p:a', 'p:b'];
    const s = screen(() => ProvidersBody({ mods: { loaded: true, rows: [], served: {} } } as never));
    await s.open();
    const press = async (label: string) => { s.find((e) => e.props['aria-label'] === label).props.onClick(); await settle(); };
    stored['fallback.models'] = ['p:a', 'p:b', 'p:other'];
    s.find((e) => e.props.label === 'Add a fallback model').props.onChange('p:c');
    await settle();
    expect(stored['fallback.models']).toEqual(['p:a', 'p:b', 'p:other', 'p:c']);
    stored['fallback.models'] = ['p:a', 'p:b', 'p:other', 'p:c', 'p:new'];
    await press('Move p:b up');
    expect(stored['fallback.models']).toEqual(['p:b', 'p:a', 'p:other', 'p:c', 'p:new']);
    stored['fallback.models'] = ['p:b', 'p:a', 'p:last'];
    await press('Remove p:a');
    expect(stored['fallback.models']).toEqual(['p:b', 'p:last']);
  });
  it('a voice set in one window keeps the voice the other set', async () => {
    const s = screen(() => SpeechSettings());
    await s.open();
    stored['media.rows'] = { 'speech-edge': { 'voice.vi': 'v' }, other: { model: 'm' } };
    await s.fill(() => s.box('Voice (English)'), 'e');
    expect(stored['media.rows']).toEqual({ 'speech-edge': { 'voice.vi': 'v', 'voice.en': 'e' }, 'speech-edge-uv': { 'voice.en': 'e' }, other: { model: 'm' } });
  });
});

describe('Settings > Safety', () => {
  const PINS = 'Always loaded in a new chat (one per line, like a tool\'s full name, for example mcp:server__tool)';
  const area = (s: ReturnType<typeof screen>, label: string) => () => {
    const wrap = s.all().find((e) => e.type === 'label' && words(e.props.children) === label)!;
    return flat(wrap.props.children as ReactNode).find((e) => e.type === 'textarea')!;
  };
  it('an emptied number box saves nothing and shows the old number again', async () => {
    stored = { 'silence.stopSecs': 600, 'restore.keepDays': 14, 'restore.maxFiles': 20000, 'restore.maxFileMB': 20, 'restore.waitMs': 30000, 'check.timeoutMs': 600000 };
    const s = screen(() => RestoreSettings({ home: '' }));
    await s.open();
    const labels = s.all().filter((e) => e.type === 'input' && e.props.type === 'number').map((e) => [e.props['aria-label'], e.props.value]);
    expect(labels).toHaveLength(6);
    for (const [label, was] of labels) {
      await s.fill(() => s.box(label), '');
      expect(puts, label).toEqual([]);
      expect(s.box(label).props.value).toBe(was);
    }
    await s.fill(() => s.box('Stop a tool that prints nothing for (seconds, 0 is never)'), '0');
    expect(puts).toEqual([{ key: 'silence.stopSecs', value: 0 }]);   // a typed 0 is still "never"
  });
  it('a refused list keeps what was typed, and goes once it is mended', async () => {
    stored = { 'loader.pinned': [] };
    refuse = (key, v) => (key === 'loader.pinned' && (v as string[]).includes('three') ? 'loader.pinned does not take "three".' : undefined);
    const s = screen(() => RestoreSettings({ home: '' }));
    await s.open();
    const pins = area(s, PINS);
    await s.fill(pins, 'skill:one\nskill:two\nthree');
    expect(pins().props.value).toBe('skill:one\nskill:two\nthree');
    expect(s.alerts()).toEqual(['loader.pinned does not take "three".']);
    expect(s.saved()).toBe(false);
    await s.fill(pins, 'skill:one\n\nskill:two ');
    expect(stored['loader.pinned']).toEqual(['skill:one', 'skill:two']);
    expect(pins().props.value).toBe('skill:one\nskill:two');
    expect(s.alerts()).toEqual([]);
  });
  it('a refused login item shows the words, no "Saved." and no tick', async () => {
    stored = { 'start.atLogin': false };
    refuse = () => 'Reins could not set the login item: Access is denied';
    const s = screen(() => RestoreSettings({ home: '' }));
    await s.open();
    const tick = () => s.all().filter((e) => e.type === 'label').find((e) => words(e.props.children).includes('Start Reins when I log in'))!;
    const input = () => flat(tick().props.children as ReactNode).find((e) => e.type === 'input')!;
    input().props.onChange({ target: { checked: true } });
    await settle();
    expect(s.alerts()).toEqual(['Reins could not set the login item: Access is denied']);
    expect(s.saved()).toBe(false);
    expect(input().props.checked).toBe(false);
  });
});

describe('Speech speed', () => {
  it('a speed out of range is refused with words, which go with the next good one', async () => {
    stored = { 'media.speed': 1 };
    const s = screen(() => SpeechSettings());
    await s.open();
    await s.fill(() => s.box('Speech speed'), '9');
    expect(puts).toEqual([]);
    expect(s.box('Speech speed').props.value).toBe('1');
    expect(s.alerts()).toEqual(['The speed was not changed: it goes from 0.25 to 4, and 9 is outside that.']);
    await s.fill(() => s.box('Speech speed'), '1.5');
    expect(s.alerts()).toEqual([]);
    expect(puts).toEqual([{ key: 'media.speed', value: 1.5 }]);
  });
});

describe('Log in', () => {
  it('after a refused code there is a Log in button, and it starts a new login', async () => {
    let n = 0;
    loginStep = (b) => (b.code === undefined ? { status: 200, body: { url: `https://login.test/${++n}` } } : { status: 400, body: { error: 'That login took too long or was not started. Press Log in again.' } });
    const s = screen(() => LogIn({ id: 'p' }));
    const press = async (name: string) => { s.find((e) => e.type === 'button' && words(e.props.children) === name).props.onClick(); await settle(); };
    await press('Log in');
    expect(s.buttons()).toEqual(['Finish login']);
    s.box('Login code').props.onChange({ target: { value: 'abc#def' } });
    await press('Finish login');
    expect(s.buttons()).toEqual(['Finish login', 'Log in']);   // the code can still be mended, or a new login started
    await press('Log in');
    expect(s.find((e) => e.type === 'a').props.href).toBe('https://login.test/2');
    expect(s.box('Login code').props.value).toBe('');
    expect(s.buttons()).toEqual(['Finish login']);
  });
});

describe('the endpoint form', () => {
  const form = (initial: ReturnType<typeof emptyForm>, editing = false) => screen(() => FormView({ initial, editing, protocols: [], onDone() {}, onCancel() {} }));
  const typeId = (s: ReturnType<typeof form>, text: string) => { for (let i = 1; i <= text.length; i++) s.box('Model id').props.onChange({ target: { value: text.slice(0, i) } }); };
  const dflt = (s: ReturnType<typeof form>) => flat(s.all().find((e) => e.type === 'label' && words(e.props.children) === 'Default model')!.props.children as ReactNode).find((e) => e.type === 'input')!;
  it('the default model follows the first model as it is typed', () => {
    const s = form(emptyForm('w'));
    typeId(s, 'my-model');
    expect(dflt(s).props.value).toBe('my-model');
  });
  it('a default model that was picked is left alone', () => {
    const s = form(manifestToForm({ models: [{ id: 'a' }, { id: 'b' }], defaultModel: 'b' }), true);
    s.box('Model id').props.onChange({ target: { value: 'a2' } });
    expect(dflt(s).props.value).toBe('b');
  });
});
