// What the chats hold now, by name (`computer`): one holder at a time. The chip, the tray and `POST /api/holds/<name>/stop` read it, so the server
// stops a mod's work without knowing the mod. One per server.
export interface Held { sessionId: string; title: string; words: string; since: number; stop: () => void }

export function createHolds() {
  const held = new Map<string, Held>();
  return {
    /** A chat takes `name`. Another chat holding it refuses, with that chat's title. The same chat taking it again replaces its own hold. Answers the release. */
    hold(sessionId: string, title: string, name: string, words: string, stop: () => void): () => void {
      const cur = held.get(name);
      if (cur && cur.sessionId !== sessionId) throw new Error(`Another chat (${cur.title}) is using the ${name} now.`);
      const mine: Held = { sessionId, title, words, since: Date.now(), stop };
      held.set(name, mine);
      return () => { if (held.get(name) === mine) held.delete(name); };
    },
    list: (): Array<{ name: string } & Held> => [...held].map(([name, h]) => ({ name, ...h })),
    /** Calls the holder's stop and frees the name. False when nothing holds it. */
    stop(name: string): boolean {
      const h = held.get(name);
      if (!h) return false;
      held.delete(name);
      try { h.stop(); } catch { /* a stop that throws still frees the name */ }
      return true;
    },
  };
}
export type Holds = ReturnType<typeof createHolds>;
