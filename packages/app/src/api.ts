import type { Media } from '@reins/core';
import { WATCH } from '../../core/src/watch.js';
import type { JobState } from '@reins/server/job-queue.js';
import type { RunningBody } from './runningRows.js';
import type { PointChoice, RestorePreview } from '@reins/server/safety-types.js';
import type { Changes } from './changes.js';
import { listenLive } from './live.js';
import type { ParallelView, RunSpec } from './parallel.js';
import type { PlainSpec } from './parallelPlain.js';

const KEY = 'reins-token';
let token: string | null = null;

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly body: any) {
    super(message);
  }
}

/** `fetch`, with plain words when nothing answered at all (the browser says "TypeError: Failed to fetch"): an ApiError with status 0. A cancelled call stays as it is. */
export const reach = (path: string, init?: RequestInit): Promise<Response> =>
  fetch(path, init).catch((e: unknown) => { throw e instanceof TypeError ? new ApiError(0, WATCH.unreached, {}) : e; });

export function initToken(): string | null {
  const h = new URLSearchParams(location.hash.slice(1));
  const given = h.get('token');
  if (given) {
    sessionStorage.setItem(KEY, given);
    h.delete('token');
    const rest = h.toString();
    history.replaceState(null, '', location.pathname + location.search + (rest ? `#${rest}` : ''));
  }
  token = sessionStorage.getItem(KEY);
  return token;
}

/** W59: the chat in a new window. The token goes along because `noopener` gives the window no sessionStorage; `initToken` takes it out of the address at once. */
export function openChatWindow(id: string): void {
  window.open(`${location.pathname}#${new URLSearchParams({ token: token ?? '', s: id, v: 'sessions', w: '1' })}`, '_blank', 'popup,noopener,width=1100,height=800');
}

