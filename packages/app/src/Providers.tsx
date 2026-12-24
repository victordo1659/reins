import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ApiError, blobUrl, del, get, post, put } from './api.js';
import { cx } from './generic.js';
import { editBody, emptyModel, errorsByField, formToManifest, type AuthStyle, type ProviderForm } from './providerForm.js';
import { LogIn } from './LogIn.js';
import { Pop } from './Pop.js';
import { isProvider, otherMeta, rowInfo, stopsLine, type ModRow, type Served } from './providersStatus.js';
import { isLogo } from './store.js';

const url = (id: string, tail = '') => `/api/mods/${encodeURIComponent(id)}${tail}`;
const sayErr = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);
const problemsOf = (e: unknown): string[] => (e instanceof ApiError && Array.isArray(e.body?.problems) ? e.body.problems : [sayErr(e)]);

/** One choice from a short list, shown as buttons. */
function Choice<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: Array<[T, string]>; onPick: (v: T) => void }) {
  return (
    <span className="choice" role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} type="button" aria-pressed={value === v} className={cx(value === v && 'on')} onClick={() => onPick(v)}>{text}</button>)}
    </span>
  );
}

export function FormView({ initial, editing, protocols, original, onDone, onCancel }: {
  initial: ProviderForm; editing: boolean; protocols: Array<{ id: string; label: string }>; original?: unknown; onDone: () => void; onCancel: () => void;
}) {
  const [f, setF] = useState(initial);
  const [server, setServer] = useState<{ byField: Record<string, string[]>; general: string[] }>({ byField: {}, general: [] });
  const [local, setLocal] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<ProviderForm>) => setF((o) => ({ ...o, ...p }));
  const row = (i: number, p: Partial<ProviderForm['models'][number]>) => set({ models: f.models.map((m, j) => (j === i ? { ...m, ...p } : m)) });
  const eff = (i: number, p: Partial<ProviderForm['efforts'][number]>) => set({ efforts: f.efforts.map((m, j) => (j === i ? { ...m, ...p } : m)) });
  const errs = (k: string) => [...(local[k] ? [local[k]!] : []), ...(server.byField[k] ?? [])];
  const Err = ({ k }: { k: string }) => <>{errs(k).map((t) => <span key={t} className="ferr" role="alert">{t}</span>)}</>;

  async function save() {
    const made = editing ? editBody(f, original) : formToManifest(f);
    const errors = made.errors;
    setLocal(errors);
    setServer({ byField: {}, general: [] });
    if (Object.keys(errors).length) return;
    setBusy(true);
    try {
      if (editing) await put(url(f.id), (made as ReturnType<typeof editBody>).body);
      else await post('/api/mods/custom', { ...(made as ReturnType<typeof formToManifest>).manifest, ...(f.auth !== 'none' && f.key.trim() ? { key: f.key } : {}) });
      onDone();
    } catch (e) {
      setServer(errorsByField(problemsOf(e)));
    } finally {
      setBusy(false);
    }
  }
  const text = (k: 'label' | 'id' | 'baseUrl' | 'modelsUrl', name: string, ph: string, locked = false) => (
    <label className="ffield">{name}
      <input value={f[k]} placeholder={ph} readOnly={locked} onChange={(e) => set({ [k]: e.target.value })} />
      <Err k={k} />
    </label>
  );
  return (
    <form className="pform" aria-label={editing ? 'Edit endpoint' : 'Add custom endpoint'} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <h3>{editing ? `Edit ${f.id}` : 'Add custom endpoint'}</h3>
      {server.general.map((t) => <p key={t} className="ferr" role="alert">{t}</p>)}
      {text('label', 'Label', 'My provider')}
      {text('id', 'Id', 'my-provider', editing)}
      <div className="ffield">Protocol
        {editing ? <code>{f.protocol}</code> : <Choice label="Protocol" value={f.protocol} options={protocols.map((p) => [p.id, p.label])} onPick={(v) => set({ protocol: v })} />}
        <Err k="protocol" />
      </div>
      {text('baseUrl', 'Base URL', 'https://api.example.com/v1')}
      {text('modelsUrl', 'Models URL (optional)', 'same address as the base URL')}
      <div className="ffield">Authentication
        <Choice<AuthStyle> label="Authentication" value={f.auth} options={[['bearer', 'Bearer key'], ['header', 'Header key'], ['none', 'None']]} onPick={(v) => set({ auth: v })} />
        <Err k="auth" />
      </div>
      {f.auth === 'header' && <label className="ffield">Header name<input value={f.header} onChange={(e) => set({ header: e.target.value })} /><Err k="header" /></label>}
      {f.auth !== 'none' && (
        <>
          <label className="ffield">Environment variable name (instead of a key)
            <input value={f.keyEnv} placeholder="MY_PROVIDER_API_KEY" onChange={(e) => set({ keyEnv: e.target.value })} /><Err k="keyEnv" />
          </label>
          {!editing && <label className="ffield">Key (saved to Reins, not to the endpoint file)
            <input type="password" autoComplete="off" value={f.key} onChange={(e) => set({ key: e.target.value })} /><Err k="key" />
          </label>}
        </>
      )}
      <fieldset className="ffield"><legend>Models</legend>
        {f.models.map((m, i) => (
          <div className="mrow" key={i}>
            <input aria-label="Model id" placeholder="model id" value={m.id} onChange={(e) => { row(i, { id: e.target.value }); if (i === 0 && (!f.defaultModel || f.defaultModel === m.id)) set({ defaultModel: e.target.value }); }} />
            <input aria-label="Window" placeholder="window" size={8} value={m.context} onChange={(e) => row(i, { context: e.target.value })} />
            <input aria-label="Max output" placeholder="max output" size={8} value={m.maxOutput} onChange={(e) => row(i, { maxOutput: e.target.value })} />
            <Choice<'' | 'yes' | 'no'> label="Tools" value={m.tools} options={[['', 'Tools: default'], ['yes', 'Tools: yes'], ['no', 'Tools: no']]} onPick={(v) => row(i, { tools: v })} />
            <input aria-label="Price in" placeholder="$/M in" size={6} value={m.priceIn} onChange={(e) => row(i, { priceIn: e.target.value })} />
            <input aria-label="Price out" placeholder="$/M out" size={6} value={m.priceOut} onChange={(e) => row(i, { priceOut: e.target.value })} />
            <button type="button" aria-label="Remove model" onClick={() => set({ models: f.models.filter((_, j) => j !== i) })}>x</button>
          </div>
        ))}
        <button type="button" onClick={() => set({ models: [...f.models, emptyModel()] })}>Add model</button>
        <label className="ffield">Default model<input value={f.defaultModel} onChange={(e) => set({ defaultModel: e.target.value })} /><Err k="defaultModel" /></label>
        <Err k="models" />
      </fieldset>
      <div className="ffield">Default price, USD per million tokens (optional)
        <span className="mrow"><input aria-label="Default price in" placeholder="in" size={6} value={f.priceIn} onChange={(e) => set({ priceIn: e.target.value })} />
          <input aria-label="Default price out" placeholder="out" size={6} value={f.priceOut} onChange={(e) => set({ priceOut: e.target.value })} /></span>
        <Err k="price" />
      </div>
      <fieldset className="ffield"><legend>Efforts (optional)</legend>
        {f.efforts.map((x, i) => (
          <div className="mrow" key={i}>
            <input aria-label="Effort id" placeholder="id" size={8} value={x.id} onChange={(e) => eff(i, { id: e.target.value })} />
            <input aria-label="Effort label" placeholder="label" size={10} value={x.label} onChange={(e) => eff(i, { label: e.target.value })} />
            <input aria-label="Effort body" placeholder='JSON body, like {"reasoning_effort":"high"}' value={x.body} onChange={(e) => eff(i, { body: e.target.value })} />
            <button type="button" aria-label="Remove effort" onClick={() => set({ efforts: f.efforts.filter((_, j) => j !== i) })}>x</button>
          </div>
        ))}
        <button type="button" onClick={() => set({ efforts: [...f.efforts, { id: '', label: '', body: '' }] })}>Add effort</button>
        <label className="ffield">Default effort<input value={f.defaultEffort} onChange={(e) => set({ defaultEffort: e.target.value })} /><Err k="defaultEffort" /></label>
        <Err k="efforts" />
      </fieldset>
      <div className="pactions">
        <button type="submit" className="primary" disabled={busy}>{editing ? 'Save' : 'Add endpoint'}</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

interface TestReply { result: string; message: string; host?: string; origin?: string }

/** A row as the server sends it for a block, condition or card mod: what it adds, and its "applies after a restart" lines (not errors). */
export type KindRow = ModRow & { adds?: string[]; notices?: string[] };

/** The lines under a kind mod's name: what it adds, then what waits for a restart. Plain text; nothing for a mod that has neither. */
export function KindDetails({ row }: { row: KindRow }) {
  if (!row.adds?.length && !row.notices?.length) return null;
  return (
    <>
      {row.adds?.length ? <ul className="padds" aria-label={`What ${row.id} adds`}>{row.adds.map((l, i) => <li key={i}>{l}</li>)}</ul> : null}
      {row.notices?.map((n, i) => <p key={i} className="pmsg" role="status">{n}</p>)}
    </>
  );
}

/** The line icon of each kind (kind id to the `d` of one path), from the server's list of kinds. The Marketplace provides it; no mod kind is named here. */
export const GlyphContext = createContext<Record<string, string>>({});

const logoOf = (id: string): Promise<string> => blobUrl(url(id, '/icon'));

function Logo({ id, fallback }: { id: string; fallback: ReactNode }) {
  const [src, setSrc] = useState<string | undefined>();
  const [bad, setBad] = useState(false);
  useEffect(() => {
    let on = true;
    logoOf(id).then((u) => on && setSrc(u), () => on && setBad(true));
    return () => { on = false; };
  }, [id]);
  return bad ? <>{fallback}</> : src ? <img src={src} alt="" /> : null;
}

/** The tile of a mod: its logo file, else the code point it names, else the line icon of its kind, else the first letter of its label. The logo is an <img>, never markup. */
export function ModIcon({ id, icon, label, kind, big }: { id: string; icon?: string; label: string; kind: string; big?: boolean }) {
  const glyph = useContext(GlyphContext)[kind];
  const mark = glyph ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d={glyph} /></svg> : <b>{label.slice(0, 1).toUpperCase()}</b>;
  const logo = isLogo(icon);
  return (
    <span className={cx('tile', big && 'big', logo ? 'logo' : icon ? 'code' : glyph && 'g')} aria-hidden="true">
      {logo ? <Logo id={id} fallback={mark} /> : icon ? <span>{icon}</span> : mark}
    </span>
  );
}

/** The Remove confirm: what goes and what stays (a built-in or catalog mod keeps its key or login; the user's own is deleted; a copy gives the built-in back). */
const removeWords = (row: KindRow) => `Remove ${row.label}? ${!row.bundled && row.source === 'custom' && row.replaces !== 'bundled' ? 'Its files are deleted. Export it first to keep a copy.' : row.replaces === 'bundled' ? 'Your copy is deleted and the built-in comes back.' : 'Add it back any time from Mods. Your key or login stays. Clear key first to forget it.'}`;

/**
 * One row of either list: a provider, or a protocol and other mods. `used` = labels of the installed providers that need this mod; `next` = the provider new chats will use if this one is removed. Edit shows only when `edit` is given.
 * `pane`: only the actions and their answers, with no row around them (the Marketplace's detail pane draws the rest).
 */
export function Row({ row, used, reload, edit, customize, served, pane, next, noRemove }: { row: KindRow; used: string[]; reload: () => Promise<void>; edit?: (r: ModRow) => void; customize?: (file: string) => void; served?: Served; pane?: boolean; next?: string; noRemove?: boolean }) {
  const info = rowInfo(row, served, used);
  const provider = isProvider(row);
  const [msg, setMsg] = useState('');
  const [bad, setBad] = useState(false);
  // What the dialog is about: the host it shows and the exact origin the server asked about, which the Allow button sends back.
  const [ask, setAsk] = useState<{ host: string; origin: string } | undefined>();
  const [draft, setDraft] = useState('');
  const [keying, setKeying] = useState(false);
  const [sure, setSure] = useState(false);
  const [trusting, setTrusting] = useState(false);
  const run = async (what: () => Promise<unknown>, after?: () => void) => {
    setBad(false);
    try {
      await what();
      after?.();
      await reload();
    } catch (e) {
      setBad(true);
      setMsg(sayErr(e));
    }
  };
  const test = () => run(async () => {
    setMsg('Testing...');
    const r = await post<TestReply>(url(row.id, '/test'));
    if (r.result === 'needs-consent' && r.origin) { setAsk({ host: r.host ?? info.host ?? '', origin: r.origin }); setMsg(''); } else setMsg(r.message);
  });
  const allow = () => run(async () => {
    // The yes is for the address that was shown; the server refuses it if the provider has another address now.
    await post(url(row.id, '/consent'), { origin: ask!.origin });
    setAsk(undefined);
    const r = await post<TestReply>(url(row.id, '/test'));
    setMsg(r.message);
  });
  const exportIt = () => run(async () => {
    const file = await get<unknown>(url(row.id, '/export'));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
    a.download = `${row.id}.reins-mod.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  // Customize opens the import dialog on a copy of the built-in: the same preview, trust question and built-in confirm as any import.
  const copyIt = () => run(async () => customize?.(JSON.stringify((await get<{ file: unknown }>(url(row.id, '/customize'))).file)));
  // In the order the buttons had. A provider row shows one of them (Log in, else Test connection) and keeps the others under More.
  const test1 = info.canTest && <button onClick={() => void test()}>Test connection</button>;
  const login = info.canLogIn && <LogIn id={row.id} onDone={() => void reload()} />;
  const rest = ([
    info.canSetKey && ['Set key', () => setKeying(!keying)],
    info.canClearKey && ['Clear key', () => void run(() => del(url(row.id, '/key')))],
    info.canEdit && edit && ['Edit', () => edit(row)],
    info.canTrust && ['Trust', () => setTrusting(true)],
    info.canCustomize && customize && ['Customize', () => void copyIt()],
    !row.bundled && ['Export', () => void exportIt()],
    info.canReinstall && ['Re-install', () => void run(() => post(url(row.id, '/reinstall')))],
  ] as const).filter((x) => !!x) as Array<[string, () => unknown]>;
  const removable = info.canRemove && !sure && !noRemove;
  const removeLabel = row.replaces === 'bundled' ? 'Remove my copy' : 'Remove';
  const hints = (
    <>
      {info.partOf && <span className="hint">Part of Reins</span>}
      {row.enabled && !info.canRemove && !info.partOf && used.length > 0 && <span className="hint">needed by {used.join(', ')}</span>}
    </>
  );
  const under = (
    <>
      {sure && (
        <div className="pconfirm" role="alert">
          {removeWords(row)}{next && ` New chats will use ${next}.`}{used.length > 0 && ` ${stopsLine(used)}`}
          <button className="danger" onClick={() => void run(() => del(url(row.id)), () => setSure(false))}>{`Remove ${row.label}`}</button>
          <button onClick={() => setSure(false)}>Keep</button>
        </div>
      )}
      {trusting && (
        <div className="pconfirm" role="dialog" aria-label="Trust this code">
          <p>{row.codePrompt}</p>
          <button className="danger" onClick={() => void run(() => post(url(row.id, '/trust'), { hash: row.hash }), () => setTrusting(false))}>Trust and run {row.id}</button>
          <button onClick={() => setTrusting(false)}>Cancel</button>
        </div>
      )}
      {keying && (
        <form className="pconfirm" onSubmit={(e) => { e.preventDefault(); void run(() => put(url(row.id, '/key'), { key: draft }), () => { setDraft(''); setKeying(false); }); }}>
          <input type="password" autoComplete="off" aria-label={`Key for ${row.id}`} value={draft} onChange={(e) => setDraft(e.target.value)} />
          <button type="submit" disabled={!draft.trim()}>Save key</button>
        </form>
      )}
      {ask !== undefined && (
        <div className="pconfirm" role="dialog" aria-label="Allow sending">
          <p>Allow Reins to send your key, and your prompts and files in chats on this provider, to <b>{ask.host}</b>?</p>
          <button className="primary" onClick={() => void allow()}>Allow</button>
          <button onClick={() => { setAsk(undefined); setMsg('Not tested. Nothing was sent.'); }}>Cancel</button>
        </div>
      )}
      {msg && <p className={cx('pmsg', bad && 'bad')} role="status">{msg}</p>}
    </>
  );
  if (pane) {
    return (
      <div className="rpane" data-id={row.id}>
        <KindDetails row={row} />
        <div className="pactions">
          {test1}
          {login}
          {rest.map(([text, act]) => <button key={text} onClick={act}>{text}</button>)}
          {removable && <button onClick={() => setSure(true)}>{removeLabel}</button>}
          {hints}
        </div>
        {under}
      </div>
    );
  }
  const menu: Array<[string, () => unknown]> = info.canLogIn && info.canTest ? [['Test connection', () => void test()], ...rest] : rest;
  /** A menu item closes the menu and hands the focus back to More before it acts, so Tab goes on to what opened under the row. */
  const item = (close: () => void, text: string, act: () => unknown, danger?: boolean) => (
    <button key={text} role="menuitem" className={cx('mi', danger && 'danger')} onClick={(e) => {
      const opener = e.currentTarget.closest('.anchor')?.querySelector('button');
      close();
      opener?.focus();
      act();
    }}>{text}</button>
  );
  const icon: unknown = row.manifest?.icon;
  return (
    <li className={cx('prow', !row.enabled && 'dim')} data-id={row.id}>
      <ModIcon id={row.id} icon={typeof icon === 'string' ? icon : undefined} label={row.label} kind={row.kind} />
      <div className="phead">
        <div className="pname"><b>{row.label}</b> <code>{row.id}</code>{info.untested && <span className="badge">untested</span>}</div>
        <div className="pmeta">
          {provider ? [info.host, `${info.models} ${info.models === 1 ? 'model' : 'models'}`, info.replaces, info.newer, info.keyShown === 'not logged in' && /not logged in/i.test(info.status) ? undefined : info.keyShown].filter(Boolean).join(' · ') : otherMeta(row, used)}
        </div>
        <KindDetails row={row} />
        {hints}
      </div>
      <span className={cx('pstatus', served?.ready && info.status === served.words && 'ok')}>{info.status}</span>
      <div className="pactions">
        {info.canLogIn ? login : test1}
        {(menu.length > 0 || removable) && (
          <Pop icon="dots" label={`More for ${row.label}`}>
            {(close) => (
              <>
                {menu.map(([text, act]) => item(close, text, act))}
                {removable && menu.length > 0 && <div className="sepline" role="separator" />}
                {removable && item(close, removeLabel, () => setSure(true), true)}
              </>
            )}
          </Pop>
        )}
      </div>
      {under}
    </li>
  );
}
