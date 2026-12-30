import path from 'node:path';
import { homeGuard, readBounded } from '../../loop/fileio.js';
import { confine } from '../../loop/paths.js';
import type { ChannelHost, ModApi, ToolDef, ToolRunCtx } from '../types.js';
import { clip, Live } from './render.js';
import { isFail, MAX_UPLOAD, type Fail, type Permit, type Sender } from './rest.js';

export interface DiscordToolAccess {
  host: Pick<ChannelHost, 'redact'>;
  sender: Sender;
  guild: string;
  target(to: string, channelOnly: boolean, signal: AbortSignal): Promise<Permit | string>;
  permit(signal: AbortSignal, to?: string, parent?: string): Permit;
  channels(): Array<{ id: string; name: string; folder: string }>;
  threads(channel: string): Map<string, string>;
  chatTitle(channel: string, thread: string): string | undefined;
  rememberThread(thread: string, channel: string, name: string): void;
}

export const DISCONNECTED = 'Discord is not connected.';
export const UNLINKED = 'That channel is not linked to Reins.';
export const ID = /^\d{17,20}$/;
const EMOJI = new RegExp('^\\p{RGI_Emoji}$', 'v');
const MAX_THREADS = 20;
const MAX_FILES = 10;
const MAX_MESSAGE = 1900;
const id = (value: unknown): value is string => typeof value === 'string' && ID.test(value);
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const str = (value: unknown): string => typeof value === 'string' ? value : '';
const failure = (r: Fail) => r.code === 10003 ? UNLINKED : r.message || 'Discord could not complete the request.';
const fileList = (value: unknown): value is string[] => Array.isArray(value) && value.length <= MAX_FILES && Array.from(value).every(text);

async function read(a: DiscordToolAccess, to: string, limit: number, permit: Permit) {
  const messages = await a.sender.recentMessages(to, limit, permit);
  if (!Array.isArray(messages)) return failure(messages);
  const redact = a.host.redact;
  const nicks = new Map<string, string | undefined>();
  const rows = [];
  for (const m of messages.slice(0, limit)) {
    const user = m?.author;
    if (!m?.member?.nick && id(user?.id) && !nicks.has(user.id)) {
      nicks.set(user.id, await a.sender.nickname(a.guild, user.id, { channel: to, permit }));
    }
    rows.push({
      id: redact(str(m?.id)),
      author: redact(str(m?.member?.nick || nicks.get(user?.id) || user?.global_name || user?.username) || 'Someone'),
      time: redact(str(m?.timestamp)),
      text: redact(str(m?.content)),
      attachments: Array.isArray(m?.attachments) ? m.attachments.map((f: { filename?: unknown } | null) => redact(str(f?.filename))) : [],
    });
  }
  return permit() ?? JSON.stringify(rows);
}

async function projectFiles(a: DiscordToolAccess, ctx: ToolRunCtx, paths: string[]) {
  const files: Array<{ name: string; bytes: Buffer }> = [];
  const checkHome = homeGuard(ctx.home);
  for (const rel of paths) {
    if (path.isAbsolute(rel)) return 'Use file paths relative to the chat folder.';
    const file = confine(rel, ctx);
    if (!file.ok || !file.inside) return 'Files must be inside the chat folder.';
    const original = path.basename(rel);
    const name = a.host.redact(original);
    let data: Awaited<ReturnType<typeof readBounded>>;
    try { data = await readBounded(file.abs, MAX_UPLOAD, ctx.signal); } catch { return `Could not open ${name}.`; }
    if (data === 'aborted') return 'Stopped.';
    if (data === 'notfile') return `${name} must be a regular file.`;
    if (checkHome(data.st) !== 'ok') return 'Files must be inside the chat folder.';
    if (data.over) return `${name} exceeds Discord's 20 MiB file limit.`;
    files.push({ name, bytes: data.buf });
  }
  return files;
}

async function send(a: DiscordToolAccess, to: string, content: string, paths: string[], ctx: ToolRunCtx, permit: Permit) {
  const live = new Live();
  live.text(a.host.redact(content));
  const parts = live.take();
  const files = await projectFiles(a, ctx, paths);
  if (typeof files === 'string') return files;
  const count = Math.max(parts.length, files.length);
  for (let i = 0; i < count; i++) {
    const body = a.host.redact(parts[i] ?? '');
    const file = files[i];
    const r = await (file ? a.sender.upload(to, file.name, file.bytes, body, permit) : a.sender.post(to, { content: body }, permit));
    if (isFail(r)) return i === 0 ? failure(r) : `Sent ${i} of ${count} messages. ${failure(r)}`;
  }
  return `Sent ${count} ${count === 1 ? 'message' : 'messages'}.`;
}

async function thread(a: DiscordToolAccess, to: string, name: string, content: string, ctx: ToolRunCtx, permit: Permit) {
  const title = a.host.redact(clip(a.host.redact(name.trim()), 100));
  const body = a.host.redact(clip(a.host.redact(content), MAX_MESSAGE));
  const made = await a.sender.thread(to, title, permit);
  if (isFail(made)) return failure(made);
  if (!id(made.id)) return 'Discord did not return the new thread id.';
  a.rememberThread(made.id, to, title);
  const result = await a.sender.post(made.id, { content: body }, a.permit(ctx.signal, made.id, to));
  return JSON.stringify({ id: made.id, ...(isFail(result) ? { error: `The thread was created. Its first message could not be sent. ${failure(result)}` } : {}) });
}