async function call<T>(method: string, path: string, body?: unknown, init?: RequestInit): Promise<T> {
  const res = await reach(path, {
    method,
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, json?.error ?? res.statusText, json);
  return json as T;
}

export const get = <T>(path: string) => call<T>('GET', path);
export const post = <T = unknown>(path: string, body: unknown = {}) => call<T>('POST', path, body);
export const put = <T = unknown>(path: string, body: unknown, init?: RequestInit) => call<T>('PUT', path, body, init);
export const del = <T = unknown>(path: string) => call<T>('DELETE', path);
let lastChange: Promise<unknown> = Promise.resolve();
/** Change a part of a setting that holds many things (a map, a list). `change` gets what is stored now, one change after the other, so what another window saved stays. */
export function changeSetting<T>(key: string, change: (now: T | undefined) => T): Promise<unknown> {
  const mine = lastChange.then(async () => put('/api/restore/settings', { key, value: change((await get<Record<string, T | undefined>>('/api/restore/settings'))[key]) }));
  lastChange = mine.catch(() => undefined);
  return mine;
}
/** A file the server sends as itself (a mod's logo), read with the token: an <img> cannot send one. */
export async function getBlob(path: string): Promise<Blob> {
  const res = await reach(path, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new ApiError(res.status, res.statusText, {});
  return res.blob();
}
const urls = new Map<string, Promise<string>>();
/** An object URL for a file the server sends as itself (a mod's logo, a chat's media), read once per path with the token: an <img> or <audio> cannot send one. A failed read is forgotten so the next look asks again. */
export function blobUrl(path: string): Promise<string> {
  let p = urls.get(path);
  if (!p) {
    p = getBlob(path).then((b) => URL.createObjectURL(b));
    urls.set(path, p);
    p.catch(() => urls.delete(path));
  }
  return p;
}
/** Drops a cached object url and releases it, for a sound that will not play again. */
export function forgetBlobUrl(path: string): void {
  const p = urls.get(path);
  urls.delete(path);
  void p?.then((u) => URL.revokeObjectURL(u), () => {});
}
/** Where a stored attachment is read. */
export const mediaPath = (sha: string) => `/api/media/${sha}`;
export interface LinkPreview { title?: string; site?: string; description?: string; image?: Media }
/** The title and picture of a web page; `{}` when it has none or cannot be read. */
export const linkPreview = (url: string) => get<LinkPreview>(`/api/link/preview?url=${encodeURIComponent(url)}`);
/** A picture, video or sound in the chat's folder, by the path a reply names. */
export const fileMedia = (session: string, path: string) => get<Media>(`/api/files/media?session=${encodeURIComponent(session)}&path=${encodeURIComponent(path)}`);
/** Store a file the user picked: its bytes as the body, its name in a header. The server answers the ref. */
export async function uploadMedia(file: File): Promise<Media> {
  const res = await reach('/api/media', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'x-name': encodeURIComponent(file.name) }, body: file });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, json?.error ?? res.statusText, json);
  return json as Media;
}
/** Read aloud: the server makes the sound with the speak tool and answers its media ref. */
export const speak = (id: string, text: string, lang?: string) => post<{ media: Media }>(`/api/sessions/${id}/speak`, { text, ...(lang ? { lang } : {}) }).then((r) => r.media);
/** Voice input: the text of a stored recording. */
export const transcribe = (id: string, sha: string) => post<{ text: string }>(`/api/sessions/${id}/transcribe`, { media: sha }).then((r) => r.text);
export const sendCard = (id: string, kind: 'steer' | 'now' | 'skip' | 'stop', text = '') => post(`/api/sessions/${id}/card`, { kind, text });
/** `/goal`: `text` is the goal, 'clear' clears it. `send` false only sets it (the chat's text is not sent as a message). */
export const setGoal = (id: string, text: string, send?: boolean) => post(`/api/sessions/${id}/goal`, { text, ...(send === undefined ? {} : { send }) });
export const answerQuestion =(id: string, questionId: string, answer: string) => post(`/api/sessions/${id}/answer`, { questionId, answer });
export const readBranch = (id: string) => get<{ branch?: string }>(`/api/sessions/${id}/branch`).then((r) => r.branch);
export const readChanges = (id: string) => get<Changes>(`/api/sessions/${id}/changes`);
export const readDiff = (id: string, file: string) => get<{ diff: string; truncated?: true }>(`/api/sessions/${id}/changes?file=${encodeURIComponent(file)}`);
export const readFileText = (id: string, file: string) => get<{ text: string } | { over: true; size: number } | { binary: true } | { gone: true }>(`/api/sessions/${id}/changes?file=${encodeURIComponent(file)}&text=1`);
export const parallelRuns =() => get<{ runs: ParallelView[] }>('/api/parallel').then((r) => r.runs);
export const jobState = () => get<JobState>('/api/jobs');
export interface BgView { id: string; sessionId: string; name: string; state: 'running' | 'ended'; startedAt: number; lastLine: string; log: string }
/** The background items now (one chat's when `session` is given); `holds` are who holds the computer. */
/** Close archives (the engine stops; the chat moves under Archived). A message or `unarchiveChat` brings it back. `deleteChat` is for good. */
export const archiveChat = (id: string) => post(`/api/sessions/${encodeURIComponent(id)}/close`);
export const unarchiveChat = (id: string) => post(`/api/sessions/${encodeURIComponent(id)}/unarchive`);
/** Pinned chats sit at the top of the Chats list. Every open window hears of it from the stream. */
export const pinChat = (id: string, on: boolean) => post(`/api/sessions/${encodeURIComponent(id)}/${on ? 'pin' : 'unpin'}`);
/** `left`: conversation files that could not be removed from disk. */
export const deleteChat = (id: string) => del<{ left?: string[] }>(`/api/sessions/${encodeURIComponent(id)}`);
/** Removes a playbook file for good (no trash). */
export const deletePlaybook = (id: string, path: string) => del(`/api/sessions/${encodeURIComponent(id)}/workflow?path=${encodeURIComponent(path)}`);
/** Forgets a parallel run's record; its chats stay. */
export const forgetRun = (id: string) => post(`/api/parallel/${encodeURIComponent(id)}/forget`);
export const backgroundItems =(session?: string) => get<{ items: BgView[] }>(`/api/background${session ? `?session=${encodeURIComponent(session)}` : ''}`).then((r) => r.items.filter((i) => i.state === 'running'));
export const backgroundHolds = () => get<{ holds: Array<{ name: string; sessionId: string; words: string }> }>('/api/background/count').then((r) => r.holds);
export const stopBackground = (id: string) => post(`/api/background/${id}/stop`);
/** The Running page's one body, the tail of a background job's log, and a hold's stop (Take back control). */
export const runningState = () => get<RunningBody>('/api/running');
export const backgroundLog = (id: string) => get<{ text: string; cut?: true }>(`/api/background/${id}/log`);
export const takeBack = (name: string) => post(`/api/holds/${name}/stop`);
export const choosePoint = (id: string, point: string, to: 'kept' | 'revised') => post(`/api/sessions/${id}/choose`, { point, to });
export const previewRestore = (id: string, point: string, to: 'before' | 'undo') => get<RestorePreview>(`/api/sessions/${id}/restore?point=${encodeURIComponent(point)}&to=${to}`);
/** One file of a preview, as it changed since the target (Restore reverses it). */
export const restorePatch = (id: string, point: string, to: 'before' | 'undo', file: string) => get<{ patch: string; truncated?: true }>(`/api/sessions/${id}/restore?point=${encodeURIComponent(point)}&to=${to}&file=${encodeURIComponent(file)}`);
export const applyRestore = (id: string, b: { point: string; to: 'before' | 'undo'; current: string }) => post<{ choice: PointChoice; words?: string }>(`/api/sessions/${id}/restore`, b);
export const checkNow = (id: string, point: string) => post(`/api/sessions/${id}/check`, { point });
export const saveChatDraft = (cwd: string, sessionId: string, upTo: number) => post<{ draft: { id: string } }>('/api/drafts', { cwd, sessionId, upTo });
export const answerJob = (id: string, answer: 'start' | 'wait') => post('/api/jobs/answer', { id, answer });
/** W48: the park state. `items` are the open ones only (not resumed or dismissed). */
export interface ParkItemView {
  key: string; sessionId: string; what: 'turn' | 'run' | 'parallel' | 'background' | 'scheduled'; title: string; how: 'parked' | 'sudden'; at: number;
  runId?: string; parallelId?: string; bg?: { command: string; cwd: string; name: string }; calls?: string[];
  /** W66: the agent ended its own turn for the park; that turn may still be ending. */
  wrapped?: true;
}
export interface ParkMissed { job: string; name: string; at: number; done: 'ran once now' | 'skipped' }
export interface ParkView { parked: boolean; how?: 'parked' | 'sudden'; at?: number; items: ParkItemView[]; missed: ParkMissed[]; stopped?: { at: number; words: string; about: boolean } }
export const parkState = () => get<ParkView>('/api/park');
/** `open`: the chats in the app's tabs, so each gets a note even when idle. */
export const park = (open?: string[]) => post<ParkView>('/api/park', open ? { open } : {});
/** W67: parks this one chat; every other chat goes on. */
export const parkChat = (only: string) => post<ParkView>('/api/park', { only });
export const unpark = () => post<ParkView>('/api/park/unpark');
export const parkItem = (key: string, act: 'resume' | 'dismiss') => post<ParkView>(`/api/park/items/${encodeURIComponent(key)}`, { act });
export const dismissAllPark = () => post<ParkView>('/api/park/dismiss-all');
export const stopAll = (id: string) => post<{ stopped: string[]; idle: string[] }>(`/api/parallel/${id}/stop`);
export const resumeAll = (id: string) => post<{ results: unknown }>(`/api/parallel/${id}/resume`);
export const setCap = (id: string, usd: number | null) => post(`/api/parallel/${id}/cap`, { usd });
/** What a preview says: a plain folder is `notRepo`; `dirty`, `install` and `check` come only with a spec. */
export type RunPreview = { repo: string; spec: RunSpec; dirty?: string[]; install?: string; check?: string } | { notRepo: true };
export const previewRun = (cwd: string, body: { file: string } | { spec: PlainSpec }) => post<RunPreview>('/api/parallel/preview', { cwd, ...body });
export const startRun = (cwd: string, spec: RunSpec | PlainSpec) => post<{ id: string }>('/api/parallel/start', { cwd, spec });
/** `files` is the list the form showed; the server refuses when the folder no longer matches it. */
export const saveWork = (cwd: string, files: string[]) => post<{ ok: true }>('/api/parallel/save', { cwd, files });
export const mergeRun = (id: string) => post<{ phase: 'merging' }>(`/api/parallel/${id}/merge`, {});
export const cleanRun = (id: string) => post<{ removed: string[]; kept: Array<{ name: string; why: string }>; forgotten: boolean }>(`/api/parallel/${id}/clean`, {});
/** `first`: the chats on screen, whose rows come before those of the others. */
export const stream = (after: string, first: string[] = []) => listenLive(new EventSource(`/api/stream?token=${encodeURIComponent(token ?? '')}&after=${encodeURIComponent(after)}&first=${encodeURIComponent(first.join())}`));
