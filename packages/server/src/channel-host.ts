import type { ChannelFactory, Mods } from './mods/types.js';

export type { Channel, ChannelAck, ChannelChat, ChannelFactory, ChannelHost, ChannelProject } from './mods/types.js';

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
