// The computer helper's one class (W33 C1, spec D5). Compiled by helper.ps1 with Add-Type, which is C# 5: no $"", no ?., no out var, no =>.
// Every coordinate here is a physical pixel (the process is per-monitor DPI aware). Handle() takes one JSON request line and gives one reply line.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Automation;

public static class Native
{
    // ---- Win32 ----
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Explicit)] struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public InputUnion u; }
    delegate bool EnumProc(IntPtr h, IntPtr l);

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] i, int size);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr token);
    [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr t, int cls, out int info, int len, out int ret);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);

    static readonly bool Dpi = SetProcessDpiAwarenessContext(new IntPtr(-4)); // PER_MONITOR_AWARE_V2
    static readonly JavaScriptSerializer Js = Make();
    static JavaScriptSerializer Make() { var j = new JavaScriptSerializer(); j.MaxJsonLength = int.MaxValue; return j; }

    // ---- the reply line ----
    public static string Handle(string line)
    {
        object id = null;
        try
        {
            var req = (Dictionary<string, object>)Js.DeserializeObject(line);
            if (req.ContainsKey("id")) id = req["id"];
            var args = req.ContainsKey("args") ? req["args"] as Dictionary<string, object> : null;
            var res = Call(Str(req, "op"), args ?? new Dictionary<string, object>());
            res["id"] = id;
            res["ok"] = true;
            return Js.Serialize(res);
        }
        catch (Exception e)
        {
            var inner = e is AggregateException && e.InnerException != null ? e.InnerException : e;
            var err = new Dictionary<string, object>();
            err["id"] = id;
            err["error"] = inner.Message;
            return Js.Serialize(err);
        }
    }

    static Dictionary<string, object> Call(string op, Dictionary<string, object> a)
    {
        switch (op)
        {
            case "ping": return D("pid", Process.GetCurrentProcess().Id, "selfAdmin", SelfElevated());
            case "screen": return Screen();
            case "screenshot": return Screenshot(Has(a, "hwnd") ? Lng(a, "hwnd") : 0, Has(a, "maxWidth") ? (int)Num(a, "maxWidth") : 1366);
            case "windows": return D("windows", Windows());
            case "focus": return D("focused", Focus(new IntPtr(Lng(a, "hwnd"))));
            case "click": Click((int)Num(a, "x"), (int)Num(a, "y"), Has(a, "button") ? Str(a, "button") : "left", Has(a, "double") && (bool)a["double"]); return D();
            case "move": SetCursorPos((int)Num(a, "x"), (int)Num(a, "y")); return D();
            case "drag": Drag((int)Num(a, "x"), (int)Num(a, "y"), (int)Num(a, "x2"), (int)Num(a, "y2")); return D();
            case "scroll": Scroll((int)Num(a, "x"), (int)Num(a, "y"), (int)Num(a, "dy")); return D();
            case "type": Type(Str(a, "text"), Has(a, "pause") ? (int)Num(a, "pause") : 20); return D();
            case "keys": Keys(Str(a, "keys")); return D();
            case "elements": return Elements(Lng(a, "hwnd"), Has(a, "max") ? (int)Num(a, "max") : 300, Has(a, "ms") ? (int)Num(a, "ms") : 3000);
            case "invoke": return D("invoked", Invoke(Lng(a, "hwnd"), (int)Num(a, "index")));
            case "elevated": { uint pid = (uint)Num(a, "pid"); bool s = SelfElevated(); bool e = Elevated(pid); return D("admin", e, "blocked", e && !s, "selfAdmin", s); }
            case "windowAt": return WindowAt((int)Num(a, "x"), (int)Num(a, "y"));
            case "mark": return Mark(a);
            case "hold": return Hold(Has(a, "on") && (bool)a["on"]);
            case "cursor": return Cursor((int)Num(a, "x"), (int)Num(a, "y"), Has(a, "pulse") && (bool)a["pulse"]);
            case "cursorInfo": return CursorInfo();
            case "mouse": { POINT p; GetCursorPos(out p); return D("x", p.X, "y", p.Y); }
            case "uia": { IntPtr was = GetForegroundWindow(); bool ok = Timed(delegate () { return Uia(Str(a, "kind"), a); }); KeepFront(was, new IntPtr(Lng(a, "hwnd"))); return D("done", ok); }
            case "post": return D("done", Post(Str(a, "kind"), a));
            case "foreground": return D("hwnd", GetForegroundWindow().ToInt64());
            case "esc": { bool p = EscHit; EscHit = false; return D("pressed", p); }
            case "fakeEsc": if (Environment.GetEnvironmentVariable("REINS_TEST") != "1") throw new Exception("Unknown op: fakeEsc"); if (Armed) EscHit = true; return D();
            case "sample": return Sample((int)Num(a, "x"), (int)Num(a, "y"));
            default: throw new Exception("Unknown op: " + op);
        }
    }

    static bool Has(Dictionary<string, object> a, string k) { return a.ContainsKey(k) && a[k] != null; }
    static double Num(Dictionary<string, object> a, string k) { if (!Has(a, k)) throw new Exception("Missing " + k); return Convert.ToDouble(a[k]); }
    static long Lng(Dictionary<string, object> a, string k) { return (long)Math.Round(Num(a, k)); }
    static string Str(Dictionary<string, object> a, string k) { if (!Has(a, k)) throw new Exception("Missing " + k); return Convert.ToString(a[k]); }
    static Dictionary<string, object> D(params object[] kv)
    {
        var d = new Dictionary<string, object>();
        for (int i = 0; i + 1 < kv.Length; i += 2) d[(string)kv[i]] = kv[i + 1];
        return d;
    }

    // ---- screen and windows ----
    public static Dictionary<string, object> Screen()
    {
        return D("x", GetSystemMetrics(76), "y", GetSystemMetrics(77), "w", GetSystemMetrics(78), "h", GetSystemMetrics(79));
    }

    static string Title(IntPtr h)
    {
        int n = GetWindowTextLength(h);
        if (n <= 0) return "";
        var sb = new StringBuilder(n + 1);
        GetWindowText(h, sb, sb.Capacity);
        return sb.ToString();
    }

    static bool Cloaked(IntPtr h) { int v; return DwmGetWindowAttribute(h, 14, out v, 4) == 0 && v != 0; }

    static List<object> Windows()
    {
        var list = new List<object>();
        EnumWindows(delegate (IntPtr h, IntPtr l)
        {
            if (!IsWindowVisible(h) || Cloaked(h)) return true;
            string t = Title(h);
            if (t.Length == 0) return true;
            RECT r;
            if (!GetWindowRect(h, out r)) return true;
            uint pid; GetWindowThreadProcessId(h, out pid);
            string name = "";
            try { name = Process.GetProcessById((int)pid).ProcessName; } catch (Exception) { }
            list.Add(D("hwnd", h.ToInt64(), "title", t, "pid", (int)pid, "process", name, "x", r.Left, "y", r.Top, "w", r.Right - r.Left, "h", r.Bottom - r.Top, "admin", Elevated(pid)));
            return true;
        }, IntPtr.Zero);
        return list;
    }

    static Dictionary<string, object> WindowAt(int x, int y)
    {
        POINT p; p.X = x; p.Y = y;
        IntPtr h = GetAncestor(WindowFromPoint(p), 2);
        if (h == IntPtr.Zero) return D("hwnd", 0L);
        uint pid; GetWindowThreadProcessId(h, out pid);
        return D("hwnd", h.ToInt64(), "title", Title(h), "pid", (int)pid);
    }

    static bool SelfElevated() { return TokenElevated(Process.GetCurrentProcess().Handle); }

    static bool TokenElevated(IntPtr process)
    {
        IntPtr tok;
        if (!OpenProcessToken(process, 8, out tok)) return true;
        try { int v, n; return !GetTokenInformation(tok, 20, out v, 4, out n) || v != 0; } finally { CloseHandle(tok); }
    }

    // Access denied counts as elevated (a normal process cannot open an elevated one).
    public static bool Elevated(uint pid)
    {
        IntPtr p = OpenProcess(0x1000, false, pid);
        if (p == IntPtr.Zero) return true;
        try { return TokenElevated(p); } finally { CloseHandle(p); }
    }

    static bool Focus(IntPtr h)
    {
        if (!IsWindow(h)) throw new Exception("No such window.");
        if (IsIconic(h)) ShowWindow(h, 9);
        IntPtr fg = GetForegroundWindow();
        uint pid;
        uint me = GetCurrentThreadId();
        uint other = fg == IntPtr.Zero ? me : GetWindowThreadProcessId(fg, out pid);
        bool att = other != me && AttachThreadInput(me, other, true);
        try { BringWindowToTop(h); SetForegroundWindow(h); } finally { if (att) AttachThreadInput(me, other, false); }
        Thread.Sleep(60);
        return GetForegroundWindow() == h;
    }

    // UI Automation on a Win32 button (Invoke) or a RichEdit (SetValue) makes the target take the front. When that happened, the user's window goes back.
    // Only a front window of the target's own process is put back: if the user moved on by themselves, that stays.
    static void KeepFront(IntPtr was, IntPtr target)
    {
        if (was == IntPtr.Zero || !IsWindow(was)) return;
        uint tp, np;
        GetWindowThreadProcessId(target, out tp);
        for (int i = 0; i < 5; i++) // the target takes the front a moment after the call returns
        {
            Thread.Sleep(30);
            IntPtr now = GetForegroundWindow();
            if (now == was) continue;
            uint t = GetWindowThreadProcessId(now, out np), self = GetCurrentThreadId();
            if (np != tp) return;
            bool att = t != self && AttachThreadInput(self, t, true);
            try { SetForegroundWindow(was); } finally { if (att) AttachThreadInput(self, t, false); }
        }
    }

    // ---- screenshot ----
    static bool AllBlack(Bitmap b)
    {
        for (int y = 0; y < b.Height; y += Math.Max(1, b.Height / 24))
            for (int x = 0; x < b.Width; x += Math.Max(1, b.Width / 24))
                if ((b.GetPixel(x, y).ToArgb() & 0xFFFFFF) != 0) return false;
        return true;
    }

    static string Jpeg(Bitmap b)
    {
        ImageCodecInfo codec = null;
        foreach (var c in ImageCodecInfo.GetImageEncoders()) if (c.MimeType == "image/jpeg") codec = c;
        var ps = new EncoderParameters(1);
        ps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 80L);
        using (var ms = new MemoryStream()) { b.Save(ms, codec, ps); return Convert.ToBase64String(ms.ToArray()); }
    }

    static Dictionary<string, object> Screenshot(long hwnd, int maxWidth)
    {
        int ox, oy, w, h;
        if (hwnd == 0) { ox = GetSystemMetrics(76); oy = GetSystemMetrics(77); w = GetSystemMetrics(78); h = GetSystemMetrics(79); }
        else
        {
            RECT r;
            if (!GetWindowRect(new IntPtr(hwnd), out r)) throw new Exception("No such window.");
            ox = r.Left; oy = r.Top; w = r.Right - r.Left; h = r.Bottom - r.Top;
        }
        if (w <= 0 || h <= 0) throw new Exception("The window has no size (is it minimized?).");
        using (var full = new Bitmap(w, h, PixelFormat.Format32bppRgb))
        {
            bool done = false;
            if (hwnd != 0)
            {
                using (var g = Graphics.FromImage(full))
                {
                    IntPtr dc = g.GetHdc();
                    try { done = PrintWindow(new IntPtr(hwnd), dc, 2); } finally { g.ReleaseHdc(dc); }
                }
                if (done && AllBlack(full)) done = false;
            }
            if (!done) using (var g = Graphics.FromImage(full)) g.CopyFromScreen(ox, oy, 0, 0, new Size(w, h));
            int longSide = Math.Max(w, h);
            double scale = maxWidth > 0 && longSide > maxWidth ? (double)maxWidth / longSide : 1.0;
            int sw = Math.Max(1, (int)Math.Round(w * scale)), sh = Math.Max(1, (int)Math.Round(h * scale));
            string b64;
            if (scale == 1.0) b64 = Jpeg(full);
            else using (var small = new Bitmap(sw, sh, PixelFormat.Format24bppRgb))
            {
                using (var g = Graphics.FromImage(small)) { g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.DrawImage(full, 0, 0, sw, sh); }
                b64 = Jpeg(small);
            }
            return D("jpeg", b64, "originX", ox, "originY", oy, "scale", scale, "width", sw, "height", sh);
        }
    }

    // The preview card: a ring at a point and an outline of a rect, in the image's own pixels; boxes are numbered controls ({ n, x, y, w, h }).
    static Dictionary<string, object> Mark(Dictionary<string, object> a)
    {
        using (var ms = new MemoryStream(Convert.FromBase64String(Str(a, "jpeg"))))
        using (var src = new Bitmap(ms))
        using (var bmp = new Bitmap(src.Width, src.Height, PixelFormat.Format24bppRgb))
        using (var g = Graphics.FromImage(bmp))
        {
            g.DrawImage(src, 0, 0, src.Width, src.Height);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using (var pen = new Pen(Color.FromArgb(255, 255, 140, 0), 4))
            using (var thin = new Pen(Color.FromArgb(255, 220, 30, 30), 2))
            using (var font = new Font("Segoe UI", 11, FontStyle.Bold))
            {
                if (Has(a, "rx")) g.DrawRectangle(pen, (float)Num(a, "rx"), (float)Num(a, "ry"), (float)Num(a, "rw"), (float)Num(a, "rh"));
                if (Has(a, "px")) { float px = (float)Num(a, "px"), py = (float)Num(a, "py"); g.DrawEllipse(thin, px - 16, py - 16, 32, 32); g.DrawEllipse(pen, px - 8, py - 8, 16, 16); }
                var boxes = Has(a, "boxes") ? a["boxes"] as System.Collections.IEnumerable : null;
                if (boxes != null)
                    foreach (var o in boxes)
                    {
                        var b = (Dictionary<string, object>)o;
                        g.DrawRectangle(thin, (float)Num(b, "x"), (float)Num(b, "y"), (float)Num(b, "w"), (float)Num(b, "h"));
                        g.DrawString(Convert.ToString(b["n"]), font, Brushes.Red, (float)Num(b, "x"), (float)Num(b, "y") - 18);
                    }
            }
            return D("jpeg", Jpeg(bmp));
        }
    }

    // ---- input ----
    static void Send(params INPUT[] items) { if (SendInput((uint)items.Length, items, Marshal.SizeOf(typeof(INPUT))) != items.Length) throw new Exception("Windows refused the input."); }

    static INPUT Mouse(uint flags, uint data)
    {
        var i = new INPUT(); i.type = 0; i.u.mi.dwFlags = flags; i.u.mi.mouseData = data; return i;
    }

    static INPUT Key(ushort vk, ushort scan, uint flags)
    {
        var i = new INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.wScan = scan; i.u.ki.dwFlags = flags; return i;
    }

    static void Click(int x, int y, string button, bool dbl)
    {
        uint down = 0x2, up = 0x4; // left
        if (button == "right") { down = 0x8; up = 0x10; }
        else if (button == "middle") { down = 0x20; up = 0x40; }
        CheckEsc();
        SetCursorPos(x, y);
        Thread.Sleep(30);
        for (int n = 0; n < (dbl ? 2 : 1); n++) { Send(Mouse(down, 0), Mouse(up, 0)); if (dbl && n == 0) Thread.Sleep(40); }
    }

    static void Drag(int x1, int y1, int x2, int y2)
    {
        SetCursorPos(x1, y1); Thread.Sleep(40);
        Send(Mouse(0x2, 0));
        for (int s = 1; s <= 12; s++) { if (EscHit) { Send(Mouse(0x4, 0)); CheckEsc(); } SetCursorPos(x1 + (x2 - x1) * s / 12, y1 + (y2 - y1) * s / 12); Thread.Sleep(15); }
        Thread.Sleep(40);
        Send(Mouse(0x4, 0));
    }

    // dy > 0 scrolls down, in wheel notches
    static void Scroll(int x, int y, int dy)
    {
        SetCursorPos(x, y); Thread.Sleep(20);
        Send(Mouse(0x800, unchecked((uint)(-dy * 120))));
    }

    // One character at a time, down and up apart, with a pause: Notepad (Windows 11) reads the packet's character late, so a fast run gives it the
    // last character for the earlier ones (measured). `pause` is the knob.
    static void Type(string text, int pause)
    {
        foreach (char c in text)
        {
            CheckEsc();
            if (c == '\r') continue;
            if (c == '\n') { Send(Key(0x0D, 0, 0)); Send(Key(0x0D, 0, 2)); }
            else if (c == '\t') { Send(Key(0x09, 0, 0)); Send(Key(0x09, 0, 2)); }
            else { Send(Key(0, c, 0x4)); Thread.Sleep(pause); Send(Key(0, c, 0x4 | 0x2)); } // KEYEVENTF_UNICODE, then with KEYUP
            Thread.Sleep(pause);
        }
    }

    static readonly Dictionary<string, ushort> Vk = MakeVk();
    static Dictionary<string, ushort> MakeVk()
    {
        var m = new Dictionary<string, ushort>();
        for (char c = 'a'; c <= 'z'; c++) m[c.ToString()] = (ushort)(0x41 + (c - 'a'));
        for (char c = '0'; c <= '9'; c++) m[c.ToString()] = (ushort)(0x30 + (c - '0'));
        for (int f = 1; f <= 12; f++) m["f" + f] = (ushort)(0x6F + f);
        m["ctrl"] = 0x11; m["control"] = 0x11; m["alt"] = 0x12; m["shift"] = 0x10; m["win"] = 0x5B; m["meta"] = 0x5B; m["cmd"] = 0x5B;
        m["enter"] = 0x0D; m["return"] = 0x0D; m["esc"] = 0x1B; m["escape"] = 0x1B; m["tab"] = 0x09; m["space"] = 0x20; m["backspace"] = 0x08;
        m["delete"] = 0x2E; m["del"] = 0x2E; m["insert"] = 0x2D; m["home"] = 0x24; m["end"] = 0x23; m["pageup"] = 0x21; m["pagedown"] = 0x22;
        m["left"] = 0x25; m["up"] = 0x26; m["right"] = 0x27; m["down"] = 0x28;
        return m;
    }
    static bool Extended(ushort vk) { return (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E || vk == 0x5B; }

    static void Keys(string keys)
    {
        var list = new List<ushort>();
        foreach (var part in keys.ToLowerInvariant().Split('+'))
        {
            ushort v;
            if (!Vk.TryGetValue(part.Trim(), out v)) throw new Exception("Unknown key: " + part);
            list.Add(v);
        }
        // Down and up apart with a pause, as Type does: Notepad reads the modifier state late, so a whole chord in one SendInput can reach it as a plain "a".
        var down = new List<INPUT>();
        foreach (var v in list) down.Add(Key(v, 0, Extended(v) ? 1u : 0u));
        var up = new List<INPUT>();
        for (int i = list.Count - 1; i >= 0; i--) up.Add(Key(list[i], 0, (Extended(list[i]) ? 1u : 0u) | 2u));
        CheckEsc();
        foreach (var d in down) { Send(d); Thread.Sleep(40); }
        foreach (var u in up) { Send(u); Thread.Sleep(20); }
    }

    // ---- background delivery (W33 C5): the user's mouse, keys and front window stay alone ----
    // Nothing from here to the next section calls SetCursorPos, SendInput or SetForegroundWindow. The tool asks "uia" first, then "post"; each answers
    // done true or false, and a false from both is a refusal in the tool (never the real mouse).
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref POINT p);
    [DllImport("user32.dll")] static extern IntPtr ChildWindowFromPointEx(IntPtr h, POINT p, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
    [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
    [StructLayout(LayoutKind.Sequential)] struct GUITHREADINFO { public int cbSize, flags; public IntPtr hwndActive, hwndFocus, hwndCapture, hwndMenuOwner, hwndMoveSize, hwndCaret; public RECT rcCaret; }
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint tid, ref GUITHREADINFO i);

    // ponytail: a class-name list. These windows ignore posted mouse and key messages (Chromium and Firefox pages, UWP, Unity, SDL, GLFW); a game with its own
    // class is caught only by the full-screen-with-no-children test below. Add a class here when one is found that takes the post and does nothing.
    static readonly string[] NoPostClass = { "Chrome_", "MozillaWindowClass", "Windows.UI.Core.CoreWindow", "ApplicationFrameWindow", "UnityWndClass", "SDL_app", "GLFW" };

    static bool BadClass(IntPtr h)
    {
        var sb = new StringBuilder(256);
        GetClassName(h, sb, 256);
        foreach (var p in NoPostClass) if (sb.ToString().StartsWith(p, StringComparison.Ordinal)) return true;
        return false;
    }

    static bool NoPost(IntPtr top)
    {
        if (BadClass(top)) return true;
        RECT r;
        return GetWindowRect(top, out r) && r.Right - r.Left >= GetSystemMetrics(0) && r.Bottom - r.Top >= GetSystemMetrics(1) && FindWindowEx(top, IntPtr.Zero, null, null) == IntPtr.Zero;
    }

    static bool Timed(Func<bool> f)
    {
        var t = Task.Run(f);
        try { return t.Wait(3000) && t.Result; } catch (AggregateException e) { throw e.InnerException; }
    }

    // Invoke and its kin can block until a dialog they open is closed, so they are let go after 2 s.
    static void Run(Action f)
    {
        var t = Task.Run(f);
        try { t.Wait(2000); } catch (AggregateException e) { throw e.InnerException; }
    }

    // The element the request names: a numbered one from the last "elements", or the deepest one at the screen point inside the window (so a window that
    // another one covers still answers).
    static AutomationElement Pick(Dictionary<string, object> a)
    {
        if (Has(a, "index"))
        {
            List<AutomationElement> list; int i = (int)Num(a, "index");
            return Last.TryGetValue(Lng(a, "ehwnd"), out list) && i >= 0 && i < list.Count ? list[i] : null;
        }
        if (!Has(a, "x")) return null;
        double x = Num(a, "x"), y = Num(a, "y");
        var walker = TreeWalker.ControlViewWalker;
        var root = AutomationElement.FromHandle(new IntPtr(Lng(a, "hwnd")));
        var cur = root;
        for (int depth = 0; depth < 40; depth++)
        {
            AutomationElement hit = null;
            for (var k = walker.GetFirstChild(cur); k != null; k = walker.GetNextSibling(k))
            {
                try { var r = k.Current.BoundingRectangle; if (!r.IsEmpty && r.Contains(x, y) && !k.Current.IsOffscreen) hit = k; } catch (Exception) { } // the last sibling draws on top
            }
            if (hit == null) break;
            cur = hit;
        }
        return ReferenceEquals(cur, root) ? null : cur;
    }

    static bool Uia(string kind, Dictionary<string, object> a)
    {
        if (kind == "type") return TypeUia(a);
        if (kind != "click" && kind != "scroll") return false; // UI Automation has no pointer move, drag or key
        var el = Pick(a);
        if (el == null) return false;
        return kind == "click" ? Str(a, "button") == "left" && !(Has(a, "double") && (bool)a["double"]) && Activate(el) : ScrollUia(el, (int)Num(a, "dy"));
    }

    // The element or one of its two parents: Invoke, Toggle, Select, then Expand or Collapse.
    static bool Activate(AutomationElement el)
    {
        var walker = TreeWalker.ControlViewWalker;
        for (int i = 0; i < 3 && el != null; i++, el = walker.GetParent(el))
        {
            object p;
            try
            {
                if (el.TryGetCurrentPattern(InvokePattern.Pattern, out p)) { var q = (InvokePattern)p; Run(delegate () { q.Invoke(); }); return true; }
                if (el.TryGetCurrentPattern(TogglePattern.Pattern, out p)) { var q = (TogglePattern)p; Run(delegate () { q.Toggle(); }); return true; }
                if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) { var q = (SelectionItemPattern)p; Run(delegate () { q.Select(); }); return true; }
                if (el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p))
                {
                    var q = (ExpandCollapsePattern)p;
                    bool closed = q.Current.ExpandCollapseState == ExpandCollapseState.Collapsed;
                    Run(delegate () { if (closed) q.Expand(); else q.Collapse(); });
                    return true;
                }
            }
            catch (Exception) { }
        }
        return false;
    }

    static bool ScrollUia(AutomationElement el, int dy)
    {
        var walker = TreeWalker.ControlViewWalker;
        for (int i = 0; i < 4 && el != null; i++, el = walker.GetParent(el))
        {
            object p;
            try
            {
                if (!el.TryGetCurrentPattern(ScrollPattern.Pattern, out p)) continue;
                var sp = (ScrollPattern)p;
                if (!sp.Current.VerticallyScrollable) continue;
                for (int n = 0; n < Math.Abs(dy) * 3; n++) sp.ScrollVertical(dy > 0 ? ScrollAmount.SmallIncrement : ScrollAmount.SmallDecrement); // a notch is about three lines
                return true;
            }
            catch (Exception) { }
        }
        return false;
    }

    // Adds the text to the end of the value of the named control, or of the window's focused (else first) writable Edit or Document.
    // ponytail: SetValue puts the text at the end, not at the caret.
    static bool TypeUia(Dictionary<string, object> a)
    {
        var el = Pick(a);
        object p = null;
        if (el == null)
        {
            var root = AutomationElement.FromHandle(new IntPtr(Lng(a, "hwnd")));
            var cond = new OrCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document));
            foreach (AutomationElement h in root.FindAll(TreeScope.Descendants, cond))
            {
                object q;
                if (!h.TryGetCurrentPattern(ValuePattern.Pattern, out q) || ((ValuePattern)q).Current.IsReadOnly) continue;
                if (el == null || h.Current.HasKeyboardFocus) { el = h; p = q; }
                if (h.Current.HasKeyboardFocus) break;
            }
        }
        else if (!el.TryGetCurrentPattern(ValuePattern.Pattern, out p) || ((ValuePattern)p).Current.IsReadOnly) return false;
        if (el == null || p == null) return false;
        var vp = (ValuePattern)p;
        string add = Str(a, "text").Replace("\r\n", "\n").Replace("\n", "\r\n");
        vp.SetValue(vp.Current.Value + add);
        return true;
    }

    static IntPtr Pack(int x, int y) { return new IntPtr((long)(((uint)(y & 0xFFFF) << 16) | (uint)(x & 0xFFFF))); }

    // The deepest child window of top that holds the screen point.
    static IntPtr ChildAt(IntPtr top, int x, int y)
    {
        IntPtr cur = top;
        for (int i = 0; i < 20; i++)
        {
            POINT c; c.X = x; c.Y = y;
            ScreenToClient(cur, ref c);
            IntPtr k = ChildWindowFromPointEx(cur, c, 7); // skip invisible, disabled, transparent
            if (k == IntPtr.Zero || k == cur) break;
            cur = k;
        }
        return cur;
    }

    // A screen point as the client lParam of window h.
    static IntPtr Lp(IntPtr h, int x, int y) { POINT p; p.X = x; p.Y = y; ScreenToClient(h, ref p); return Pack(p.X, p.Y); }

    // The control that has the keyboard focus inside the window's own thread (it does not need to be the front window).
    static IntPtr FocusOf(IntPtr top)
    {
        uint pid; uint tid = GetWindowThreadProcessId(top, out pid);
        var i = new GUITHREADINFO(); i.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
        return GetGUIThreadInfo(tid, ref i) && i.hwndFocus != IntPtr.Zero ? i.hwndFocus : top;
    }

    static bool Post(string kind, Dictionary<string, object> a)
    {
        IntPtr top = new IntPtr(Lng(a, "hwnd"));
        if (!IsWindow(top) || NoPost(top)) return false;
        int x = Has(a, "x") ? (int)Num(a, "x") : 0, y = Has(a, "y") ? (int)Num(a, "y") : 0;
        CheckEsc();
        switch (kind)
        {
            case "move": { IntPtr k = ChildAt(top, x, y); return !BadClass(k) && PostMessage(k, 0x200, IntPtr.Zero, Lp(k, x, y)); }
            case "click":
            {
                string b = Has(a, "button") ? Str(a, "button") : "left";
                uint down = 0x201, up = 0x202, dbl = 0x203; int mk = 1; // left
                if (b == "right") { down = 0x204; up = 0x205; dbl = 0x206; mk = 2; }
                else if (b == "middle") { down = 0x207; up = 0x208; dbl = 0x209; mk = 0x10; }
                IntPtr k = ChildAt(top, x, y);
                if (BadClass(k)) return false;
                IntPtr lp = Lp(k, x, y);
                bool ok = PostMessage(k, 0x200, IntPtr.Zero, lp);
                ok &= PostMessage(k, down, new IntPtr(mk), lp);
                ok &= PostMessage(k, up, IntPtr.Zero, lp);
                if (Has(a, "double") && (bool)a["double"]) { Thread.Sleep(40); ok &= PostMessage(k, dbl, new IntPtr(mk), lp); ok &= PostMessage(k, up, IntPtr.Zero, lp); }
                return ok;
            }
            case "drag":
            {
                int x2 = (int)Num(a, "x2"), y2 = (int)Num(a, "y2");
                IntPtr k = ChildAt(top, x, y);
                if (BadClass(k)) return false;
                bool ok = PostMessage(k, 0x200, IntPtr.Zero, Lp(k, x, y));
                ok &= PostMessage(k, 0x201, new IntPtr(1), Lp(k, x, y));
                for (int s = 1; s <= 12; s++) { CheckEsc(); ok &= PostMessage(k, 0x200, new IntPtr(1), Lp(k, x + (x2 - x) * s / 12, y + (y2 - y) * s / 12)); Thread.Sleep(15); }
                return ok & PostMessage(k, 0x202, IntPtr.Zero, Lp(k, x2, y2));
            }
            case "scroll":
            {
                int dy = (int)Num(a, "dy");
                IntPtr k = ChildAt(top, x, y);
                if (BadClass(k)) return false;
                bool ok = true;
                int wp = unchecked((int)((uint)(ushort)(short)(dy > 0 ? -120 : 120) << 16)); // one notch; the wheel's lParam is in screen pixels
                for (int n = 0; n < Math.Abs(dy); n++) ok &= PostMessage(k, 0x20A, new IntPtr(wp), Pack(x, y));
                return ok;
            }
            case "type":
            {
                IntPtr f = FocusOf(top);
                if (BadClass(f)) return false;
                bool ok = true;
                foreach (char c in Str(a, "text"))
                {
                    if (c == '\r') continue;
                    ok &= PostMessage(f, 0x102, new IntPtr(c == '\n' ? 0x0D : c), IntPtr.Zero); // WM_CHAR
                    Thread.Sleep(5);
                }
                return ok;
            }
            case "key":
            {
                var parts = Str(a, "keys").ToLowerInvariant().Split('+');
                if (parts.Length != 1) return false; // a chord needs the key state, which a posted message does not set
                ushort v;
                if (!Vk.TryGetValue(parts[0].Trim(), out v)) throw new Exception("Unknown key: " + parts[0]);
                if (v == 0x11 || v == 0x12 || v == 0x10 || v == 0x5B) return false;
                IntPtr f = FocusOf(top);
                if (BadClass(f)) return false;
                uint scan = MapVirtualKey(v, 0);
                uint lpDown = 1 | (scan << 16) | (Extended(v) ? 1u << 24 : 0u);
                return PostMessage(f, 0x100, new IntPtr(v), new IntPtr(unchecked((int)lpDown))) & PostMessage(f, 0x101, new IntPtr(v), new IntPtr(unchecked((int)(lpDown | 0xC0000000u))));
            }
            default: return false;
        }
    }

    // ---- Esc and the agent cursor (W33 C3 and C4, spec D5) ----
    // One STA thread owns the cursor window and the low-level keyboard hook (the hook needs its message loop). It starts on the first "hold" or "cursor" op and
    // dies with the process (background thread: the helper exits on stdin EOF, and the window and the hook go with it).
    // Armed: while the computer is held. An Esc the user pressed (not the injected flag, so not Reins' own sends) sets EscHit; the "esc" op reads and clears it,
    // and the input loops above stop at CheckEsc.
    delegate IntPtr HookProc(int code, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, HookProc p, IntPtr mod, uint thread);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr h, uint affinity);
    [DllImport("user32.dll")] static extern bool GetWindowDisplayAffinity(IntPtr h, out uint affinity);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr h, int index);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);

    static volatile bool EscHit;
    static volatile bool Armed;
    static Thread Ui;
    static System.Windows.Forms.Control Ctl;
    static HookProc Hook; // kept alive: the hook calls it for as long as the process lives
    static CursorForm Cur;
    static System.Windows.Forms.Timer CurTimer;
    static long CurHandle;
    const int IdleMs = 2000;

    static void CheckEsc() { if (Armed && EscHit) throw new Exception("The user pressed Esc."); }

    static IntPtr OnKey(int code, IntPtr w, IntPtr l)
    {
        if (code >= 0 && (w.ToInt32() == 0x100 || w.ToInt32() == 0x104) && Marshal.ReadInt32(l, 0) == 0x1B && (Marshal.ReadInt32(l, 8) & 0x10) == 0 && Armed) EscHit = true;
        return CallNextHookEx(IntPtr.Zero, code, w, l);
    }

    static void StartUi()
    {
        if (Ui != null) return;
        var ready = new ManualResetEvent(false);
        string fail = null;
        Ui = new Thread(delegate ()
        {
            try
            {
                Hook = OnKey;
                if (SetWindowsHookEx(13, Hook, GetModuleHandle(Process.GetCurrentProcess().MainModule.ModuleName), 0) == IntPtr.Zero) fail = "The Esc hook was refused (error " + Marshal.GetLastWin32Error() + ").";
                Ctl = new System.Windows.Forms.Control();
                var unused = Ctl.Handle;
            }
            catch (Exception e) { fail = e.Message; }
            ready.Set();
            if (fail == null) System.Windows.Forms.Application.Run();
        });
        Ui.SetApartmentState(ApartmentState.STA);
        Ui.IsBackground = true;
        Ui.Start();
        ready.WaitOne();
        if (fail != null) { Ui = null; throw new Exception(fail); }
    }

    // on: arm the Esc watch (and clear an old press). off: the cursor window goes and the watch stops.
    static Dictionary<string, object> Hold(bool on)
    {
        if (!on && Ui == null) { Armed = false; return D(); }
        StartUi();
        Ctl.Invoke(new Action(delegate ()
        {
            Armed = on;
            if (on) EscHit = false;
            if (!on) DropCursor();
        }));
        return D();
    }

    // Runs on the UI thread.
    static void DropCursor()
    {
        if (CurTimer != null) CurTimer.Stop();
        if (Cur != null) { Cur.Close(); Cur.Dispose(); Cur = null; }
        CurHandle = 0;
    }

    // Puts the cursor at a screen point (physical pixels, the click's own) and shows it; pulse adds the click ring. It hides after IdleMs with no call.
    static Dictionary<string, object> Cursor(int x, int y, bool pulse)
    {
        StartUi();
        Ctl.Invoke(new Action(delegate ()
        {
            if (Cur == null)
            {
                Cur = new CursorForm();
                Cur.Show();
                CurHandle = Cur.Handle.ToInt64();
                SetWindowDisplayAffinity(Cur.Handle, 0x11); // WDA_EXCLUDEFROMCAPTURE: not in screenshots
                CurTimer = new System.Windows.Forms.Timer();
                CurTimer.Interval = 30;
                CurTimer.Tick += delegate (object s, EventArgs e)
                {
                    if (Cur == null) { CurTimer.Stop(); return; }
                    if (Environment.TickCount - Cur.LastAt > IdleMs && !Cur.Pulsing) { Cur.Hide(); CurTimer.Stop(); }
                    else Cur.Draw();
                };
            }
            else if (!Cur.Visible) Cur.Show();
            Cur.Place(x, y, pulse);
            CurTimer.Start();
        }));
        return D();
    }

    // For the test: the cursor window as Windows sees it.
    static Dictionary<string, object> CursorInfo()
    {
        if (Ui == null) return D("exists", false);
        bool vis = false; long hwnd = 0;
        Ctl.Invoke(new Action(delegate () { if (Cur != null) { vis = Cur.Visible; hwnd = CurHandle; } }));
        if (hwnd == 0) return D("exists", false);
        uint aff; GetWindowDisplayAffinity(new IntPtr(hwnd), out aff);
        long ex = GetWindowLongPtr(new IntPtr(hwnd), -20).ToInt64();
        RECT r; GetWindowRect(new IntPtr(hwnd), out r);
        return D("exists", IsWindow(new IntPtr(hwnd)), "visible", vis, "topmost", (ex & 0x8) != 0, "clickThrough", (ex & 0x20) != 0, "noActivate", (ex & 0x08000000) != 0, "affinity", (int)aff, "x", r.Left, "y", r.Top, "w", r.Right - r.Left, "h", r.Bottom - r.Top, "hotX", CursorForm.HX, "hotY", CursorForm.HY, "hwnd", hwnd);
    }

    // The colour of one screen pixel, as the screenshot sees it (the test reads the cursor's arrow with it).
    static Dictionary<string, object> Sample(int x, int y)
    {
        using (var b = new Bitmap(1, 1, PixelFormat.Format32bppRgb))
        {
            using (var g = Graphics.FromImage(b)) g.CopyFromScreen(x, y, 0, 0, new Size(1, 1));
            return D("rgb", (b.GetPixel(0, 0).ToArgb() & 0xFFFFFF).ToString("x6"));
        }
    }

    // ---- UI Automation ----
    static readonly Dictionary<long, List<AutomationElement>> Last = new Dictionary<long, List<AutomationElement>>();

    // A walk on a worker thread that the caller stops waiting for after ms: Electron and Chrome windows can take long, and what was found by then is kept.
    static Dictionary<string, object> Elements(long hwnd, int max, int ms)
    {
        var found = new List<object>();
        var refs = new List<AutomationElement>();
        bool done = false;
        var worker = new Thread(delegate ()
        {
            try
            {
                var cr = new CacheRequest();
                cr.Add(AutomationElement.NameProperty); cr.Add(AutomationElement.ControlTypeProperty); cr.Add(AutomationElement.BoundingRectangleProperty);
                cr.Add(AutomationElement.IsEnabledProperty); cr.Add(AutomationElement.IsOffscreenProperty); cr.Add(AutomationElement.IsInvokePatternAvailableProperty);
                cr.Add(ValuePattern.ValueProperty);
                cr.TreeScope = TreeScope.Element;
                var walker = TreeWalker.ControlViewWalker;
                AutomationElement root;
                using (cr.Activate()) root = AutomationElement.FromHandle(new IntPtr(hwnd));
                var stack = new Stack<AutomationElement>();
                stack.Push(root);
                while (stack.Count > 0)
                {
                    var el = stack.Pop();
                    if (!ReferenceEquals(el, root)) Add(el, found, refs, max);
                    lock (found) { if (found.Count >= max) break; }
                    var kids = new List<AutomationElement>();
                    AutomationElement k;
                    using (cr.Activate()) k = walker.GetFirstChild(el, cr);
                    while (k != null) { kids.Add(k); using (cr.Activate()) k = walker.GetNextSibling(k, cr); }
                    for (int i = kids.Count - 1; i >= 0; i--) stack.Push(kids[i]);
                }
            }
            catch (Exception) { }
            done = true;
        });
        worker.IsBackground = true;
        worker.SetApartmentState(ApartmentState.MTA);
        worker.Start();
        worker.Join(ms);
        List<object> snap;
        lock (found) { snap = new List<object>(found); Last[hwnd] = new List<AutomationElement>(refs); }
        return D("elements", snap, "cut", !done || snap.Count >= max);
    }

    static void Add(AutomationElement el, List<object> found, List<AutomationElement> refs, int max)
    {
        var c = el.Cached;
        if (!c.IsEnabled || c.IsOffscreen) return;
        var r = c.BoundingRectangle;
        if (r.IsEmpty || r.Width <= 0 || r.Height <= 0) return;
        string type = c.ControlType.ProgrammaticName.Replace("ControlType.", "");
        bool invoke = false;
        try { invoke = (bool)el.GetCachedPropertyValue(AutomationElement.IsInvokePatternAvailableProperty); } catch (Exception) { }
        string value = null;
        try { object v = el.GetCachedPropertyValue(ValuePattern.ValueProperty, true); value = v as string; } catch (Exception) { }
        if (value == null && (type == "Edit" || type == "Document"))
        {
            try { value = ((TextPattern)el.GetCurrentPattern(TextPattern.Pattern)).DocumentRange.GetText(500); } catch (Exception) { }
        }
        bool keep = c.Name.Length > 0 || invoke || type == "Edit" || type == "Document" || type == "ComboBox" || type == "CheckBox" || type == "RadioButton" || type == "Slider";
        if (!keep) return;
        lock (found)
        {
            if (found.Count >= max) return;
            found.Add(D("index", found.Count, "name", c.Name, "type", type, "x", (int)r.X, "y", (int)r.Y, "w", (int)r.Width, "h", (int)r.Height, "invoke", invoke, "value", value));
            refs.Add(el);
        }
    }

    // Invoke can block until a dialog it opens is closed, so it is let go after 2 s.
    static bool Invoke(long hwnd, int index)
    {
        List<AutomationElement> list;
        if (!Last.TryGetValue(hwnd, out list) || index < 0 || index >= list.Count) throw new Exception("No such element. Ask for the elements again.");
        var el = list[index];
        var t = Task.Run(delegate () { ((InvokePattern)el.GetCurrentPattern(InvokePattern.Pattern)).Invoke(); });
        try { t.Wait(2000); } catch (AggregateException e) { throw e.InnerException; }
        return true;
    }
}

