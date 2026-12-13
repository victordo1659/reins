// What a user does with Discord's own controls (W39 D4, D5, D8, D12): slash commands, their autocomplete, card buttons, and registering
// the command set. Every check is synchronous and comes before the first callback; the work comes after it.
import { createHash } from 'node:crypto';
import type { Command } from '../../palette.js';
import type { ChannelHost } from '../types.js';
import { commandsFor, commandText, discordName } from './commands.js';
import type { Links } from './links.js';
import { answerOf, appOnly, clip, parseCustomId } from './render.js';
import { isFail, type Sender } from './rest.js';

export interface InteractionCtx {
  host: ChannelHost;
  sender: Sender;
  cfg: { guild: string; users: string[] };
  appId(): string | undefined;                                   // from READY
  links: Links;
  /** state.json's `commands` sha and its save (false: the bridge stopped). */
  commandsSha(): string | undefined; saveCommandsSha(sha: string): boolean;
  linkedCwd(channelId: string): string | undefined;              // a linked channel cleared by its privacy check
  boundChat(threadId: string): string | undefined;               // a live binding whose thread and channel are cleared
  parentOf(threadId: string): Promise<string | undefined>;       // cached parent_id
  checkPrivate(channelId: string): Promise<{ ok: true; who: string } | { ok: false }>;
  makeThread(channelId: string, name: string): Promise<string | undefined>;   // type 11, then joins
  bind(threadId: string, chatId: string, channelId: string): boolean;         // writes links.json, asks outbound for the status line
  link(channelId: string, cwd: string): boolean;                               // writes links.json
  fromDiscord(chatId: string, seqs: number[]): void;                           // hands seqs to outbound (T8; a no-op until then)
  setStatus(words: string): void;
}

type Option = { name?: unknown; value?: unknown; focused?: unknown };
type Interaction = {
  id: string; token: string; type: number; channel_id: string; application_id?: unknown; guild_id?: unknown;
  member?: { user?: { id?: unknown } }; channel?: { parent_id?: string };
  data: { name?: unknown; custom_id?: unknown; options?: Option[] };
};
type Choice = { label: string; value: string };

const USE = 'Use this in a thread of a linked channel. Link a channel with /project.';
const PRIVATE = 'Reins links only a private channel: deny View Channel to @everyone, then run /project again.';
const UNKNOWN_PROJECT = 'That project is not known to Reins any more. Pick again.';
const HAS_CHAT = 'This thread already has a chat. Start a new thread for another.';
const CHAT_GONE = 'This chat is no longer in Reins. Start a new thread for a new chat.';
const NO_THREAD = 'Reins could not make a thread here.';
const UNWRITTEN = 'links.json could not be written. Check the Reins folder, then restart.';
const ANSWERED = 'This was already answered.';
const NOT_OPEN = 'This question is no longer open.';
const IN_APP = 'Request changes in the Reins app.';
const APP_ONLY = 'Answer this in the Reins app.';
const DONE = 'Done.';
const EPHEMERAL = 64;

const projectKey = (cwd: string) => createHash('sha1').update(cwd).digest('hex').slice(0, 16);
const str = (x: unknown) => (typeof x === 'string' ? x : '');
/** Redacted, cut, and redacted again (a cut can split a key in two). */
const words = (ctx: InteractionCtx, s: string, n = 1900) => ctx.host.redact(clip(ctx.host.redact(s), n));

// How each question was settled, as far as this process saw: the 409 words are the same for an answer and a close.
const settled = new WeakMap<ChannelHost, Map<string, string>>();
function watch(host: ChannelHost): Map<string, string> {
  let seen = settled.get(host);
  if (seen) return seen;
  const map = (seen = new Map<string, string>());
  settled.set(host, map);
  host.onRow((row) => {
    if (row.type !== 'answer' && row.type !== 'question_closed') return;
    map.set(str((row.data as { questionId?: unknown }).questionId), row.type);
    if (map.size > 500) map.delete(map.keys().next().value!); // ponytail: the newest 500; an older one reads as "no longer open"
  });
  return map;
}

/** The linked channel `channel` is, or is a thread of. */
async function homeOf(ctx: InteractionCtx, d: Interaction): Promise<{ channel: string; cwd: string } | undefined> {
  let channel = d.channel_id;
  let cwd = ctx.linkedCwd(channel);
  if (cwd === undefined) {
    const parent = ctx.links.bindingOf(channel)?.channel ?? d.channel?.parent_id ?? await ctx.parentOf(channel);
    if (parent === undefined) return undefined;
    cwd = ctx.linkedCwd((channel = parent));
  }
  return cwd === undefined ? undefined : { channel, cwd };
}

