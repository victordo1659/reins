// Restore preview and apply (spec 5.4). No HTTP and no session.ts import: the routes in server.ts only parse and call these two.
import type { Store } from './store.js';
import { isThere, notCopied } from './restore.js';
import type { PointChoice, PointRow, RestorePreview, RestoreService } from './safety-types.js';

export interface FlowSession { id: string; info(): { cwd: string }; status(): string; choose(c: PointChoice, restored: true): unknown }
export interface FlowDeps { restore: RestoreService; store: Pick<Store, 'readLog'>; keepDays(): number }
export interface FlowReply { status: number; body: unknown }

const WAIT = 'Wait until the AI is done, or press Stop.';
const OTHER = 'Another chat is working in this folder.';
const UNREADABLE = 'Reins could not read what this restore point recorded. Try again.';
const fail = (status: number, error: string): FlowReply => ({ status, body: { error } });

interface Target { cwd: string; pid: string; to: 'before' | 'undo'; commit: string; since: number; seq: number }

/** Spec 5.4 step 1 and 2: the point is this chat's, the target exists. A reply is a refusal. */
async function target(d: FlowDeps, s: FlowSession, pid: unknown, to: unknown): Promise<Target | FlowReply> {
  if (typeof pid !== 'string' || !/^r_[0-9a-f]{8}$/.test(pid)) return fail(400, 'point must be a restore point id.');
  if (to !== 'before' && to !== 'undo') return fail(400, 'to must be before or undo.');
  const rows = d.store.readLog(s.id);
  const row = rows.find((r) => r.type === 'point' && (r.data as PointRow | null)?.id === pid);
  if (!row) return fail(404, 'No such restore point in this chat.');
  const p = row.data as PointRow;
  let commit: string | undefined;
  let since = p.at;
  if (to === 'before') commit = p.before;
  else {
    const c = rows.filter((r) => r.type === 'point_choice' && (r.data as PointChoice | null)?.id === pid && (r.data as PointChoice).undo).pop()?.data as PointChoice | undefined;
    commit = c?.undo;
    since = c?.undoAt ?? 0;
  }
  if (!commit) return fail(404, to === 'before' ? 'This job has no restore point.' : 'There is no restore of this point to undo.');
  const cwd = s.info().cwd;
  if ((await d.restore.timeOf(cwd, commit)) === undefined) return fail(410, `This restore point was removed after ${d.keepDays()} days.`);
  return { cwd, pid, to, commit, since, seq: row.seq };
}
const refused = (x: Target | FlowReply): x is FlowReply => 'status' in x;

const busyWords = (d: FlowDeps, s: FlowSession, cwd: string): string | undefined =>
  s.status() !== 'idle' ? WAIT : d.restore.busy(cwd) ? OTHER : undefined;

export async function preview(d: FlowDeps, s: FlowSession, q: { point?: unknown; to?: unknown; file?: unknown }): Promise<FlowReply> {
  const t = await target(d, s, q.point, q.to);
  if (refused(t)) return t;
  const cur = await d.restore.take(t.cwd, 'preview', undefined, true);
  if ('why' in cur) return fail(500, cur.why);
  const ch = await d.restore.changed(t.cwd, t.commit, cur.commit);
  if ('why' in ch) return fail(500, ch.why);
  if (q.file !== undefined) {
    if (typeof q.file !== 'string' || !ch.files.some((f) => f.path === q.file)) return fail(400, 'file must be a path of the changed files.');
    const patch = await d.restore.filePatch(t.cwd, t.commit, cur.tree, q.file);
    return 'why' in patch ? fail(500, patch.why) : { status: 200, body: patch };
  }
  const had = await d.restore.had(t.cwd, t.commit);
  const now = await d.restore.had(t.cwd, cur.commit);
  if (!had || !now) return fail(500, UNREADABLE);
  const noCopy = notCopied(ch.files, had, now);
  // Not in the folder's copy, yet something is there: Restore does not write over it.
  const there = ch.files.filter((f) => f.was === 'removed' && !noCopy.includes(f.path) && isThere(t.cwd, f.path)).map((f) => f.path);
  const { kept } = d.restore.split(t.cwd, ch.files.filter((f) => f.was === 'added' && !noCopy.includes(f.path)).map((f) => f.path), t.since, had);
  const later = d.store.readLog(s.id).filter((r) => r.type === 'point' && r.seq > t.seq && ((r.data as PointRow | null)?.files.length ?? 0) > 0).length;
  const busy = busyWords(d, s, t.cwd);
  const out: RestorePreview = { point: t.pid, to: t.to, at: t.since, current: cur.tree, files: ch.files, kept: [...kept, ...noCopy, ...there], ...(noCopy.length ? { noCopy } : {}), ...(ch.truncated ? { truncated: true as const } : {}), later, ...(busy ? { busy } : {}) };
  return { status: 200, body: out };
}

export async function apply(d: FlowDeps, s: FlowSession, b: { point?: unknown; to?: unknown; current?: unknown }): Promise<FlowReply> {
  const t = await target(d, s, b.point, b.to);
  if (refused(t)) return t;
  if (typeof b.current !== 'string' || !/^[0-9a-f]{40}$/.test(b.current)) return fail(400, 'current must be the tree id from the preview.');
  const busy = busyWords(d, s, t.cwd);
  if (busy) return fail(409, busy);
  const undo = await d.restore.take(t.cwd, `${t.pid}-undo`, undefined, true);
  if ('why' in undo) return fail(500, undo.why);
  if (undo.tree !== b.current) return fail(409, 'Files changed since you looked. Look again.');
  const ch = await d.restore.changed(t.cwd, t.commit, undo.commit);
  if ('why' in ch) return fail(500, ch.why);
  // Read before anything changes: without them the answer cannot say what stayed.
  const [had, now] = [await d.restore.had(t.cwd, t.commit), await d.restore.had(t.cwd, undo.commit)];
  if (!had || !now) return fail(500, UNREADABLE);
  const res = await d.restore.put(t.cwd, t.commit, undo.commit, t.since);
  if ('why' in res) return fail(500, res.why);
  const choice: PointChoice = { id: t.pid, to: 'restored', at: Date.now(), undo: undo.commit, undoAt: undo.at, ...(res.left.length ? { left: res.left } : {}), ...(res.kept.length ? { kept: res.kept } : {}) };
  s.choose(choice, true);
  const kept = new Set(res.kept);
  // A large file edited since the point is in neither tree, so `put` does not name it: it stayed all the same.
  const stayed = new Set([...kept, ...notCopied(ch.files.filter((f) => f.was !== 'removed'), had, now)]);
  const total = ch.files.filter((f) => !stayed.has(f.path)).length;
  // Deleted since the point, which had no copy of it. One that is still there is in `kept`.
  const gone = notCopied(ch.files.filter((f) => f.was === 'removed' && !kept.has(f.path)), had, []);
  const notBack = [
    ...(res.left.length ? [`Not put back: ${res.left.join(', ')} (in use by another program?).`] : []),
    ...(gone.length ? [`Reins had no copy of ${gone.join(', ')}: ${gone.length === 1 ? 'it was' : 'they were'} too large.`] : []),
  ];
  const words = notBack.length ? `Put back ${total - res.left.length - gone.length} of ${total} files. ${notBack.join(' ')}` : undefined;
  return { status: 200, body: { choice, ...(words ? { words } : {}) } };
}
