import { blobUrl, mediaPath, speak, transcribe, uploadMedia } from './api.js';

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

/** The text of a recording: stored as voice.webm, then transcribed. Never sent as a message. */
export async function dictate(sessionId: string, blob: Blob): Promise<string> {
  const m = await uploadMedia(new File([blob], 'voice.webm', { type: blob.type || 'audio/webm' }));
  return (await transcribe(sessionId, m.sha)).trim();
}

let playing: { audio: { pause(): void }; end: () => void } | undefined;

/** Stop whatever Read aloud plays now. */
export const stopReading = (): void => { const p = playing; playing = undefined; p?.audio.pause(); p?.end(); };

/** Read aloud: speak the text, play it from a token-read object url (a bare media url would get 401). One plays at a time; `end` runs when this one ends or is stopped. */
export async function readAloud(sessionId: string, text: string, end: () => void, make: (src: string) => HTMLAudioElement = (src) => new Audio(src)): Promise<void> {
  stopReading();
  const audio = make(await blobUrl(mediaPath((await speak(sessionId, text)).sha)));
  const mine = { audio, end };
  playing = mine;
  audio.onended = () => { if (playing === mine) playing = undefined; end(); };
  try { await audio.play(); } catch (e) { if (playing === mine) playing = undefined; throw e; }
}
