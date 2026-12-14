// Slash commands, typed commands, autocomplete and cards (W39 D4, D5, D8, D12, T12).
import { createHash, randomUUID } from 'node:crypto';
import type { Command } from '../../palette.js';
import type { ChannelHost } from '../types.js';
import { commandsFor, commandText, discordName, type CommandOption } from './commands.js';
import type { Links } from './links.js';
import { answerOf, appOnly, clip, Live, parseCustomId } from './render.js';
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
  typedAllowed(channel: string, parent?: string): boolean;      // a cleared linked channel or one of its threads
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
  data: { name?: unknown; custom_id?: unknown; options?: Option[]; component_type?: unknown; values?: unknown };
};
type Choice = { label: string; value: string };
type Place = { channel: string; parent?: string };
type Reply = string | string[];
type Picker = { place: Place; user: string; until: number; name: string; text: string; options: Choice[]; option: CommandOption };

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
const EXPIRED = 'This menu expired. Type the command again.';
const PICKER_MS = 10 * 60_000;
const DEFER_MS = 1800;
const PICKER_ID = /^p:([\da-f-]{36}):([01])$/;
const pickers = new WeakMap<InteractionCtx, Map<string, Picker>>();

const projectKey = (cwd: string) => createHash('sha1').update(cwd).digest('hex').slice(0, 16);
const str = (x: unknown) => (typeof x === 'string' ? x : '');
/** Redacted, cut, and redacted again (a cut can split a key in two). */
const words = (ctx: InteractionCtx, s: string, n = 1900) => ctx.host.redact(clip(ctx.host.redact(s), n));
const replyParts = (ctx: InteractionCtx, reply: Reply) => (typeof reply === 'string' ? [reply] : reply).map((s) => words(ctx, s));
const commandList = (ctx: InteractionCtx) => commandsFor(ctx.host, ctx.links, ctx.host.commands(), ctx.appId() ?? '', ctx.cfg.guild).list;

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
async function homeOf(ctx: InteractionCtx, place: Place): Promise<{ channel: string; cwd: string } | undefined> {
  let channel = place.channel;
  let cwd = ctx.linkedCwd(channel);
  if (cwd === undefined) {
    const parent = ctx.links.bindingOf(channel)?.channel ?? place.parent ?? await ctx.parentOf(channel);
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

async function newThread(ctx: InteractionCtx, place: Place): Promise<string> {
  const home = await homeOf(ctx, place);
  if (!home) return USE;
  return (await ctx.makeThread(home.channel, 'New chat')) ? DONE : NO_THREAD;
}

async function resume(ctx: InteractionCtx, place: Place, id: string): Promise<string> {
  if (ctx.links.bindingOf(place.channel)) return HAS_CHAT;
  const home = await homeOf(ctx, place);
  if (!home) return USE;
  const chat = ctx.host.chat(id);
  if (!chat || chat.cwd !== home.cwd) return CHAT_GONE;
  const taken = () => { const t = ctx.links.threadOf(id); return t === undefined ? undefined : `That chat is already in <#${t}>.`; };
  const already = taken();
  if (already) return already;
  const thread = home.channel === place.channel ? await ctx.makeThread(home.channel, clip(ctx.host.redact(chat.title), 100) || 'Chat') : place.channel;
  if (!thread) return NO_THREAD;
  if (home.channel !== place.channel) await ctx.sender.join(thread);
  return ctx.bind(thread, id, home.channel) ? DONE : taken() ?? UNWRITTEN;
}

async function project(ctx: InteractionCtx, channel: string, key: string): Promise<string> {
  const found = ctx.host.projects().find((p) => projectKey(p.cwd) === key);
  if (!found) return UNKNOWN_PROJECT;
  const check = await ctx.checkPrivate(channel);
  if (!check.ok) return PRIVATE;
  if (!ctx.link(channel, found.cwd)) return UNWRITTEN;
  return `This channel is linked to ${found.name}. Each new thread here is a new chat in that folder. Who can see it: ${check.who}.`;
}

/** Common command dispatch. Values are resolved by the caller before a command runs. */
async function command(ctx: InteractionCtx, place: Place, name: string, value: string, text = ''): Promise<Reply> {
  if (name === 'project') return project(ctx, place.channel, value);
  if (name === 'resume') return resume(ctx, place, value);
  const open = ctx.host.commands().find((c) => c.name === name)?.open;
  if (open === 'new-chat') return newThread(ctx, place);
  const chat = ctx.boundChat(place.channel);
  if (open === 'help') {
    if (chat === undefined && !await homeOf(ctx, place)) return USE;
    const list = new Live();
    for (const c of commandList(ctx)) list.text(`/${c.name} · ${c.description}`);
    return list.take();
  }
  if (chat === undefined) return USE;
  if (open === 'marketplace') return 'Open Add-ons in the Reins app.';
  if (name === 'approval') {
    const auto = value === 'auto';
    const r = await act(ctx, chat, 'settings', { autoApprove: auto });
    return r.ok ? `Auto-approve is ${auto ? 'on' : 'off'} for every Reins chat.` : r.error;
  }
  // a playbook's or skill's own command: back from Discord's spelling to the palette's
  const item = () => {
    const cwd = ctx.host.chat(chat)?.cwd;
    if (cwd === undefined || ctx.host.commands().some((c) => c.name === name)) return name;
    return ctx.host.items(cwd).find((i) => i.chip !== 'tags' && discordName(i.name) === name)?.name ?? name;
  };
  const message = name === 'use' ? commandText(value.replace(/^\//, ''), text) : commandText(item(), value);
  const r = await act(ctx, chat, 'message', { text: message });
  return r.ok ? DONE : r.error;
}

const run = (ctx: InteractionCtx, place: Place, name: string, value: string, text?: string) =>
  command(ctx, place, name, value, text).catch(() => 'Internal error.');

/** Choices for the focused option. Synchronous: autocomplete is never deferred, so the thread's parent is the one the interaction names. */
function choices(ctx: InteractionCtx, place: Place, name: string, typed: string, option?: CommandOption): Choice[] {
  const has = (s: string) => s.toLowerCase().includes(typed.toLowerCase());
  const matches = (c: Choice) => has(c.label) || has(c.value);
  const { host } = ctx;
  if (option?.choices) return option.choices.map((c) => ({ label: c.name, value: c.value })).filter(matches);
  if (name === 'project') {
    return host.projects().flatMap((p) => {
      const c = { label: `${p.name} (${clip(p.cwd, 80)})`, value: projectKey(p.cwd) };
      return matches(c) || has(p.cwd) ? [c] : [];
    });
  }
  if (name === 'resume') {
    const parent = ctx.links.bindingOf(place.channel)?.channel ?? place.parent;
    const cwd = ctx.linkedCwd(place.channel) ?? (parent === undefined ? undefined : ctx.linkedCwd(parent));
    const age = (at: number) => {
      const m = Math.max(0, Math.floor((host.now() - at) / 60_000));
      return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
    };
    return host.chats().filter((c) => c.cwd === cwd && ctx.links.threadOf(c.id) === undefined).flatMap((c) => {
      const pick = { label: `${clip(c.title, 70)} . ${c.status} . ${age(c.updatedAt)}`, value: c.id };
      return matches(pick) || has(c.title) ? [pick] : [];
    });
  }
  const chat = ctx.boundChat(place.channel);
  if (chat === undefined) return [];
  if (name === 'use') {
    const cwd = host.chat(chat)?.cwd;
    return cwd === undefined ? [] : host.items(cwd).map((i) => ({ label: i.line ? `${i.name}: ${i.line}` : i.name, value: i.name })).filter(matches);
  }
  const arg = host.commands().find((c) => c.name === name)?.arg;
  return arg === undefined ? [] : host.suggest(chat, arg, typed);
}

const safeChoices = (ctx: InteractionCtx, list: Choice[]) => list.filter(({ value }) =>
  value && value.length <= 100 && ctx.host.redact(value) === value);

/** A picker card: the menu is kept for its presses. undefined: there is nothing to pick. */
function pickerCard(ctx: InteractionCtx, place: Place, user: string, name: string, option: CommandOption, options: Choice[], text: string, notice: string, what = option.name) {
  const placeholder = `Pick a ${what}`;
  const list = options.slice(0, 25);
  if (!list.length) return undefined;
  let menus = pickers.get(ctx);
  if (!menus) pickers.set(ctx, (menus = new Map()));
  const now = ctx.host.now();
  for (const [id, menu] of menus) if (menu.until <= now) menus.delete(id);
  const id = randomUUID();
  menus.set(id, { place, user, until: now + PICKER_MS, name, text, options: list, option });
  const more = options.length > list.length ? `\nShowing ${list.length} of ${options.length}: type /${name} and part of the name to find the rest.` : '';
  return {
    id, menus,
    body: {
      content: words(ctx, `${notice}${placeholder} for /${name}.${more}`),
      components: [
        { type: 1, components: [{ type: 3, custom_id: `p:${id}:0`, placeholder: words(ctx, placeholder, 100),
          options: list.map(({ label, value }) => ({ label: words(ctx, label, 100) || value, value })) }] },
        { type: 1, components: [{ type: 2, custom_id: `p:${id}:1`, label: 'Cancel', style: 2 }] },
      ],
    },
  };
}

/** /model with no name: its providers first when there is more than one (owner: hundreds of models are too many for one list). */
function providerStep(options: Choice[]): Choice[] | undefined {
  const by = new Map<string, string>();
  for (const c of options) {
    const at = c.value.indexOf(':');
    if (at > 0 && !by.has(c.value.slice(0, at))) by.set(c.value.slice(0, at), /\(([^()]*)\)$/.exec(c.label)?.[1] ?? c.value.slice(0, at));
  }
  return by.size > 1 ? [...by].map(([id, label]) => ({ label, value: `${id}:` })) : undefined;
}

async function postPicker(ctx: InteractionCtx, place: Place, user: string, name: string, option: CommandOption, options: Choice[], text: string, notice: string, whole = false) {
  const permit = () => ctx.typedAllowed(place.channel, place.parent) ? undefined : USE;
  const providers = name === 'model' && !notice && whole ? providerStep(options) : undefined;
  const card = pickerCard(ctx, place, user, name, option, providers ?? options, text, notice, providers ? 'provider' : option.name);
  if (!card) {
    const prompt = option.autocomplete || option.choices ? `No ${option.name} choices are available.` : `Type /${name} followed by ${option.description.toLowerCase()}.`;
    await ctx.sender.post(place.channel, { content: words(ctx, notice + prompt) }, permit);
    return;
  }
  const { id, menus } = card;
  const r = await ctx.sender.post(place.channel, card.body, permit);
  if (isFail(r)) menus.delete(id);
}

export async function handleTypedCommand(ctx: InteractionCtx, place: Place, user: string, input: { name: string; args: string }): Promise<void> {
  const permit = () => ctx.typedAllowed(place.channel, place.parent) ? undefined : USE;
  if (permit()) return;
  const entry = commandList(ctx).find((c) => discordName(c.name) === input.name.toLowerCase());
  if (!entry) {
    await ctx.sender.post(place.channel, { content: words(ctx, `Unknown command \`/${input.name}\`. Type /help to see the commands.`) }, permit);
    return;
  }
  const { name } = entry;
  const option = entry.options?.[0];
  let value = option ? input.args : '';
  let text = '';
  if (option && (option.autocomplete || option.choices || (option.required && !value))) {
    const find = (query: string) => safeChoices(ctx, choices(ctx, place, name, query, option));
    if (name === 'use') {
      value = value.replace(/^\//, '');
      const lower = value.toLowerCase();
      const item = find('').filter((c) => lower.startsWith(c.value.toLowerCase()) && /\s/.test(value[c.value.length] ?? ''))
        .reduce<Choice | undefined>((best, c) => !best || c.value.length > best.value.length ? c : best, undefined);
      if (item) {
        text = value.slice(item.value.length).trim();
        value = item.value;
      }
    }
    const matches = find(value);
    // an exact name wins over longer matches ("high" also finds "Extra high")
    const exact = matches.filter((c) => [c.label, c.value].some((x) => x.toLowerCase() === value.toLowerCase()));
    if (value && (matches.length === 1 || exact.length === 1)) value = (matches.length === 1 ? matches[0] : exact[0])!.value;
    else {
      const notice = value && !matches.length ? `No match for \`${value}\`.\n` : '';
      return postPicker(ctx, place, user, name, option, notice ? find('') : matches, text, notice, !value);
    }
  }
  for (const content of replyParts(ctx, await run(ctx, place, name, value, text))) {
    await ctx.sender.post(place.channel, { content }, permit);
  }
}

async function pick(ctx: InteractionCtx, d: Interaction, app: string, id: string, cancel: boolean): Promise<void> {
  const started = performance.now();
  const menus = pickers.get(ctx);
  const menu = menus?.get(id);
  const channel = d.channel_id;
  if (menu && menu.place.channel !== channel) return;
  const place = menu?.place ?? { channel, parent: d.channel?.parent_id };
  const allowed = () => ctx.typedAllowed(place.channel, place.parent);
  if (!allowed() || d.data.component_type !== (cancel ? 2 : 3)) return;
  const tell = (content: string) => ctx.sender.callback(d.id, d.token, { type: 4, data: { content, flags: EPHEMERAL } });
  if (!menu || menu.until <= ctx.host.now()) {
    menus?.delete(id);
    await tell(EXPIRED);
    return;
  }
  if (menu.user !== d.member?.user?.id) {
    await tell("This menu is someone else's.");
    return;
  }
  const values = d.data.values;
  const choice = Array.isArray(values) && values.length === 1 ? menu.options.find((c) => c.value === values[0]) : undefined;
  if (!cancel && !choice) return;
  menus?.delete(id); // a selection or cancellation consumes the card before the first await
  const update = (content: string) => ({ content: words(ctx, content), components: [] });
  if (cancel) {
    await ctx.sender.callback(d.id, d.token, { type: 7, data: update('Cancelled.') });
    return;
  }

  const selected = choice!;
  if (menu.name === 'model' && selected.value.endsWith(':')) {
    // the provider was picked: the same card becomes that provider's models
    const models = safeChoices(ctx, choices(ctx, place, 'model', selected.value, menu.option)).filter((c) => c.value.startsWith(selected.value));
    const card = pickerCard(ctx, place, menu.user, 'model', menu.option, models, menu.text, '', `${selected.label} model`);
    await ctx.sender.callback(d.id, d.token, { type: 7, data: card ? card.body : update(`${selected.label} has no models to pick.`) });
    return;
  }
  const result = run(ctx, place, menu.name, selected.value, menu.text).then((reply) =>
    update(reply === DONE ? `Ran /${menu.name} with \`${selected.label}\`.` : replyParts(ctx, reply)[0]!));
  let timer: NodeJS.Timeout | undefined;
  const first = await Promise.race([result, new Promise<void>((resolve) => { timer = setTimeout(resolve, DEFER_MS); })]);
  clearTimeout(timer);
  if (!allowed()) return;
  const elapsed = performance.now() - started;
  if (first) {
    await ctx.sender.callback(d.id, d.token, { type: 7, data: first }, elapsed);
  } else if (!isFail(await ctx.sender.callback(d.id, d.token, { type: 6 }, elapsed))) {
    const body = await result;
    if (allowed()) await ctx.sender.editOriginal(app, d.token, body);
  }
}

async function press(ctx: InteractionCtx, d: Interaction, app: string): Promise<void> {
  const picker = PICKER_ID.exec(str(d.data.custom_id));
  if (picker) return pick(ctx, d, app, picker[1]!, picker[2] === '1');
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

/** One INTERACTION_CREATE (types 2, 3, 4), with callbacks on the direct interaction lane. */
export async function handleInteraction(ctx: InteractionCtx, raw: unknown): Promise<void> {
  try {
    const d = raw as Interaction;
    const app = ctx.appId();
    if (!d?.data || typeof d.id !== 'string' || typeof d.token !== 'string' || typeof d.channel_id !== 'string') return;
    if (app === undefined || d.application_id !== app || d.guild_id !== ctx.cfg.guild) return;
    const allowed = ctx.cfg.users.includes(str(d.member?.user?.id));
    watch(ctx.host);
    const place = { channel: d.channel_id, parent: d.channel?.parent_id };
    const name = str(d.data.name);
    const options = d.data.options ?? [];
    if (d.type === 4) {
      // a value is sent back as it is, so one Discord cannot hold, or one with a key in it, is left out rather than changed
      const focused = options.find((o) => o.focused);
      const list = !allowed || !focused ? [] : safeChoices(ctx, choices(ctx, place, name, str(focused.value)))
        .slice(0, 25).map((c) => ({ name: words(ctx, c.label, 100), value: c.value }));
      await ctx.sender.callback(d.id, d.token, { type: 8, data: { choices: list } });
      return;
    }
    if (!allowed) return;
    if (d.type === 3) return await press(ctx, d, app);
    if (d.type !== 2) return;
    // Refused (the token is too old, say, on a replay): the user saw it fail, so nothing runs.
    if (isFail(await ctx.sender.callback(d.id, d.token, { type: 5, data: { flags: EPHEMERAL } }))) return;
    const value = (option: string) => str(options.find((o) => o.name === option)?.value);
    const arg = { project: 'folder', resume: 'chat', approval: 'mode', use: 'item' }[name];
    const reply = await run(ctx, place, name, arg ? value(arg) : str(options[0]?.value), value('text'));
    const [content, ...rest] = replyParts(ctx, reply);
    await ctx.sender.editOriginal(app, d.token, { content });
    for (const more of rest) await ctx.sender.followup(app, d.token, { content: more, flags: EPHEMERAL });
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