async function act(ctx: InteractionCtx, chat: string, action: string, body: Record<string, unknown>) {
  const r = await ctx.host.act(chat, action, body);
  if (r.ok) ctx.fromDiscord(chat, r.seqs);
  return r;
}

async function newThread(ctx: InteractionCtx, d: Interaction): Promise<string> {
  const home = await homeOf(ctx, d);
  if (!home) return USE;
  return (await ctx.makeThread(home.channel, 'New chat')) ? DONE : NO_THREAD;
}

async function resume(ctx: InteractionCtx, d: Interaction, id: string): Promise<string> {
  if (ctx.links.bindingOf(d.channel_id)) return HAS_CHAT;
  const home = await homeOf(ctx, d);
  if (!home) return USE;
  const chat = ctx.host.chat(id);
  if (!chat || chat.cwd !== home.cwd) return CHAT_GONE;
  const taken = () => { const t = ctx.links.threadOf(id); return t === undefined ? undefined : `That chat is already in <#${t}>.`; };
  const already = taken();
  if (already) return already;
  const thread = home.channel === d.channel_id ? await ctx.makeThread(home.channel, clip(ctx.host.redact(chat.title), 100) || 'Chat') : d.channel_id;
  if (!thread) return NO_THREAD;
  if (home.channel !== d.channel_id) await ctx.sender.join(thread);
  return ctx.bind(thread, id, home.channel) ? DONE : taken() ?? UNWRITTEN;
}

async function project(ctx: InteractionCtx, d: Interaction, key: string): Promise<string> {
  const found = ctx.host.projects().find((p) => projectKey(p.cwd) === key);
  if (!found) return UNKNOWN_PROJECT;
  const check = await ctx.checkPrivate(d.channel_id);
  if (!check.ok) return PRIVATE;
  if (!ctx.link(d.channel_id, found.cwd)) return UNWRITTEN;
  return `This channel is linked to ${found.name}. Each new thread here is a new chat in that folder. Who can see it: ${check.who}.`;
}

