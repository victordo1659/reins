import { useEffect, useRef, useState } from 'react';
import type { Job, Run } from '@reins/server/mods/scheduler/jobs.js';
import { ApiError, del, get, post, put } from './api.js';
import { useRowMenu, type MenuItem } from './ContextMenu.js';
import { isDesktop } from './notify.js';
import { Dropdown } from './Dropdown.js';
import { OptionPicker } from './OptionPicker.js';
import type { Provider } from './Chat.js';
import { modelGroups } from './usage.js';
import { whenWords } from './elapsed.js';
import { moneyFrom } from './money.js';
import { spentWords } from './unknown.js';
import { plural } from './feedGroups.js';
import { Card, Empty, ListRow, Page, PageHeader } from './parts.js';
import { ScheduleJob } from './ScheduleJob.js';
import { DISCARD, useUnsaved } from './ModStore.js';
import './schedule-page.css';

/** `gone`: the server says the run's chat was deleted. */
export type CronRun = Run & { gone?: boolean };
/** `changed`: a script job that does not run until a person allows it. */
export type CronJob = Job & { runs: CronRun[]; last?: CronRun; changed?: boolean };
export type CronList = { jobs: CronJob[]; tray: boolean; autoApprove: boolean; /** The jobs file was broken, or the tick fails. */ problem?: string };
type Delivery = { id: string; label: string };

const pad = (n: number) => String(n).padStart(2, '0');
const say = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));

/** The mode line: where the jobs run (spec D2). */
export const modeLine = (tray: boolean, desktop: boolean): string =>
  !desktop ? 'Jobs run while this Reins server runs.' : tray ? 'Reins keeps running in the tray, so jobs run when the window is closed.' : 'Jobs run only while Reins is open.';

/** The one line about approval: a job follows the global switch unless it has its own rule, and that holds in its chat only. */
export const autoLine = (on: boolean): string =>
  `Jobs that follow Auto-approve: now ${on ? 'on.' : 'off, so a run waits for you at its first question.'} A job can ask or approve all instead, in its chat only.`;

/** The row's label for a job with its own rule; nothing for one that follows the setting. */
export const approvalWords = (j: { autoApprove?: boolean }): string | undefined => (j.autoApprove === undefined ? undefined : j.autoApprove ? 'approves all' : 'asks');

const APPROVALS = [{ value: 'follow', label: 'Follow Auto-approve' }, { value: 'ask', label: 'Ask me' }, { value: 'all', label: 'Approve all' }];
const approveOf = (j?: { autoApprove?: boolean }) => (j?.autoApprove === undefined ? 'follow' : j.autoApprove ? 'all' : 'ask');
export const approvalLabel = (j: { autoApprove?: boolean }): string => APPROVALS.find((a) => a.value === approveOf(j))!.label;

export const took =(r: Run): string => {
  if (r.endedAt === undefined) return '';
  const s = Math.max(0, Math.round((r.endedAt - r.at) / 1000));
  const min = Math.round(s / 60);
  return s < 60 ? `${s} s` : min < 60 ? `${min} min` : `${(s / 3600).toFixed(1)} h`;
};

const DAYS: Record<string, string> = { '*': '', '1-5': ' on weekdays', '0,6': ' on weekends', '6,0': ' on weekends', '0': ' on Sundays', '7': ' on Sundays', '1': ' on Mondays', '2': ' on Tuesdays', '3': ' on Wednesdays', '4': ' on Thursdays', '5': ' on Fridays', '6': ' on Saturdays' };

/** "Every week", "Every 5 hours": whole days and weeks are said as such. */
function everyWords(n: number, unit: string): string {
  const hours = unit === 'h' ? n : unit === 'd' ? n * 24 : 0;
  const [count, word] = hours && hours % 168 === 0 ? [hours / 168, 'week'] : hours && hours % 24 === 0 ? [hours / 24, 'day'] : [n, unit === 'm' ? 'minute' : unit === 'h' ? 'hour' : 'day'];
  return count === 1 ? `Every ${word}` : `Every ${plural(count, word)}`;
}

