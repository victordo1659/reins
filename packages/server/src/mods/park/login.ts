// Start Reins at login for the plain server (the desktop app owns its own login item). `loginPlan` is pure data; `applyLogin` runs it.
import path from 'node:path';

export type Cmd = { cmd: string; args: string[] };
export type Plan = { files: { path: string; text: string }[]; on: Cmd[]; off: { run: Cmd[]; remove: string[] } };
export type PlanPaths = { node: string; cli: string; dir: string; home: string };
export type LoginDeps = PlanPaths & {
  platform: string;
  fs: { mkdir(dir: string): void; write(path: string, text: string): void; rm(path: string): void };
  run(cmd: string, args: string[]): { status: number | null; error?: string };
};

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
/** Text inside a VBScript string. The script host reads a file as the PC's old code page, so a letter outside plain ASCII goes in as `ChrW(number)`. */
const vb = (s: string) => s.replace(/[^\x20-\x7e]+/g, (run) => `" & ${run.split('').map((c) => `ChrW(${c.charCodeAt(0)})`).join(' & ')} & "`);
/**
 * W61: the script waits for the server and starts it again when it dies. It ends when the server was stopped on purpose or
 * one already runs (exit code 0), when the setting was turned off (the script file is gone), and after five short runs in a row.
 */
const vbsText = (p: PlanPaths) => [
  'Set sh = CreateObject("WScript.Shell")',
  'Set files = CreateObject("Scripting.FileSystemObject")',
  'quick = 0',
  'Do',
  '  began = Now',
  `  code = sh.Run("""${vb(p.node)}"" ""${vb(p.cli)}"" serve", 0, True)`,
  '  If code = 0 Then Exit Do',
  // a hard crash writes nothing itself, and Windows may keep no record: the code is the only trace (server-log.ts, the same file)
  '  On Error Resume Next',
  `  files.OpenTextFile("${vb(path.win32.join(p.dir, 'server.log'))}", 8, True).WriteLine Now & " the server ended with exit code " & code & " (0x" & Hex(code) & ")"`,
  '  On Error Goto 0',
  '  If DateDiff("s", began, Now) < 60 Then quick = quick + 1 Else quick = 0',
  '  If quick >= 5 Then Exit Do',
  '  WScript.Sleep 5000',
  'Loop While files.FileExists(WScript.ScriptFullName)',
  '',
].join('\r\n');
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function loginPlan(platform: string, p: PlanPaths): Plan | { unsupported: string } | { error: string } {
  if (platform !== 'win32' && platform !== 'darwin') return { unsupported: `Starting Reins at login is not supported on ${platform} yet.` };
  for (const k of ['node', 'cli'] as const) if (p[k].includes('"')) return { error: `The ${k} path has a quote in it, so Reins will not write it into a start file.` };
  if (platform === 'win32') {
    const vbs = path.win32.join(p.dir, 'start-reins.vbs');
    return {
      files: [{ path: vbs, text: vbsText(p) }],
      on: [{ cmd: 'reg', args: ['add', RUN_KEY, '/v', 'Reins', '/t', 'REG_SZ', '/d', `wscript.exe "${vbs}"`, '/f'] }],
      off: { run: [{ cmd: 'reg', args: ['delete', RUN_KEY, '/v', 'Reins', '/f'] }], remove: [vbs] },
    };
  }
  const plist = path.posix.join(p.home, 'Library', 'LaunchAgents', 'ai.reins.serve.plist');
  const text = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>ai.reins.serve</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(p.node)}</string>
    <string>${xml(p.cli)}</string>
    <string>serve</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
</dict>
</plist>
`;
  return { files: [{ path: plist, text }], on: [], off: { run: [], remove: [plist] } };
}

/** Turn the login item on or off. A word for the owner comes back in `note` when it did not work. */
export function applyLogin(on: boolean, d: LoginDeps): { ok: true } | { ok: false; note: string } {
  const plan = loginPlan(d.platform, on ? d : { ...d, node: '', cli: '' });   // off writes neither path, so a path Reins refuses to write does not stop it
  if ('unsupported' in plan) return on ? { ok: false, note: plan.unsupported } : { ok: true };   // nothing was ever set there
  if ('error' in plan) return { ok: false, note: plan.error };
  try {
    if (on) {
      for (const f of plan.files) { d.fs.mkdir(path.dirname(f.path)); d.fs.write(f.path, f.text); }
      for (const c of plan.on) {
        const r = d.run(c.cmd, c.args);
        if (r.status !== 0) return { ok: false, note: `Reins could not set the login item: ${r.error ?? `exit ${r.status}`}` };
      }
    } else {
      // A missing value or file is already what off means.
      for (const c of plan.off.run) d.run(c.cmd, c.args);
      for (const f of plan.off.remove) d.fs.rm(f);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, note: `Reins could not set the login item: ${(e as Error).message}` };
  }
}
