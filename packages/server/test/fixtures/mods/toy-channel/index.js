// A channel that records what the host shows it. A test reads `globalThis.__toyChannel` and calls `do(name, ...args)` on it.
export default function activate(api) {
  api.registerChannel((host) => {
    const t = (globalThis.__toyChannel = { host, started: 0, stopped: 0, changed: 0, rows: [], thrown: 0, throwInRow: false, hangStop: false, off: undefined, do: (name, ...a) => host[name](...a) });
    return {
      start() {
        t.started++;
        t.off = host.onRow((row) => {
          t.rows.push(row);
          if (t.throwInRow) { t.thrown++; throw new Error('toy row failure'); }
        });
      },
      changed() { t.changed++; },
      stop() {
        t.stopped++;
        if (t.noteOnStop) host.note(t.noteOnStop.id, t.noteOnStop.text);
        if (t.hangStop) return new Promise(() => {});
        t.off?.();
        return Promise.resolve();
      },
    };
  });
}
