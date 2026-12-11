// A user mod is copied into the home before it loads, so it cannot import the source by a relative path.
// The test puts `makeDiscord` and the loopback URLs of its fake Discord on a global; nothing outside test/ knows a loopback URL.
export default function activate(api) {
  api.registerChannel((host) => {
    const t = globalThis.__discordLoopback;
    return t.makeDiscord(host, { ...t.overrides, id: 'discord-loopback' });
  });
}