// The agent's cursor: one small window, click-through, top-most, never takes focus. It is drawn into a 32-bit bitmap and put on screen with
// UpdateLayeredWindow, so the corners are clear. The arrow's tip is at (HX, HY) of the window, the click ring grows around that point.
public class CursorForm : System.Windows.Forms.Form
{
    public const int W = 120, H = 90, HX = 40, HY = 40, PulseMs = 280;
    public int LastAt;
    int px, py, pulseAt;
    static readonly Color Tan = Color.FromArgb(255, 0xD3, 0x9A, 0x5A);
    static readonly Color Ink = Color.FromArgb(255, 0x2B, 0x21, 0x18);

    [StructLayout(LayoutKind.Sequential)] struct PT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct SZ { public int W, H; }
    [StructLayout(LayoutKind.Sequential)] struct BLEND { public byte Op, Flags, Alpha, Format; }
    [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr h, IntPtr dst, ref PT pos, ref SZ size, IntPtr src, ref PT from, int key, ref BLEND b, int flags);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);

    public CursorForm()
    {
        FormBorderStyle = System.Windows.Forms.FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = System.Windows.Forms.FormStartPosition.Manual;
        Size = new Size(W, H);
    }

    public bool Pulsing { get { return pulseAt != 0 && Environment.TickCount - pulseAt < PulseMs; } }

    protected override bool ShowWithoutActivation { get { return true; } }

    // WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
    protected override System.Windows.Forms.CreateParams CreateParams
    {
        get { var p = base.CreateParams; p.ExStyle |= 0x80000 | 0x20 | 0x8 | 0x08000000 | 0x80; return p; }
    }

    public void Place(int x, int y, bool pulse)
    {
        px = x; py = y;
        LastAt = Environment.TickCount;
        if (pulse) pulseAt = LastAt == 0 ? 1 : LastAt;
        Draw();
    }

    public void Draw()
    {
        if (!IsHandleCreated) return;
        using (var bmp = new Bitmap(W, H, PixelFormat.Format32bppArgb))
        {
            using (var g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                if (Pulsing)
                {
                    float t = (Environment.TickCount - pulseAt) / (float)PulseMs, r = 8 + 24 * t;
                    using (var ring = new Pen(Color.FromArgb((int)(255 * (1 - t)), Tan), 3))
                        g.DrawEllipse(ring, HX - r, HY - r, 2 * r, 2 * r);
                }
                var arrow = new PointF[] { new PointF(0, 0), new PointF(0, 22), new PointF(6, 17), new PointF(10, 27), new PointF(14, 25), new PointF(9.5f, 16), new PointF(17, 16) };
                for (int i = 0; i < arrow.Length; i++) { arrow[i].X += HX; arrow[i].Y += HY; }
                using (var fill = new SolidBrush(Tan)) g.FillPolygon(fill, arrow);
                using (var line = new Pen(Ink, 1.5f)) { line.LineJoin = LineJoin.Round; g.DrawPolygon(line, arrow); }
                using (var f = new Font("Segoe UI", 8.5f, FontStyle.Bold))
                {
                    var box = new RectangleF(HX + 18, HY + 20, 44, 18);
                    using (var fill = new SolidBrush(Tan)) g.FillRectangle(fill, box);
                    using (var line = new Pen(Ink, 1)) g.DrawRectangle(line, box.X, box.Y, box.Width, box.Height);
                    var fmt = new StringFormat(); fmt.Alignment = StringAlignment.Center; fmt.LineAlignment = StringAlignment.Center;
                    using (var ink = new SolidBrush(Ink)) g.DrawString("Reins", f, ink, box, fmt);
                }
            }
            IntPtr screen = GetDC(IntPtr.Zero), mem = CreateCompatibleDC(screen), hbm = bmp.GetHbitmap(Color.FromArgb(0)), old = SelectObject(mem, hbm);
            try
            {
                var pos = new PT(); pos.X = px - HX; pos.Y = py - HY;
                var size = new SZ(); size.W = W; size.H = H;
                var from = new PT();
                var blend = new BLEND(); blend.Op = 0; blend.Alpha = 255; blend.Format = 1; // AC_SRC_OVER, AC_SRC_ALPHA
                UpdateLayeredWindow(Handle, screen, ref pos, ref size, mem, ref from, 0, ref blend, 2); // ULW_ALPHA
            }
            finally { SelectObject(mem, old); DeleteObject(hbm); DeleteDC(mem); ReleaseDC(IntPtr.Zero, screen); }
        }
    }
}