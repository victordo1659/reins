import { useEffect, useState, type ReactNode } from 'react';
import { Section, useSaved } from './settings/Section.js';
import { ApiError, get, put } from './api.js';
import { isDesktop } from './notify.js';

export type RestoreValues = Record<string, unknown>;

/** One entry per line of the box; blank lines go. */
export const skipFrom = (text: string): string[] => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);


/** The folder the copies live in, written with the separator the home path uses. */
export const restorePlace = (home: string): string => (home ? `${home}${home.includes('\\') ? '\\' : '/'}restore` : 'the Reins folder\\restore');

const NUMBERS = [
  ['restore.keepDays', 'Keep points for (days)'],
  ['restore.maxFiles', 'Most files in a folder'],
  ['restore.waitMs', 'Most time for a copy (seconds)'],
  ['check.timeoutMs', 'Most time for the check (seconds)'],
] as const;

// ponytail: no route lists the ready speech rows, so the voices go on the bundled first row; list the rows when a second free one ships.
const SPEECH_ROW = 'speech-edge';
const VOICES = [['vi', 'Voice (Vietnamese)'], ['en', 'Voice (English)']] as const;

/** The speed typed, as the number to save; undefined when it is not a number from 0.25 to 4 (the server's rule). */
export const speedFrom = (text: string): number | undefined => {
  const n = text.trim() === '' ? NaN : Number(text);
  return n >= 0.25 && n <= 4 ? n : undefined;
};

/** The `media.rows` value with one voice of the speech row set; an empty text removes it, so the row's own voice is used again. */
export function withVoice(rows: Record<string, Record<string, string>>, name: 'vi' | 'en', text: string): Record<string, Record<string, string>> {
  const { [SPEECH_ROW]: old, ...others } = rows;
  const mine = { ...old };
  if (text.trim()) mine[`voice.${name}`] = text.trim(); else delete mine[`voice.${name}`];
  return Object.keys(mine).length ? { ...others, [SPEECH_ROW]: mine } : others;
}

/** The two times are stored in milliseconds and shown in seconds; the limits are the server's (settings.ts). */
const MS_LIMITS: Record<string, [number, number]> = { 'restore.waitMs': [2000, 300_000], 'check.timeoutMs': [10_000, 3_600_000] };

/** Seconds typed, as the milliseconds to save (clamped like the server); undefined when the text is not a number. */
export function msFromSeconds(key: string, text: string): number | undefined {
  const lim = MS_LIMITS[key];
  const n = text.trim() === '' ? NaN : Number(text);
  if (!lim || !Number.isFinite(n)) return undefined;
  return Math.min(lim[1], Math.max(lim[0], Math.round(n * 1000)));
}