/** "Every 30 minutes", "At 09:00 on weekdays"; a line it does not know stays as typed. `at`: the job's own time, which "Once, in 30 minutes" would stop being true about. */
export function scheduleWords(text: string, at?: number): string {
  const s = text.trim();
  const every = /^every\s+(\d+)\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?)$/i.exec(s);
  if (every) return everyWords(Number(every[1]), every[2]!.toLowerCase()[0]!);
  const once = /^(\d+)\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?)$/i.exec(s);
  if (once && at !== undefined) return `Once, ${whenWords(at, Date.now())}`;
  if (once) { const n = Number(once[1]); const u = once[2]!.toLowerCase()[0]; return `Once, in ${u === 'm' ? plural(n, 'minute') : u === 'h' ? plural(n, 'hour') : plural(n, 'day')}`; }
  const cron = /^(\d{1,2}) (\d{1,2}) \* \* (\S+)$/.exec(s);
  if (cron && cron[3]! in DAYS) return `At ${pad(Number(cron[2]))}:${pad(Number(cron[1]))}${DAYS[cron[3]!]}`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return `Once, at ${s.replace('T', ' ')}`;
  return s;
}

/** A run's state in words: "needs you", "missed x3". */
export const statusWords = (r: Run): string => (r.status === 'missed' ? `missed x${r.count ?? 1}` : r.status === 'skipped' && r.count ? `skipped x${r.count}` : r.status.replace('-', ' '));
export const toneOf = (s: Run['status'] | undefined): 'need' | 'bad' | 'run' | undefined =>
  s === 'failed' ? 'bad' : s === 'stopped' || s === 'needs-you' || s === 'missed' ? 'need' : s === 'running' ? 'run' : undefined;

/** The last run in words: "done, $0.02", "missed x3". */
export function lastWords(j: CronJob): string {
  const r = j.last;
  if (!r) return 'not run yet';
  const cost = r.status !== 'missed' && r.costUsd !== undefined ? spentWords(r.costUsd) : '';
  return `${statusWords(r)}${cost && `, ${cost}`}`;
}

export const act = (id: string, what: 'run' | 'pause' | 'resume' | 'allow') => post(`/api/cron/${encodeURIComponent(id)}/${what}`);
export const remove = (id: string) => del(`/api/cron/${encodeURIComponent(id)}`);

export type FormBody = { name: string; schedule: string; cwd: string; prompt?: string; playbook?: string; script?: string; maxMinutes?: number | string | null; provider?: string | null; model?: string | null; effort?: string | null; capUsd?: number | string | null; autoApprove?: boolean | null; deliver?: string[] };
/** Saves a new job; the words of a refusal come back (the server's, as they are), nothing when it saved. */
export async function createJob(body: FormBody): Promise<string | undefined> {
  try { await post('/api/cron', body); return undefined; } catch (e) { return say(e); }
}
/** Saves the changed fields of a job; the words of a refusal, nothing when it saved. */
export async function updateJob(id: string, body: FormBody): Promise<string | undefined> {
  try { await put(`/api/cron/${encodeURIComponent(id)}`, body); return undefined; } catch (e) { return say(e); }
}
/** Saves what a job does when its time passed while Reins was off; the words of a refusal, nothing when it saved. */
export async function setCatchUp(id: string, catchUp: boolean): Promise<string | undefined> {
  try { await put(`/api/cron/${encodeURIComponent(id)}`, { catchUp }); return undefined; } catch (e) { return say(e); }
}

/** "If missed while Reins is off": Run once now (the default) or Skip. */
export function MissedChoice({ j, onPick }: { j: { catchUp?: boolean }; onPick: (catchUp: boolean) => void }) {
  return <Dropdown label="If missed while Reins is off" value={j.catchUp === false ? 'skip' : 'run'} onChange={(v) => onPick(v === 'run')} options={[{ value: 'run', label: 'Run once now' }, { value: 'skip', label: 'Skip' }]} />;
}

