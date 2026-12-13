// W39: a stub until the bridge is rewritten against the wide channel host (task T7a). It reads nothing and opens nothing.
import type { Channel, ChannelHost } from '../types.js';
import type { GatewayOpts } from './gateway.js';

/** Test only: what `makeDiscord` lets a fixture under `test/` change. No config field or env var reaches any of these. */
export type DiscordOverrides = {
  /** The mod id; it names the folder under the home and the key store entry. */
  id?: string;
  gateway?: string;
  api?: string;
  open?: GatewayOpts['open'];
  fetch?: typeof fetch;
  /** The gateway's timers, and the sender's waits. */
  after?: GatewayOpts['after'];
  wait?: (ms: number) => Promise<void>;
  rand?: () => number;
};

export function makeDiscord(_host: ChannelHost, _o: DiscordOverrides = {}): Channel {
  return { start() {}, async stop() {} };
}