/** Settings > Safety, from the 7 values of the server. `save` sends one key; the server's words answer a refused value. */
export function RestoreSettingsView({ values, home, save, saved, desktop }: { values: RestoreValues; home: string; save: (key: string, value: unknown) => void; saved?: boolean; desktop?: boolean }): ReactNode {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const skip = Array.isArray(values['restore.skip']) ? (values['restore.skip'] as string[]).join('\n') : '';
  const pinned = Array.isArray(values['loader.pinned']) ? (values['loader.pinned'] as string[]).join('\n') : '';
  const voiceRows = (values['media.rows'] && typeof values['media.rows'] === 'object' ? values['media.rows'] : {}) as Record<string, Record<string, string>>;
  const flag = (key: string, label: string) => (
    <label><input type="checkbox" checked={values[key] === true} onChange={(e) => save(key, e.target.checked)} /> {label}</label>
  );
  return (
    <Section title="Safety" saved={saved} line="Reins copies your files before each job, so you can undo it."
      details={<p className="hint">{`Reins keeps a copy of every file git does not ignore, including files like .env, in ${restorePlace(home)}. Git projects inside the folder are kept as a link only, not their files. A chat in a subfolder of another chat's folder has its own restore points.`}</p>}
      more={(
        <>
          <div className="mset-fields rs-fields">
            {NUMBERS.map(([key, label]) => {
              const secs = key in MS_LIMITS;
              const stored = typeof values[key] === 'number' ? (secs ? (values[key] as number) / 1000 : values[key]) : '';
              return (
                <label key={key} className="ffield">{label}
                  <input type="number" aria-label={label} value={drafts[key] ?? String(stored)}
                    onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
                    onBlur={() => {
                      if (drafts[key] === undefined) return;
                      const v = secs ? msFromSeconds(key, drafts[key]) : Number(drafts[key]);
                      if (v !== undefined) save(key, v);
                      setDrafts((d) => { const { [key]: _gone, ...rest } = d; return rest; });
                    }} />
                </label>
              );
            })}
          </div>
          <label className="ffield">Stop each chat at $
            <input type="number" step="0.01" min="0" aria-label="Stop each chat at $" value={drafts.chatCapUsd ?? String(values.chatCapUsd ?? '')}
              onChange={(e) => setDrafts((d) => ({ ...d, chatCapUsd: e.target.value }))}
              onBlur={() => {
                if (drafts.chatCapUsd === undefined) return;
                const v = drafts.chatCapUsd.trim() === '' ? NaN : Number(drafts.chatCapUsd);
                if (Number.isFinite(v)) save('chatCapUsd', v);
                setDrafts((d) => { const { chatCapUsd: _gone, ...rest } = d; return rest; });
              }} />
          </label>
          <p className="hint">0 means no limit. Reins asks before it spends more.</p>
          <label className="ffield">Leave these out (one per line)
            <textarea rows={3} value={drafts['restore.skip'] ?? skip} onChange={(e) => setDrafts((d) => ({ ...d, 'restore.skip': e.target.value }))}
              onBlur={() => { if (drafts['restore.skip'] !== undefined) { save('restore.skip', skipFrom(drafts['restore.skip'])); setDrafts((d) => { const { 'restore.skip': _gone, ...rest } = d; return rest; }); } }} />
          </label>
          <label className="ffield">Always loaded in a new chat (one per line, like mcp:mcp__ledger__balance)
            <textarea rows={3} value={drafts['loader.pinned'] ?? pinned} onChange={(e) => setDrafts((d) => ({ ...d, 'loader.pinned': e.target.value }))}
              onBlur={() => { if (drafts['loader.pinned'] !== undefined) { save('loader.pinned', skipFrom(drafts['loader.pinned'])); setDrafts((d) => { const { 'loader.pinned': _gone, ...rest } = d; return rest; }); } }} />
          </label>
          <p className="hint">Read when a chat opens, so a change shows in new chats. At most 20.</p>
        </>
      )}>
      {flag('restore.on', 'Take a restore point before each job')}
      {flag('check.afterJob', 'Run the check after a job that changed files')}
      {flag('bg.wake', 'Wake the chat when a background job ends')}
      {flag('browser.show', 'Show the browser Reins drives')}
      <label className="ffield">Attach to a browser you started (address)
        <input type="text" aria-label="Attach to a browser you started (address)" placeholder="http://127.0.0.1:9222" value={drafts['browser.cdpUrl'] ?? String(values['browser.cdpUrl'] ?? '')}
          onChange={(e) => setDrafts((d) => ({ ...d, 'browser.cdpUrl': e.target.value }))}
          onBlur={() => { if (drafts['browser.cdpUrl'] !== undefined) { save('browser.cdpUrl', drafts['browser.cdpUrl'].trim()); setDrafts((d) => { const { 'browser.cdpUrl': _gone, ...rest } = d; return rest; }); } }} />
      </label>
      <p className="hint">Empty: Reins starts its own browser with its own saved profile. With an address, Reins drives that browser and never closes it. It checks each address it opens, but not the requests a page makes itself. Chrome 136 and later ignore --remote-debugging-port on your default profile, so start Chrome with its own --user-data-dir.</p>
      {flag('computer.cursor', 'Show a cursor where Reins clicks on the computer')}
      <label className="ffield">Speech speed (0.25 to 4)
        <input type="number" step="0.05" min="0.25" max="4" aria-label="Speech speed" value={drafts['media.speed'] ?? String(values['media.speed'] ?? 1)}
          onChange={(e) => setDrafts((d) => ({ ...d, 'media.speed': e.target.value }))}
          onBlur={() => {
            const t = drafts['media.speed'];
            if (t === undefined) return;
            const n = speedFrom(t);
            if (n !== undefined) save('media.speed', n);
            setDrafts((d) => { const { 'media.speed': _gone, ...rest } = d; return rest; });
          }} />
      </label>
      {VOICES.map(([name, label]) => {
        const k = `voice.${name}`;
        return (
          <label key={k} className="ffield">{label}
            <input type="text" aria-label={label} placeholder={name === 'vi' ? 'vi-VN-HoaiMyNeural' : 'en-US-AvaMultilingualNeural'} value={drafts[k] ?? voiceRows[SPEECH_ROW]?.[k] ?? ''}
              onChange={(e) => setDrafts((d) => ({ ...d, [k]: e.target.value }))}
              onBlur={() => {
                if (drafts[k] === undefined) return;
                save('media.rows', withVoice(voiceRows, name, drafts[k]));
                setDrafts((d) => { const { [k]: _gone, ...rest } = d; return rest; });
              }} />
          </label>
        );
      })}
      <p className="hint">Rows and keys are in Mods. Edge is free and sends the text to Microsoft.</p>
      {desktop && (
        <>
          {flag('desktop.tray', 'Keep Reins running in the tray')}
          <p className="hint">Starts Reins when you log in and keeps it running when you close the window, so scheduled jobs run on time.</p>
        </>
      )}
    </Section>
  );
}

const sayErr = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);

export function RestoreSettings({ home }: { home: string }): ReactNode {
  const [values, setValues] = useState<RestoreValues>();
  const [problem, setProblem] = useState('');
  const [saved, mark] = useSaved();
  const load = () => get<RestoreValues>('/api/restore/settings').then(setValues, (e) => setProblem(sayErr(e)));
  useEffect(() => { void load(); }, []);
  const save = async (key: string, value: unknown) => {
    // shown at once; the reload puts the server's value back when it refused
    setValues((v) => v && { ...v, [key]: value });
    try { await put('/api/restore/settings', { key, value }); setProblem(''); mark(); } catch (e) { setProblem(sayErr(e)); }
    await load();
  };
  if (!values) return problem ? <p className="ferr" role="alert">{problem}</p> : null;
  return (
    <>
      {problem && <p className="ferr" role="alert">{problem}</p>}
      <RestoreSettingsView values={values} home={home} saved={saved} save={(k, v) => void save(k, v)} desktop={isDesktop(navigator.userAgent)} />
    </>
  );
}
