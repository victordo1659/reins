import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

// The Explorer-style dialog (IFileDialog): it has an address bar and a Folder: box you can paste a path into, unlike FolderBrowserDialog.
const CSHARP = `using System;
using System.Runtime.InteropServices;
public static class ReinsPick {
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  // A background process may not take focus; a synthetic Alt press lifts that lock, so the dialog is not left behind the browser.
  public static void Front(IntPtr h) { keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero); SetForegroundWindow(h); }
  [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")] class FileOpenDialog {}
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem ppsi);
    void GetDisplayName(uint sigdn, [MarshalAs(UnmanagedType.LPWStr)] out string name);
  }
  [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(uint c, IntPtr t);
    void SetFileTypeIndex(uint i);
    void GetFileTypeIndex(out uint i);
    void Advise(IntPtr p, out uint c);
    void Unadvise(uint c);
    void SetOptions(uint o);
    void GetOptions(out uint o);
    void SetDefaultFolder(IShellItem i);
    void SetFolder(IShellItem i);
    void GetFolder(out IShellItem i);
    void GetCurrentSelection(out IShellItem i);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string n);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string n);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string t);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string t);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string t);
    void GetResult(out IShellItem i);
  }
  // 0 = a folder was picked, 1 = cancelled, 2 = failed.
  public static int Run(IntPtr owner, out string path) {
    path = null;
    IFileDialog d = (IFileDialog)new FileOpenDialog();
    uint o; d.GetOptions(out o);
    d.SetOptions(o | 0x20 | 0x40); // FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM
    d.SetTitle("Choose a project folder");
    Console.Out.WriteLine("shown"); Console.Out.Flush(); // the line the dialog is timed by
    int hr = d.Show(owner);
    if (hr == unchecked((int)0x800704C7)) return 1; // ERROR_CANCELLED
    if (hr != 0) return 2;
    IShellItem item; d.GetResult(out item);
    item.GetDisplayName(0x80058000, out path); // SIGDN_FILESYSPATH
    return 0;
  }
}`;

/** The compiled helper lives in the cache folder, named by a hash of its source, so a changed source never loads an old DLL. */
export const pickerDll = (cacheDir: string): string => path.join(cacheDir, `reins-pick-${createHash('sha256').update(CSHARP).digest('hex').slice(0, 12)}.dll`);

const psq = (s: string) => `'${s.replaceAll("'", "''")}'`;

/** The warm process: loads (or, once, compiles) the helper, then shows one dialog per `pick` line on stdin. Output lines: `ready`, `shown`, then `path:<p>`, `cancel` or `fail:<words>`. */
function warmScript(cacheDir: string): string {
  const dll = pickerDll(cacheDir);
  const load = fs.existsSync(dll)
    ? `Add-Type -Path ${psq(dll)}`
    : `New-Item -ItemType Directory -Force -Path ${psq(cacheDir)} | Out-Null
  $src = @"
${CSHARP}
"@
  Add-Type -TypeDefinition $src -OutputAssembly ${psq(dll)} -OutputType Library
  Add-Type -Path ${psq(dll)}`;
  return `try {
  Add-Type -AssemblyName System.Windows.Forms
  ${load}
  [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
  [Console]::Out.WriteLine('ready')
  while ($null -ne ($line = [Console]::In.ReadLine())) {
    if ($line -ne 'pick') { continue }
    $owner = New-Object System.Windows.Forms.Form
    $owner.TopMost = $true; $owner.ShowInTaskbar = $false; $owner.Opacity = 0
    $owner.Show(); [ReinsPick]::Front($owner.Handle)
    $path = $null
    $code = [ReinsPick]::Run($owner.Handle, [ref]$path)
    $owner.Close(); $owner.Dispose()
    if ($code -eq 0) { [Console]::Out.WriteLine('path:' + $path) } elseif ($code -eq 1) { [Console]::Out.WriteLine('cancel') } else { [Console]::Out.WriteLine('fail:The dialog could not open') }
  }
} catch { [Console]::Out.WriteLine('fail:' + $_.Exception.Message); exit 2 }
`;
}

interface Warm { child: ReturnType<typeof spawn>; dead: boolean; onLine?: (line: string) => void; onDeath?: () => void }

/**
 * Windows: one PowerShell kept waiting, so a click costs the dialog and not a start plus a compile. `pick` sends it one line;
 * an abort kills it (the dialog goes with it) and the next pick starts another. `warm` starts it ahead of the click; `stop` ends it with the server.
 * ponytail: one dialog at a time (the server replaces an open one by aborting it); two cold-cache compiles at once are not guarded.
 */