/** The words that answer a command. */
async function command(ctx: InteractionCtx, d: Interaction): Promise<string> {
  const name = str(d.data.name);
  const options = d.data.options ?? [];
  const value = (option: string) => str(options.find((o) => o.name === option)?.value);
  if (name === 'project') return project(ctx, d, value('folder'));
  if (name === 'resume') return resume(ctx, d, value('chat'));
  const open = ctx.host.commands().find((c) => c.name === name)?.open;
  if (open === 'new-chat') return newThread(ctx, d);
  const chat = ctx.boundChat(d.channel_id);
  if (chat === undefined) return USE;
  if (open === 'help') return 'Type / to see every command.';
  if (open === 'marketplace') return 'Open Add-ons in the Reins app.';
  if (name === 'approval') {
    const auto = value('mode') === 'auto';
    const r = await act(ctx, chat, 'settings', { autoApprove: auto });
    return r.ok ? `Auto-approve is ${auto ? 'on' : 'off'} for every Reins chat.` : r.error;
  }
  // a playbook's or skill's own command: back from Discord's spelling to the palette's
  const item = () => {
    const cwd = ctx.host.chat(chat)?.cwd;
    if (cwd === undefined || ctx.host.commands().some((c) => c.name === name)) return name;
    return ctx.host.items(cwd).find((i) => i.chip !== 'tags' && discordName(i.name) === name)?.name ?? name;
  };
  const text = name === 'use' ? commandText(value('item').replace(/^\//, ''), value('text')) : commandText(item(), str(options[0]?.value));
  const r = await act(ctx, chat, 'message', { text });
  return r.ok ? DONE : r.error;
}

/** Choices for the focused option. Synchronous: autocomplete is never deferred, so the thread's parent is the one the interaction names. */
function choices(ctx: InteractionCtx, d: Interaction): Choice[] {
  const name = str(d.data.name);
  const focused = d.data.options?.find((o) => o.focused);
  if (!focused) return [];
  const typed = str(focused.value);
  const has = (s: string) => s.toLowerCase().includes(typed.toLowerCase());
  const { host } = ctx;
  if (name === 'project') {
    return host.projects().filter((p) => has(p.name) || has(p.cwd)).map((p) => ({ label: `${p.name} (${clip(p.cwd, 80)})`, value: projectKey(p.cwd) }));
  }
  if (name === 'resume') {
    const parent = ctx.links.bindingOf(d.channel_id)?.channel ?? d.channel?.parent_id;
    const cwd = ctx.linkedCwd(d.channel_id) ?? (parent === undefined ? undefined : ctx.linkedCwd(parent));
    const age = (at: number) => {
      const m = Math.max(0, Math.floor((host.now() - at) / 60_000));
      return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
    };
    return host.chats().filter((c) => c.cwd === cwd && ctx.links.threadOf(c.id) === undefined && has(c.title))
      .map((c) => ({ label: `${clip(c.title, 70)} . ${c.status} . ${age(c.updatedAt)}`, value: c.id }));
  }
  const chat = ctx.boundChat(d.channel_id);
  if (chat === undefined) return [];
  if (name === 'use') {
    const cwd = host.chat(chat)?.cwd;
    return cwd === undefined ? [] : host.items(cwd).filter((i) => has(i.name)).map((i) => ({ label: i.line ? `${i.name}: ${i.line}` : i.name, value: i.name }));
  }
  const arg = host.commands().find((c) => c.name === name)?.arg;
  return arg === undefined ? [] : host.suggest(chat, arg, typed);
}

async function press(ctx: InteractionCtx, d: Interaction, app: string): Promise<void> {
  const at = parseCustomId(d.data.custom_id);
  if (!at || ctx.boundChat(d.channel_id) !== at.chat) return;
  const seen = watch(ctx.host);
  const why = () => (seen.get(at.question) === 'answer' ? ANSWERED : NOT_OPEN);
  const tell = async (content: string) => { await ctx.sender.callback(d.id, d.token, { type: 4, data: { content: words(ctx, content), flags: EPHEMERAL } }); };
  const question = ctx.host.questions(at.chat).find((q) => q.id === at.question);
  if (!question) return tell(why());
  if (appOnly(question)) return tell(APP_ONLY);
  const answer = answerOf(str(question.kind), at.index);
  if (answer === undefined) return;
  if (answer === null) return tell(IN_APP);
  if (isFail(await ctx.sender.callback(d.id, d.token, { type: 6 }))) return;
  const r = await act(ctx, at.chat, 'answer', { questionId: at.question, answer });
  // a follow-up: after type 6, editOriginal would rewrite the card itself
  if (!r.ok) await ctx.sender.followup(app, d.token, { content: words(ctx, r.status === 409 ? why() : r.error), flags: EPHEMERAL });
}

/** One INTERACTION_CREATE (types 2, 3, 4). Never throws; never awaits anything before its callback. */
export async function handleInteraction(ctx: InteractionCtx, raw: unknown): Promise<void> {
  try {
    const d = raw as Interaction;
    const app = ctx.appId();
    if (!d?.data || typeof d.id !== 'string' || typeof d.token !== 'string' || typeof d.channel_id !== 'string') return;
    if (app === undefined || d.application_id !== app || d.guild_id !== ctx.cfg.guild) return;
    const allowed = ctx.cfg.users.includes(str(d.member?.user?.id));
    watch(ctx.host);
    if (d.type === 4) {
      // a value is sent back as it is, so one Discord cannot hold, or one with a key in it, is left out rather than changed
      const list = !allowed ? [] : choices(ctx, d)
        .filter((c) => c.value && c.value.length <= 100 && ctx.host.redact(c.value) === c.value)
        .slice(0, 25).map((c) => ({ name: words(ctx, c.label, 100), value: c.value }));
      await ctx.sender.callback(d.id, d.token, { type: 8, data: { choices: list } });
      return;
    }
    if (!allowed) return;
    if (d.type === 3) return await press(ctx, d, app);
    if (d.type !== 2) return;
    // Refused (the token is too old, say, on a replay): the user saw it fail, so nothing runs.
    if (isFail(await ctx.sender.callback(d.id, d.token, { type: 5, data: { flags: EPHEMERAL } }))) return;
    let content: string;
    try { content = await command(ctx, d); } catch { content = 'Internal error.'; }
    await ctx.sender.editOriginal(app, d.token, { content: words(ctx, content) });
  } catch { /* one interaction never costs the bridge */ }
}

/** Builds the set (T5), PUTs it when the sha differs, saves the sha, writes skipped commands to status. */
export async function registerCommands(ctx: InteractionCtx, registry: Command[]): Promise<void> {
  try {
    watch(ctx.host); // the bridge calls this at READY, before any card can be pressed
    const app = ctx.appId();
    if (app === undefined) return;
    const set = commandsFor(ctx.host, ctx.links, registry, app, ctx.cfg.guild);
    if (set.skipped.length) ctx.setStatus(words(ctx, set.skipped.map((s) => `The command /${s.name} is not in Discord: ${s.why}.`).join(' ')));
    if (set.sha === ctx.commandsSha()) return;
    const r = await ctx.sender.putCommands(app, ctx.cfg.guild, set.list);
    if (!isFail(r)) ctx.saveCommandsSha(set.sha);
    else if (r.status >= 400) ctx.setStatus(words(ctx, `Discord refused the command list (${r.status}: ${r.message}).`)); // else not reached: the next READY tries again
  } catch { /* as above */ }
}
