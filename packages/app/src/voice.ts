import { blobUrl, forgetBlobUrl, mediaPath, speak, transcribe, uploadMedia } from './api.js';

/** The mic button shows only where the browser can record. */
export const hasMic = (nav: { mediaDevices?: { getUserMedia?: unknown } } | undefined): boolean => !!nav?.mediaDevices?.getUserMedia;

export interface MicEnv { getUserMedia(c: { audio: true }): Promise<MediaStream>; Recorder: typeof MediaRecorder }

/** Start recording. `onDone` gets the sound when `stop()` is called. The tracks are stopped every time, also when the recorder fails to start. */
export async function record(env: MicEnv, onDone: (blob: Blob) => void): Promise<{ stop(): void }> {
  const stream = await env.getUserMedia({ audio: true });
  const release = () => stream.getTracks().forEach((t) => t.stop());
  try {
    const r = new env.Recorder(stream, env.Recorder.isTypeSupported?.('audio/webm;codecs=opus') ? { mimeType: 'audio/webm;codecs=opus' } : undefined);
    const parts: Blob[] = [];
    r.ondataavailable = (ev) => { if (ev.data.size) parts.push(ev.data); };
    r.onstop = () => { release(); onDone(new Blob(parts, { type: r.mimeType || 'audio/webm' })); };
    r.start();
    return { stop: () => r.stop() };
  } catch (e) { release(); throw e; }
}

/**
 * The mic button's state: one press starts, the next stops. A press while the permission prompt or the recorder start is pending does nothing (it would open a
 * second stream nobody stops). `close()` (the composer unmounts) stops a recording, drops its sound (nothing is uploaded or charged) and stops a start that lands late.
 */
export function micControl(env: MicEnv, on: { start(): void; end(): void; blob(b: Blob): void }): { toggle(): Promise<void>; close(): void } {
  let rec: { stop(): void } | undefined, starting = false, gone = false;
  return {
    async toggle() {
      if (rec) { rec.stop(); return; }
      if (starting || gone) return;
      starting = true;
      try {
        const r = await record(env, (b) => { rec = undefined; on.end(); if (!gone) on.blob(b); });
        if (gone) { r.stop(); return; }
        rec = r;
        on.start();
      } finally { starting = false; }
    },
    close() { gone = true; rec?.stop(); },
  };
}

/** The text of a recording: stored as voice.webm, then transcribed. Never sent as a message. */
export async function dictate(sessionId: string, blob: Blob): Promise<string> {
  const m = await uploadMedia(new File([blob], 'voice.webm', { type: blob.type || 'audio/webm' }));
  return (await transcribe(sessionId, m.sha)).trim();
}


let playing: { audio: { pause(): void }; end: () => void } | undefined;
let turn = 0;
/** Requests still being made, by turn: their `end` runs when they are stopped, so the button comes back. */
const waiting = new Map<number, () => void>();

/** Stop whatever Read aloud plays now, and drop every request still being made (its sound is released when it answers). */
export const stopReading = (): void => {
  turn++;
  const p = playing; playing = undefined; p?.audio.pause(); p?.end();
  const ends = [...waiting.values()]; waiting.clear();
  for (const e of ends) e();
};

/**
 * Read aloud: speak the text, play it from a token-read object url (a bare media url would get 401). One plays at a time and the latest press wins, however late
 * the earlier answer comes. `end` runs when this one ends or is stopped. Returns false when it was stopped or replaced before it began to play.
 */
export async function readAloud(sessionId: string, text: string, end: () => void, make: (src: string) => HTMLAudioElement = (src) => new Audio(src)): Promise<boolean> {
  stopReading();
  const mine = turn;
  waiting.set(mine, end);
  let path: string | undefined;
  let audio: HTMLAudioElement;
  try {
    path = mediaPath((await speak(sessionId, text)).sha);
    const src = await blobUrl(path);
    if (turn !== mine) { forgetBlobUrl(path); return false; }
    audio = make(src);
  } catch (e) {
    if (path) forgetBlobUrl(path);
    if (turn !== mine) return false;
    waiting.delete(mine);
    throw e;
  }
  waiting.delete(mine);
  const release = () => forgetBlobUrl(path!);
  const done = () => { release(); end(); };
  const me = { audio, end: done };
  playing = me;
  audio.onended = () => { if (playing === me) playing = undefined; done(); };
  try { await audio.play(); } catch (e) { if (playing === me) playing = undefined; release(); throw e; }
  return true;
}
