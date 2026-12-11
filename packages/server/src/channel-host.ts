import fs from 'node:fs';
import path from 'node:path';
import type { ChannelFactory, Mods } from './mods/types.js';

export type { Channel, ChannelFactory, ChannelHost } from './mods/types.js';

/** Every enabled channel mod with a factory: user mods first, then bundled ones (the rule of `activeScheduler`). */
export function activeChannels(mods: Mods): Array<{ id: string; factory: ChannelFactory }> {
  const all = mods.mods.filter((m) => m.kind === 'channel');
  const order = [...all.filter((m) => m.enabled && m.source === 'user'), ...all.filter((m) => m.source === 'bundled' && m.enabled)];
  const out: Array<{ id: string; factory: ChannelFactory }> = [];
  for (const m of order) {
    const factory = mods.registry.get<ChannelFactory>('channel-impl', m.id);
    if (typeof factory === 'function' && !out.some((c) => c.id === m.id)) out.push({ id: m.id, factory });
  }
  return out;
}

const file = (home: string) => path.join(home, 'channel-chats.json');

/** `{ "<mod id>": "<chat id>" }`. A missing file is empty; an unreadable or invalid one throws, and the server starts no channel (fails closed). */
export function readOwned(home: string): Record<string, string> {
  let text: string;
  try {
    text = fs.readFileSync(file(home), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error('channel-chats.json cannot be read.');
  }
  let v: unknown;
  try { v = JSON.parse(text); } catch { throw new Error('channel-chats.json is not valid.'); }
  if (typeof v !== 'object' || v === null || Array.isArray(v) || Object.values(v).some((x) => typeof x !== 'string')) throw new Error('channel-chats.json is not valid.');
  return { ...(v as Record<string, string>) };
}

/** Writes the whole file by a temp file and a rename (as the scheduler's jobs file). */
export function writeOwned(home: string, all: Record<string, string>): void {
  const tmp = `${file(home)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2) + '\n');
  fs.renameSync(tmp, file(home));
}
