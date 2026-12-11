// The Discord channel mod (W36): inert until <home>/discord/config.json and the key discord:DISCORD_BOT_TOKEN both exist.
import type { ModApi } from '../types.js';
import { makeDiscord } from './bridge.js';

// Only a test fixture under test/ may pass overrides (loopback URLs); the mod itself passes none.
export { makeDiscord };

export default function activate(api: ModApi): void {
  api.registerChannel((host) => makeDiscord(host));
}
