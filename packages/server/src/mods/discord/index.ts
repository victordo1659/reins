// The Discord channel mod (W36): inert until <home>/discord/config.json and the key discord:DISCORD_BOT_TOKEN both exist.
import type { ModApi } from '../types.js';
import { makeDiscord } from './bridge.js';
import { discordDelivery } from './deliver.js';
import { registerDiscordTools } from './tools.js';

// Only a test fixture under test/ may pass overrides (loopback URLs); the mod itself passes none.
export { makeDiscord };

export default function activate(api: ModApi, make = makeDiscord): void {
  let bridge: ReturnType<typeof makeDiscord> | undefined;
  api.registerChannel((host) => (bridge = make(host)));
  registerDiscordTools(api, () => bridge?.tools());
  api.registerDelivery(discordDelivery(() => bridge?.tools()));
}
