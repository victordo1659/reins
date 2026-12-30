import { useEffect, useState, type ReactNode } from 'react';
import { Section, useSaved } from './settings/Section.js';
import { ApiError, get, put } from './api.js';
import { Dropdown } from './Dropdown.js';
import { isDesktop } from './notify.js';

export type RestoreValues = Record<string, unknown>;

/** One entry per line of the box; blank lines go. */
export const skipFrom = (text: string): string[] => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);


/** The folder the copies live in, written with the separator the home path uses. */
export const restorePlace = (home: string): string => (home ? `${home}${home.includes('\\') ? '\\' : '/'}restore` : 'the Reins folder\\restore');

const NUMBERS = [
  ['restore.keepDays', 'Keep points for (days)'],
  ['restore.maxFiles', 'Most files in a folder'],
  ['restore.maxFileMB', 'Largest file to copy (MB)'],
  ['restore.waitMs', 'Most time for a copy (seconds)'],
  ['check.timeoutMs', 'Most time for the check (seconds)'],
  ['silence.stopSecs', 'Stop a tool that prints nothing for (seconds, 0 is never)'],
] as const;

/** The two times are stored in milliseconds and shown in seconds; the limits are the server's (settings.ts). */
const MS_LIMITS: Record<string, [number, number]> = { 'restore.waitMs': [2000, 300_000], 'check.timeoutMs': [10_000, 3_600_000] };

/** Seconds typed, as the milliseconds to save (clamped like the server); undefined when the text is not a number. */
export function msFromSeconds(key: string, text: string): number | undefined {
  const lim = MS_LIMITS[key];
  const n = text.trim() === '' ? NaN : Number(text);
  if (!lim || !Number.isFinite(n)) return undefined;
  return Math.min(lim[1], Math.max(lim[0], Math.round(n * 1000)));
}

/** Settings > Safety, from the 7 values of the server. `save` sends one key and answers false when it was refused; the server's words say why. */
export function RestoreSettingsView({ values, home, save, saved, desktop }: { values: RestoreValues; home: string; save: (key: string, value: unknown) => void | Promise<boolean>; saved?: boolean; desktop?: boolean }): ReactNode {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  /** Saves a text box when it is left. A refused text stays in the box, to mend. */
  const leave = async (key: string, read: (text: string) => unknown) => {
    const text = drafts[key];
    if (text === undefined || (await save(key, read(text))) === false) return;
    setDrafts((d) => { const { [key]: now, ...rest } = d; return now === text ? rest : d; });   // typed again meanwhile: that text stays
  };
  const skip = Array.isArray(values['restore.skip']) ? (values['restore.skip'] as string[]).join('\n') : '';
  const pinned = Array.isArray(values['loader.pinned']) ? (values['loader.pinned'] as string[]).join('\n') : '';
  const flag = (key: string, label: string) => (
    <label><input type="checkbox" checked={values[key] === true} onChange={(e) => save(key, e.target.checked)} /> {label}</label>
  );
  return (
    <Section title="Safety" saved={saved} line="Reins copies your files before each job, so you can undo it."
      details={<p className="hint">{`Reins keeps a copy of every file git does not ignore, including files like .env, in ${restorePlace(home)}. A file over the size limit under More is not copied: Restore leaves it alone. Git projects inside the folder are kept as a link only, not their files. A chat in a subfolder of another chat's folder has its own restore points.`}</p>}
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
                      // an emptied box is not a 0: nothing is saved and the old number comes back
                      const v = secs ? msFromSeconds(key, drafts[key]) : drafts[key].trim() === '' ? undefined : Number(drafts[key]);
                      if (v !== undefined) void save(key, v);
                      setDrafts((d) => { const { [key]: _gone, ...rest } = d; return rest; });
                    }} />
                </label>
              );
            })}
          </div>
          <label className="ffield">Leave these out (one per line)
            <textarea rows={3} value={drafts['restore.skip'] ?? skip} onChange={(e) => setDrafts((d) => ({ ...d, 'restore.skip': e.target.value }))}
              onBlur={() => void leave('restore.skip', skipFrom)} />
          </label>
          <label className="ffield">Always loaded in a new chat (one per line, like a tool's full name, for example mcp:server__tool)
            <textarea rows={3} value={drafts['loader.pinned'] ?? pinned} onChange={(e) => setDrafts((d) => ({ ...d, 'loader.pinned': e.target.value }))}
              onBlur={() => void leave('loader.pinned', skipFrom)} />
          </label>
          <p className="hint">Read when a chat opens, so a change shows in new chats. At most 20.</p>
        </>
      )}>
      {flag('restore.on', 'Take a restore point before each job')}
      {flag('suggest.onMessage', 'Suggest installed items that fit each message')}
      {flag('check.afterJob','Run the check after a job that changed files')}
      {flag('bg.wake', 'Wake the chat when a background job ends')}
      {typeof values.gitBash === 'boolean' && (
        <>
          <div className="ffield">Shell the agent uses on Windows
            <Dropdown label="Shell the agent uses on Windows" value={String(values['shell.windows'] ?? 'powershell')} onChange={(v) => void save('shell.windows', v)}
              options={[{ value: 'powershell', label: 'Windows PowerShell' }, { value: 'bash', label: values.gitBash ? 'Git Bash' : 'Git Bash (not found on this computer)' }]} />
          </div>
          <p className="hint">Read when a chat opens, so a change shows in new chats, and in open ones after Reins restarts. Git Bash comes with Git for Windows. The run and check commands of a playbook stay as they are.{values['shell.windows'] === 'bash' && !values.gitBash ? ' Git Bash was not found, so the agent cannot run commands: install Git for Windows, or choose Windows PowerShell.' : ''}</p>
        </>
      )}
      {flag('browser.show', 'Show the browser Reins drives')}
      <label className="ffield">Attach to a browser you started (address)
        <input type="text" aria-label="Attach to a browser you started (address)" placeholder="http://127.0.0.1:9222" value={drafts['browser.cdpUrl'] ?? String(values['browser.cdpUrl'] ?? '')}
          onChange={(e) => setDrafts((d) => ({ ...d, 'browser.cdpUrl': e.target.value }))}
          onBlur={() => void leave('browser.cdpUrl', (t) => t.trim())} />
      </label>
      <p className="hint">Empty: Reins starts its own browser with its own saved profile. With an address, Reins drives that browser and never closes it. It checks each address it opens, but not the requests a page makes itself. Chrome 136 and later ignore --remote-debugging-port on your default profile, so start Chrome with its own --user-data-dir.</p>
      {flag('computer.cursor', 'Show a cursor where Reins clicks on the computer')}
      {flag('start.atLogin', 'Start Reins when I log in')}
      <p className="hint">Reins starts hidden at login on the same address.{desktop ? '' : ' On Windows it also starts again if it stops by itself.'}</p>
      {desktop && (
        <>
          {flag('desktop.tray', 'Keep Reins running in the tray')}
          <p className="hint">Keeps Reins running when you close the window, so scheduled jobs run on time.</p>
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
    let ok = true;
    try { await put('/api/restore/settings', { key, value }); setProblem(''); mark(); } catch (e) { setProblem(sayErr(e)); ok = false; }
    await load();
    return ok;
  };
  if (!values) return problem ? <p className="ferr" role="alert">{problem}</p> : null;
  return (
    <>
      {problem && <p className="ferr" role="alert">{problem}</p>}
      <RestoreSettingsView values={values} home={home} saved={saved} save={save} desktop={isDesktop(navigator.userAgent)} />
    </>
  );
}
