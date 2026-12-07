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
        SetCursorPos(x, y);
        Thread.Sleep(30);
        for (int n = 0; n < (dbl ? 2 : 1); n++) { Send(Mouse(down, 0), Mouse(up, 0)); if (dbl && n == 0) Thread.Sleep(40); }
    }

    static void Drag(int x1, int y1, int x2, int y2)
    {
        SetCursorPos(x1, y1); Thread.Sleep(40);
        Send(Mouse(0x2, 0));
        for (int s = 1; s <= 12; s++) { SetCursorPos(x1 + (x2 - x1) * s / 12, y1 + (y2 - y1) * s / 12); Thread.Sleep(15); }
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
        foreach (var d in down) { Send(d); Thread.Sleep(40); }
        foreach (var u in up) { Send(u); Thread.Sleep(20); }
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