/** The cap typed, in dollars. What cannot be read goes back as typed, so the server refuses it with words: a NaN would be sent as null, which is no limit. */
const capFrom = (text: string): number | string => moneyFrom(text) || text.trim();

/** Model, reasoning and cap for a save. An edit sends null for a cleared field, so the server clears it; a new job leaves it out. */
export function optionFields(editing: boolean, f: { provider: string; model: string; effort: string; cap: string; approve?: string }): Partial<FormBody> {
  const clear = editing ? null : undefined;
  return {
    autoApprove: f.approve === 'ask' ? false : f.approve === 'all' ? true : clear,
    ...(f.model ? { provider: f.provider, model: f.model } : { provider: clear, model: clear }),
    effort: f.effort || clear,
    capUsd: f.cap.trim() ? capFrom(f.cap) : clear,
  };
}

/** A job's deliveries with the Discord ids typed in the form in place of those it had. */
export const withDiscord = (deliver: string[], typed: string): string[] => [...deliver.filter((d) => !d.startsWith('discord:')), ...typed.split(/[\s,]+/).filter(Boolean).map((id) => `discord:${id}`)];
const discordOf = (deliver: string[] = []) => deliver.filter((d) => d.startsWith('discord:')).map((d) => d.slice(8)).join(', ');

