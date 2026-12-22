# Watches for a real Esc while Reins uses the computer: prints `ready`, then `esc` for each press. A low-level keyboard hook, as OnKey in
# computer/Native.cs: keys sent by a program carry the injected flag and are ignored, and every key goes on to the app. It ends when its stdin closes.
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
public static class EscWatch {
    delegate IntPtr HookProc(int code, IntPtr w, IntPtr l);
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int id, HookProc p, IntPtr mod, uint thread);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr w, IntPtr l);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
    static HookProc Hook; // kept alive: the hook calls it for as long as the process lives

    static IntPtr OnKey(int code, IntPtr w, IntPtr l) {
        // WM_KEYDOWN or WM_SYSKEYDOWN, VK_ESCAPE, not injected
        if (code >= 0 && (w.ToInt32() == 0x100 || w.ToInt32() == 0x104) && Marshal.ReadInt32(l, 0) == 0x1B && (Marshal.ReadInt32(l, 8) & 0x10) == 0)
            ThreadPool.QueueUserWorkItem(delegate { Console.Out.WriteLine("esc"); Console.Out.Flush(); });
        return CallNextHookEx(IntPtr.Zero, code, w, l);
    }

    public static void Run() {
        Hook = OnKey;
        if (SetWindowsHookEx(13, Hook, GetModuleHandle(Process.GetCurrentProcess().MainModule.ModuleName), 0) == IntPtr.Zero)
            throw new Exception("The Esc hook was refused (error " + Marshal.GetLastWin32Error() + ").");
        Thread eof = new Thread(delegate () { while (Console.In.ReadLine() != null) { } Environment.Exit(0); });
        eof.IsBackground = true;
        eof.Start();
        Console.Out.WriteLine("ready");
        Console.Out.Flush();
        System.Windows.Forms.Application.Run(); // the hook needs this thread's message loop
    }
}
'@
[EscWatch]::Run()