async function channels(a: DiscordToolAccess, ctx: ToolRunCtx) {
  const redact = a.host.redact;
  const result = [];
  for (const channel of a.channels()) {
    const permit = a.permit(ctx.signal, channel.id);
    const archived = await a.sender.archivedThreads(channel.id, MAX_THREADS, permit);
    if (permit()) continue;
    const known = a.threads(channel.id);
    for (const t of archived) {
      if (id(t?.id) && t.parent_id === channel.id && text(t.name) && !known.has(t.id)) known.set(t.id, t.name);
    }
    const threads = [...known].filter(([thread]) => id(thread)).sort(([x], [y]) => y.length - x.length || y.localeCompare(x)).slice(0, MAX_THREADS);
    result.push({
      id: channel.id, name: redact(channel.name), folder: redact(channel.folder),
      threads: threads.map(([id, name]) => {
        const title = a.chatTitle(channel.id, id);
        return { id, name: redact(name), ...(title === undefined ? {} : { chat_title: redact(title) }) };
      }),
    });
  }
  return a.permit(ctx.signal)() ?? JSON.stringify(result);
}

type Input = Record<string, unknown>;
type Action = (a: DiscordToolAccess, input: Input, ctx: ToolRunCtx) => Promise<string>;
type TargetAction = (a: DiscordToolAccess, to: string, input: Input, ctx: ToolRunCtx, permit: Permit) => Promise<string>;

function target(run: TargetAction, channelOnly = false): Action {
  return async (a, input, ctx) => {
    const to = input.channel_id;
    if (!id(to)) return 'Use a Discord id (17 to 20 digits) for channel_id.';
    const permit = await a.target(to, channelOnly, ctx.signal);
    return typeof permit === 'string' ? permit : run(a, to, input, ctx, permit);
  };
}

const channelId = { type: 'string', description: 'Linked Discord channel or thread id, from discord_channels.' };
const messageText = { type: 'string', description: 'Text to post.' };

export function registerDiscordTools(api: ModApi, access: () => DiscordToolAccess | undefined) {
  function register(name: string, description: string, properties: Input, required: string[], run: Action, readOnly = false) {
    const def: ToolDef = {
      spec: { name, description, schema: { type: 'object', properties, required, additionalProperties: false }, ...(readOnly ? { readOnly: true } : {}) },
      async run(input, ctx) {
        const a = access();
        if (!a) return DISCONNECTED;
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some((key) => !Object.hasOwn(properties, key))) return 'Invalid tool input.';
        const stopped = a.permit(ctx.signal)();
        if (stopped) return stopped;
        if (!readOnly && ctx.fenced) return 'Discord writes require a chat with tool approvals.';
        return run(a, input, ctx);
      },
    };
    api.registerTool(def);
  }

  register('discord_read', 'Read the newest messages from a linked Discord channel or thread.', {
    channel_id: channelId, limit: { type: 'integer', minimum: 1, maximum: 50 },
  }, ['channel_id', 'limit'], target(async (a, to, { limit }, _ctx, permit) => {
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 50) return 'Use a whole number from 1 to 50 for limit.';
    return read(a, to, limit, permit);
  }), true);

  register('discord_send', 'Send text and optional chat-folder files to a linked Discord channel or thread.', {
    channel_id: channelId, text: messageText, files: { type: 'array', items: { type: 'string' }, maxItems: MAX_FILES, description: 'File paths relative to the chat folder.' },
  }, ['channel_id', 'text'], target(async (a, to, input, ctx, permit) => {
    const files = input.files === undefined ? [] : input.files;
    if (!text(input.text)) return 'Provide text to send.';
    if (!fileList(files)) return 'Provide up to 10 file paths in files.';
    return send(a, to, input.text, files, ctx, permit);
  }));

  register('discord_thread', 'Start a public thread with a first message in a linked Discord channel.', {
    channel_id: { type: 'string', description: 'Linked Discord parent channel id.' },
    name: { type: 'string', maxLength: 100 }, text: { ...messageText, maxLength: MAX_MESSAGE },
  }, ['channel_id', 'name', 'text'], target(async (a, to, input, ctx, permit) => {
    if (!text(input.name) || input.name.trim().length > 100) return 'Use a name from 1 to 100 characters.';
    if (!text(input.text) || input.text.length > MAX_MESSAGE) return 'Use text from 1 to 1,900 characters for the first message.';
    return thread(a, to, input.name, input.text, ctx, permit);
  }, true));

  register('discord_react', 'Add one Unicode emoji reaction to a message in a linked Discord channel or thread.', {
    channel_id: channelId, message_id: { type: 'string', description: 'Discord message id, from discord_read.' }, emoji: { type: 'string' },
  }, ['channel_id', 'message_id', 'emoji'], target(async (a, to, { message_id, emoji }, _ctx, permit) => {
    if (!id(message_id)) return 'Use a Discord id (17 to 20 digits) for message_id.';
    if (typeof emoji !== 'string' || !EMOJI.test(emoji) || a.host.redact(emoji) !== emoji) return 'Use one Unicode emoji for emoji.';
    const r = await a.sender.react(to, message_id, emoji, permit);
    return isFail(r) ? failure(r) : 'Reaction added.';
  }));

  register('discord_channels', 'List linked Discord channels, their project folders, and recent threads.', {}, [], (a, _input, ctx) => channels(a, ctx), true);
}