/** The form. `error` is the server's words for the last save; the page clears it on the next try. */
export function ScheduleForm({ job, folders, providers, deliveries, workflows, error, deliveryError, autoApprove = false, discord = false, onFolder, onSave, onCancel, onDirty }: {
  job?: CronJob; onCancel?: () => void; deliveryError?: string; autoApprove?: boolean;
  /** The Discord mod is on, so a result can go to a channel. */
  discord?: boolean;
  /** Whether anything was typed or picked that is not saved. */
  onDirty?: (dirty: boolean) => void;
  folders: string[]; providers: Provider[]; deliveries: Delivery[]; workflows: Array<{ path: string; name: string }>; error: string;
  onFolder: (cwd: string) => void; onSave: (b: FormBody) => void;
}) {
  const [name, setName] = useState(job?.name ?? '');
  const [schedule, setSchedule] = useState(job?.schedule ?? '');
  const [prompt, setPrompt] = useState(job?.prompt ?? '');
  const [playbook, setPlaybook] = useState(job?.playbook ?? '');
  const [what, setWhat] = useState(job?.script === undefined ? 'chat' : 'script');
  const [script, setScript] = useState(job?.script ?? '');
  const [minutes, setMinutes] = useState(job?.maxMinutes === undefined ? '' : String(job.maxMinutes));
  const [channel, setChannel] = useState(discordOf(job?.deliver));
  const [cwd, setCwd] = useState(job?.cwd ?? folders[0] ?? '');
  const [model, setModel] = useState(job?.model ? `${job.provider ?? ''}:${job.model}` : '');
  const [effort, setEffort] = useState(job?.effort ?? '');
  const [cap, setCap] = useState(job?.capUsd !== undefined ? String(job.capUsd) : '');
  const [approve, setApprove] = useState(approveOf(job));
  const [deliver, setDeliver] = useState<string[] | undefined>(job?.deliver);
  const typed = JSON.stringify([name, schedule, prompt, playbook, what, script, minutes, channel, cwd, model, effort, cap, approve, deliver ?? []]);
  const [atStart] = useState(typed);
  useUnsaved(typed !== atStart, onDirty);
  const cut = model.indexOf(':');
  const provider = cut > 0 ? model.slice(0, cut) : '';
  const efforts = providers.find((p) => p.id === provider)?.efforts ?? [];
  const models = modelGroups(providers, '', (id) => providers.find((p) => p.id === id)?.ready !== false);
  const picked = (id: string) => (deliver ?? []).includes(id);
  const clear = job ? null : undefined;
  const submit = () => onSave({
    name: name.trim(), schedule: schedule.trim(), cwd: cwd.trim(),
    // A save that names the script allows the file as it is now, so it is sent only when this field was changed.
    ...(what === 'script' ? { ...(script.trim() === job?.script ? {} : { script: script.trim() }), maxMinutes: minutes.trim() ? Number(minutes) : clear } : playbook ? { playbook } : { prompt }),
    ...(what === 'script' ? {} : optionFields(!!job, { provider, model: model ? model.slice(cut + 1) : '', effort, cap, approve })),
    ...(deliver || channel.trim() ? { deliver: withDiscord(deliver ?? [], channel) } : {}),
  });
  return (
    <form className="schp-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label>Schedule<input value={schedule} onChange={(e) => setSchedule(e.target.value)} placeholder="every 2h" />
        <span className="hint">One of: 30m (once, after that long), every 2h (repeats), 0 9 * * 1-5 (cron line, local time), 2026-12-08T09:00 (once, local time).</span></label>
      <label>Folder<input list="schp-folders" value={cwd} onChange={(e) => { setCwd(e.target.value); onFolder(e.target.value); }} placeholder="/home/me/project" /></label>
      <datalist id="schp-folders">{folders.map((f) => <option key={f} value={f} />)}</datalist>
      <div className="schp-field">What it runs
        <Dropdown label="What it runs" value={what} onChange={setWhat} options={[{ value: 'chat', label: 'The AI, in a chat' }, { value: 'script', label: 'A script, with no AI' }]} /></div>
      {what === 'script' ? <>
        <label>Script file<input value={script} onChange={(e) => setScript(e.target.value)} placeholder="/home/me/project/check.sh" />
          <span className="hint">The full path of a .sh, .py, .js, .mjs, .cjs or .ps1 file. It runs without asking, as the file is when you save. If the file changes, the job pauses until you press Allow on it.</span>
          <span className="hint">Only this file is checked, not files it opens or starts.</span></label>
        <label>Stop it after, in minutes<input type="number" min={1} max={1440} step={1} value={minutes} onChange={(e) => setMinutes(e.target.value)} onWheel={(e) => e.currentTarget.blur()} placeholder="10" /></label>
      </> : <>
      <div className="schp-field">Playbook
        <Dropdown label="Playbook" value={playbook} onChange={setPlaybook} options={[{ value: '', label: 'None, use the prompt' }, ...workflows.map((w) => ({ value: w.path, label: w.name }))]} /></div>
      {!playbook && <label>Prompt<textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} /></label>}
      <div className="schp-pick">
        <OptionPicker label="Model" options={models} value={model} blank="Chat default" onChange={(v) => { setModel(v); setEffort(''); }} />
        <OptionPicker label="Reasoning" options={efforts} value={effort} blank="Default" onChange={setEffort} />
      </div>
      <div className="schp-field">Approvals
        <Dropdown label="Approvals" value={approve} onChange={setApprove} options={APPROVALS} />
        <span className="hint">{autoLine(autoApprove)}</span></div>
      <label>Most to spend per run, in dollars (optional)<input inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} /></label>
      </>}
      {deliveries.length > 0 && (
        <fieldset><legend>Tell me when a run ends</legend>
          {deliveries.map((d) => <label key={d.id} className="schp-check"><input type="checkbox" checked={picked(d.id)} onChange={(e) => setDeliver((cur) => (e.target.checked ? [...(cur ?? []), d.id] : (cur ?? []).filter((x) => x !== d.id)))} />{d.label}</label>)}
        </fieldset>
      )}
      {(discord || channel) && <label>Discord channel or thread id (optional)<input value={channel} onChange={(e) => setChannel(e.target.value)} />
        <span className="hint">A channel linked with /project, or a thread in it.</span></label>}
      {deliveryError && <p className="schp-error" role="alert">{deliveryError}</p>}
      {error && <p className="schp-error" role="alert">{error}</p>}
      <button type="submit">{job ? 'Save job' : 'Add job'}</button>
      {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
    </form>
  );
}

/** The last list read, so the page opens with its numbers and not blank. */
let known: CronList | undefined;