export function createPicker(o: { cacheDir: string; env?: NodeJS.ProcessEnv; spawn?: typeof spawn }) {
  const sp = o.spawn ?? spawn;
  let proc: Warm | undefined;
  const start = (): Warm => {
    if (proc && !proc.dead) return proc;
    // No windowsHide: it could hide the dialog itself.
    const child = sp('powershell', ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', Buffer.from(warmScript(o.cacheDir), 'utf16le').toString('base64')], { shell: false, stdio: ['pipe', 'pipe', 'pipe'], ...(o.env ? { env: o.env } : {}) });
    const w: Warm = (proc = { child, dead: false });
    const dec = new StringDecoder('utf8');
    let buf = '';
    child.stdout?.on('data', (c: Buffer | string) => {
      buf += dec.write(c as Buffer);
      for (let n = buf.indexOf('\n'); n >= 0; n = buf.indexOf('\n')) { const line = buf.slice(0, n).replace(/\r$/, ''); buf = buf.slice(n + 1); w.onLine?.(line); }
    });
    child.stderr?.on('data', () => {});
    child.stdin?.on?.('error', () => {});
    const gone = () => { if (w.dead) return; w.dead = true; w.onDeath?.(); };
    child.once('error', gone);
    child.once('close', gone);
    return w;
  };
  const end = (w: Warm) => { w.dead = true; w.child.kill(); };
  return {
    warm(): void { start(); },
    stop(): void { if (proc && !proc.dead) end(proc); proc = undefined; },
    pick(signal: AbortSignal): Promise<string | null> {
      if (signal.aborted) return Promise.resolve(null);
      const w = start();
      return new Promise((resolve, reject) => {
        const finish = () => { signal.removeEventListener('abort', abort); w.onLine = w.onDeath = undefined; };
        const abort = () => { finish(); end(w); resolve(null); };
        signal.addEventListener('abort', abort, { once: true });
        w.onLine = (line) => {
          if (line === 'cancel') { finish(); resolve(null); }
          else if (line.startsWith('path:')) { finish(); resolve(parsePickerOutput(line.slice(5))); }
          else if (line.startsWith('fail:')) { finish(); end(w); reject(new Error(`The folder picker failed: ${line.slice(5, 305)}.`)); }
        };
        w.onDeath = () => { finish(); reject(new Error('The folder picker failed.')); };
        w.child.stdin?.write('pick\n');
      });
    },
  };
}

type Candidate = [command: string, args: string[]];
const CANDIDATES: Record<string, Candidate[]> = {
  darwin: [['osascript', ['-e', 'POSIX path of (choose folder)']]],
  linux: [['zenity', ['--file-selection', '--directory']], ['kdialog', ['--getexistingdirectory']]],
};
export function parsePickerOutput(stdout: string): string | null {
  const s = stdout.replace(/^\uFEFF/, '').trim();
  return s === '' ? null : path.resolve(s);
}

export function pickerExit(platform: string, code: number | null, signal: string | null, stderr: string): 'path' | 'cancel' | 'reject' {
  if (signal !== null) return 'reject';
  if (code === 0) return 'path';
  if (code === 1) return platform !== 'darwin' || stderr.includes('(-128)') ? 'cancel' : 'reject';
  return 'reject';
}

type Ran = { missing: true } | { code: number | null; signal: string | null; stdout: string; stderr: string };

function run([command, args]: Candidate, signal: AbortSignal, env?: NodeJS.ProcessEnv): Promise<Ran> {
  return new Promise((resolve, reject) => {
    // No windowsHide: it could hide the dialog itself.
    const child = spawn(command, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'], ...(env ? { env } : {}) });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => out.push(c));
    child.stderr.on('data', (c: Buffer) => err.push(c));
    const kill = () => { child.kill(); };
    signal.addEventListener('abort', kill, { once: true });
    child.once('error', (e: NodeJS.ErrnoException) => {
      signal.removeEventListener('abort', kill);
      if (e.code === 'ENOENT') resolve({ missing: true });
      else reject(new Error('The folder picker could not start.'));
    });
    child.once('close', (code, sig) => {
      signal.removeEventListener('abort', kill);
      resolve({ code, signal: sig, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
    });
  });
}

let winDefault: ReturnType<typeof createPicker> | undefined;
export async function pickFolder(
  signal: AbortSignal,
  /** `env`: the dialog's environment (`childEnv(...)`); none = this process's. */
  o: { platform?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<string | null> {
  const platform = o.platform ?? process.platform;
  const env = o.env ?? process.env;
  const candidates = CANDIDATES[platform];
  if (platform === 'win32') return (winDefault ??= createPicker({ cacheDir: path.join(os.tmpdir(), 'reins-picker'), ...(o.env ? { env: o.env } : {}) })).pick(signal);
  if (!candidates) throw new Error('This platform has no folder picker.');
  if (platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY) throw new Error('No display: cannot show a folder dialog.');
  for (const candidate of candidates) {
    if (signal.aborted) return null;
    const r = await run(candidate, signal, o.env);
    if ('missing' in r) continue;
    if (signal.aborted) return null;
    const verdict = pickerExit(platform, r.code, r.signal, r.stderr);
    if (verdict === 'reject') throw new Error(`The folder picker failed${r.code !== null ? ` (exit ${r.code})` : ''}${r.stderr.trim() ? `: ${r.stderr.trim().slice(0, 300)}` : ''}.`);
    return verdict === 'path' ? parsePickerOutput(r.stdout) : null;
  }
  throw new Error(`No folder picker found${platform === 'linux' ? ' (install zenity or kdialog)' : ''}.`);
}