/** The Schedule page: the list of jobs, one job, or the form. */
export function SchedulePage({ folders, providers, onOpen, detail, onDetail, onDirty }: {
  folders: string[]; providers: Provider[]; onOpen: (sessionId: string) => void; onDirty?: (dirty: boolean) => void;
  /** The open job (`d` of the address), `new` for the empty form. */
  detail: string | null; onDetail: (id: string | null) => void;
}) {
  const [list, setList] = useState(known);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [workflows, setWorkflows] = useState<Array<{ path: string; name: string }>>([]);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  const [deliveryError, setDeliveryError] = useState('');
  const [discord, setDiscord] = useState(false);
  const [editing, setEditing] = useState<string | null>(null); // the job whose form is open; `detail` names it too
  const [fresh, setFresh] = useState(false); // read since the page opened, so a job that is not in the list is really gone
  const reload = () => get<CronList>('/api/cron').then((l) => { known = l; setList(l); setFresh(true); }).catch((e) => setNote(say(e)));
  const folder = (cwd: string) => { if (cwd) get<{ workflows: Array<{ path: string; name: string }> }>(`/api/workflows?cwd=${encodeURIComponent(cwd)}`).then((r) => setWorkflows(r.workflows)).catch(() => setWorkflows([])); };
  useEffect(() => {
    void reload();
    const t = setInterval(() => void reload(), 15_000);
    get<{ mods: Array<{ id: string; kind: string; label?: string; enabled?: boolean }> }>('/api/mods')
      .then((r) => { setDeliveries(r.mods.filter((m) => m.kind === 'delivery' && m.enabled !== false).map((m) => ({ id: m.id, label: m.label ?? m.id }))); setDiscord(r.mods.some((m) => m.id === 'discord' && m.enabled !== false)); }).catch((e) => setDeliveryError(`Could not read the delivery list: ${say(e)}`));
    folder(folders[0] ?? '');
    return () => clearInterval(t);
  }, []);
  const run = (p: Promise<unknown>) => p.then(() => { setNote(''); return reload(); }).catch((e) => setNote(say(e)));
  const [started, setStarted] = useState<Record<string, string>>({});
  // Run now reads the new chat's id, so the row can say "Started." and open it.
  const doAct = (id: string, what: 'run' | 'pause' | 'resume' | 'allow') => void run(act(id, what).then((r) => { if (what === 'run') { const sid = (r as { sessionId?: string } | undefined)?.sessionId; if (sid) setStarted((s) => ({ ...s, [id]: sid })); } }));
  const menu = useRowMenu();
  const go = (id: string | null) => { setError(''); setSaved(false); setEditing(null); onDetail(id); };
  const edit = (j: CronJob) => { go(j.id); setEditing(j.id); folder(j.cwd); };
  const add = () => { go('new'); folder(folders[0] ?? ''); };
  // Right-click, Shift+F10 or the menu key on a job. Remove is on the job's page too.
  const items = (j: CronJob): MenuItem[] => [
    { label: 'Run now', go: () => doAct(j.id, 'run') },
    ...(j.ended ? [] : [{ label: j.paused ? 'Resume' : 'Pause', go: () => doAct(j.id, j.paused ? 'resume' : 'pause') }]),
    { label: 'Edit', go: () => edit(j) },
    '-',
    { label: 'Delete…', danger: true, confirm: { words: `Delete the job "${j.name}"? A run that is going stops. Its past chats stay.`, yes: 'Delete', go: () => void run(remove(j.id)) } },
  ];

  const job = list?.jobs.find((j) => j.id === detail);
  const form = detail === 'new' || (!!job && editing === detail);
  const typed = useRef(false);
  const report = (dirty: boolean) => { typed.current = dirty; onDirty?.(dirty); };
  // the form's Back and Cancel: what was typed goes only after a yes
  const closeForm = () => {
    if (typed.current && !window.confirm(DISCARD)) return;
    if (job) { setError(''); setEditing(null); } else go(null);
  };
  // The keyboard follows: Back returns to the job's row (the button or the browser's), an opened job starts at its Back.
  const was = useRef<string | null>(null);
  useEffect(() => {
    if (editing && editing !== detail) setEditing(null);
    if (detail) {
      was.current = detail;
      if (document.activeElement === document.body) document.querySelector<HTMLElement>('.page .pback button')?.focus();
    } else if (was.current && list) {
      document.querySelector<HTMLElement>(was.current === 'new' ? '.page .pactions button' : `.page [data-id="${CSS.escape(was.current)}"] .ropen`)?.focus();
      was.current = null;
    }
  }, [detail, list]);

  const startedLine = (id: string) => started[id] && <p className="hint" role="status">Started. <button type="button" className="link" onClick={() => onOpen(started[id]!)}>Open the chat</button></p>;
  const notes = <>
    {list?.problem && <p className="schp-error" role="alert">{list.problem}</p>}
    {note &&<p className="schp-error" role="alert">{note}</p>}
    {saved && <p className="hint" role="status">Saved.</p>}
  </>;

  return (
    <Page label="Schedule" wide>
      {menu.node}
      {form ? <>
        <PageHeader title={job ? `Edit ${job.name}` : 'New job'} back={{ label: 'Schedule', onBack: closeForm }} />
        {notes}
        <ScheduleForm key={detail} job={job} folders={folders} providers={providers} deliveries={deliveries} workflows={workflows} error={error} deliveryError={deliveryError} autoApprove={list?.autoApprove} discord={discord} onFolder={folder}
          onCancel={closeForm} onDirty={report}
          onSave={(b) => { setError(''); setSaved(false); void (job ? updateJob(job.id, b) : createJob(b)).then((words) => { if (words) { setError(words); return; } if (job) setEditing(null); else go(null); setSaved(true); void reload(); }); }} />
      </> : job ? (
        <ScheduleJob j={job} deliveries={deliveries} onOpen={onOpen} onBack={() => go(null)} onAct={(w) => doAct(job.id, w)} onEdit={() => edit(job)}
          notes={<>{notes}{startedLine(job.id)}</>}
          onRemove={() => { if (confirm(`Remove ${job.name}? A run that is going stops. Its past chats stay.`)) void run(remove(job.id)).then(() => go(null)); }}
          onMissed={(c) => void setCatchUp(job.id, c).then((words) => { if (words) { setSaved(false); setNote(words); } else { setNote(''); setSaved(true); void reload(); } })} />
      ) : <>
        <PageHeader title="Schedule" line={modeLine(list?.tray ?? true, isDesktop(navigator.userAgent))} actions={<button type="button" className="primary" onClick={add}>New job</button>} />
        {notes}
        {detail ? (
          fresh ? <Empty words="This job is not here any more." action={{ label: 'Back to Schedule', onGo: () => go(null) }} /> : <Card><p className="hint">Loading</p></Card>
        ) : !list ? (!note && <Card><p className="hint">Loading</p></Card>)
          : list.jobs.length === 0 ? <Empty words="No scheduled jobs yet." />
          : (
            <Card list label="Jobs" upTo={list.jobs.findIndex((j) => j.id === was.current)}>
              {list.jobs.map((j) => (
                <ListRow key={j.id} id={j.id} label={j.name} onOpen={() => go(j.id)} onMenu={(e) => menu.open(e, items(j))} tone={toneOf(j.last?.status)} end={lastWords(j)}
                  line={<>{scheduleWords(j.schedule, j.nextAt)}, {j.ended ? 'ended' : j.paused ? 'paused' : /^Once, (?!at )/.test(scheduleWords(j.schedule, j.nextAt)) ? 'not run yet' : `next ${whenWords(j.nextAt, Date.now())}`}{j.autoApprove !== undefined && <>, <span>{approvalWords(j)}</span></>}</>}
                  actions={<button type="button" onClick={() => doAct(j.id, 'run')}>Run now</button>}>
                  {j.last?.why || started[j.id] ? <>{j.last?.why && <p className="hint">{j.last.why}</p>}{startedLine(j.id)}</> : null}
                </ListRow>
              ))}
            </Card>
          )}
      </>}
    </Page>
  );
}
