// Reports what Electron cannot see: a press and hold on a file in Explorer or on the desktop, files being dragged,
// what is selected, and which picture or video a known viewer has open.
// It reads state through documented Windows interfaces and never injects code. The one hook it uses (mouse wheel)
// exists only while the wheel is open during a hold, and is what keeps the folder behind from scrolling.
//
// Commands on stdin, one per line:  sel | end | clear | cfg {"hold":bool,"alt":bool,"delay":ms,"badge":bool}
// Events on stdout, one JSON object per line:
//   {"sel":[..]}  {"drag":true,"files":[..]}  {"drag":false}
//   {"hold":[..],"x":,"y":}  {"scroll":±1}  {"release":true,"x":,"y":,"dragged":bool}  {"cancel":true}
//   {"game":bool}  another program covers a whole screen, so NOVI should rest
//   {"viewer":true} a picture viewer or video player came to the front; what it shows is not known yet
//   {"view":null | {"id","kind","app","name","path","looking","covered","l","t","r","b"}} looking: the name is known, the folder not yet
// Coordinates are physical pixels.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using Accessibility;

static class Helper {
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int x, y; }
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int l, t, r, b; }
  [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public IntPtr w, l; public uint time; public POINT pt; }
  [StructLayout(LayoutKind.Sequential)] struct MSLLHOOKSTRUCT { public POINT pt; public uint mouseData, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int size; public RECT monitor, work; public uint flags; }
  delegate IntPtr HookProc(int code, IntPtr w, IntPtr l);

  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern int GetDpiForSystem();
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, int flag);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int how);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, int flags);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO i);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, HookProc fn, IntPtr module, uint thread);
  [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int code, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint a, uint b);
  [DllImport("user32.dll")] static extern bool PostThreadMessage(uint thread, uint msg, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string n);
  [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint size, time; }
  [StructLayout(LayoutKind.Sequential)] struct POWER_THROTTLING { public uint version, control, state; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO i);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern bool SetProcessInformation(IntPtr p, int kind, ref POWER_THROTTLING i, int size);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr p, int flags, StringBuilder s, ref int n);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);

  [ComImport, Guid("6D5140C1-7436-11CE-8034-00AA006009FA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IServiceProvider { [PreserveSig] int QueryService(ref Guid service, ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
  [ComImport, Guid("00000114-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IOleWindow { [PreserveSig] int GetWindow(out IntPtr h); }

  // ---- output, written on its own thread so nothing time-critical ever waits for the app

  static readonly BlockingCollection<object> outbox = new BlockingCollection<object>();
  static readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
  static void Send(object o) { outbox.Add(o); }
  static void Writer() {
    var w = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    foreach (var o in outbox.GetConsumingEnumerable()) { try { w.WriteLine(json.Serialize(o)); w.Flush(); } catch { return; } }
  }

  // ---- questions to other programs run on one worker, so a program that answers slowly cannot stall the mouse loop

  static readonly BlockingCollection<Action> work = new BlockingCollection<Action>();
  static void Worker() { foreach (var a in work.GetConsumingEnumerable()) { try { a(); } catch { } } }
  static Thread Start(ThreadStart f, bool sta) { var t = new Thread(f); t.IsBackground = true; if (sta) t.SetApartmentState(ApartmentState.STA); t.Start(); return t; }

  static string ClassOf(IntPtr h) { var s = new StringBuilder(64); GetClassName(h, s, 64); return s.ToString(); }
  static string TitleOf(IntPtr h) { var s = new StringBuilder(1024); GetWindowText(h, s, 1024); return s.ToString(); }
  static bool IsDesktop(string c) { return c == "Progman" || c == "WorkerW"; }
  static bool IsExplorer(string c) { return c == "CabinetWClass" || IsDesktop(c); }

  static bool DragImageVisible() {
    IntPtr h = IntPtr.Zero;
    while ((h = FindWindowEx(IntPtr.Zero, h, "SysDragImage", null)) != IntPtr.Zero) if (IsWindowVisible(h)) return true;
    return false;
  }

  // ---- Explorer

  static dynamic shell;
  static dynamic Windows() { if (shell == null) shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application")); return shell.Windows(); }

  static IntPtr TabWindow(object w) {
    try {
      var sp = w as IServiceProvider; if (sp == null) return IntPtr.Zero;
      Guid sid = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837"), iid = new Guid("00000114-0000-0000-C000-000000000046");
      object b; if (sp.QueryService(ref sid, ref iid, out b) != 0) return IntPtr.Zero;
      IntPtr h; return ((IOleWindow)b).GetWindow(out h) == 0 ? h : IntPtr.Zero;
    } catch { return IntPtr.Zero; }
  }

  static dynamic ViewOf(IntPtr root) {
    string cls = ClassOf(root);
    dynamic windows = Windows();
    if (IsDesktop(cls)) { int hwnd = 0; object loc = 0, r = null; return windows.FindWindowSW(ref loc, ref r, 8, ref hwnd, 1); }
    if (cls != "CabinetWClass") return null;
    IntPtr tab = FindWindowEx(root, IntPtr.Zero, "ShellTabWindowClass", null); // Windows 11: the front tab comes first
    dynamic any = null;
    int n = windows.Count;
    for (int i = 0; i < n; i++) {
      dynamic w = windows.Item(i);
      if (w == null || (long)w.HWND != root.ToInt64()) continue;
      any = w;
      if (tab == IntPtr.Zero || TabWindow(w) == tab) return w;
    }
    return any;
  }

  static List<string> Selection(IntPtr root) {
    var r = new List<string>();
    try { dynamic v = ViewOf(root); if (v != null) foreach (dynamic item in v.Document.SelectedItems()) { string p = item.Path; if (File.Exists(p)) r.Add(p); } } catch { }
    return r;
  }

  static IEnumerable<string> OpenFolders() {
    var r = new List<string>();
    try { dynamic ws = Windows(); int n = ws.Count; for (int i = 0; i < n; i++) try { dynamic w = ws.Item(i); if (w != null) r.Add((string)w.Document.Folder.Self.Path); } catch { } } catch { }
    r.Add(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory));
    return r.Where(Directory.Exists).Distinct();
  }

  [DllImport("oleacc.dll")] static extern int AccessibleObjectFromPoint(POINT p, [MarshalAs(UnmanagedType.Interface)] out IAccessible a, [MarshalAs(UnmanagedType.Struct)] out object child);

  /// Names of what is at a point, from the thing itself outwards. Two sources, because UI Automation stops at invisible
  /// overlays that lie over the whole screen (NVIDIA, Discord and others), while this older one looks through them as the mouse does.
  static List<string> NamesAt(POINT p) {
    var r = new List<string>();
    try {
      IAccessible a; object child;
      if (AccessibleObjectFromPoint(p, out a, out child) == 0) for (int i = 0; i < 5 && a != null; i++, child = 0) {
        int role = Convert.ToInt32(a.get_accRole(child));
        if (role == 9 || role == 10 || role == 16 || role == 33 || role == 35) break; // window, client area, pane, list, tree: past the item
        string n = a.get_accName(child); if (!string.IsNullOrEmpty(n)) r.Add(n);
        if (Convert.ToInt32(child) == 0) a = a.accParent as IAccessible;
      }
    } catch { }
    try { string n = ItemAt(p); if (n != null) r.Add(n); } catch { }
    return r;
  }
  /// Name of the file item at a point; null over empty space, folders in the tree, scroll bars and so on.
  static string ItemAt(POINT p) {
    var e = AutomationElement.FromPoint(new System.Windows.Point(p.x, p.y));
    for (int i = 0; i < 5 && e != null; i++, e = TreeWalker.ControlViewWalker.GetParent(e)) {
      var c = e.Current.ControlType;
      if (c == ControlType.ListItem || c == ControlType.DataItem) return e.Current.Name;
      if (c == ControlType.Window || c == ControlType.List) return null;
    }
    return null;
  }
  static bool SameName(string path, string shown) {
    return shown != null && (string.Equals(Path.GetFileName(path), shown, StringComparison.OrdinalIgnoreCase) || string.Equals(Path.GetFileNameWithoutExtension(path), shown, StringComparison.OrdinalIgnoreCase));
  }

  /// The files a press at this point has picked up. The item under the pointer must be one of the selected ones.
  static List<string> Pressed(IntPtr root, POINT p) {
    var names = NamesAt(p);
    if (names.Count == 0) return new List<string>();
    for (int i = 0; i < 6; i++) {
      var s = Selection(root);
      if (s.Any(f => names.Any(n => SameName(f, n)))) return s;
      Thread.Sleep(25); // Explorer has not taken in the click yet
    }
    return new List<string>();
  }

  // ---- mouse wheel, only while the wheel is open during a hold

  static uint hookThread; static IntPtr hook; static HookProc hookProc; static int turned;
  static void HookLoop() {
    hookThread = GetCurrentThreadId();
    hookProc = OnMouse;
    MSG m;
    while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) {
      if (m.message == 0x8001 && hook == IntPtr.Zero) { turned = 0; hook = SetWindowsHookEx(14, hookProc, GetModuleHandle(null), 0); }
      if (m.message == 0x8002 && hook != IntPtr.Zero) { UnhookWindowsHookEx(hook); hook = IntPtr.Zero; }
    }
  }
  static void Wheel(bool on) { PostThreadMessage(hookThread, on ? 0x8001u : 0x8002u, IntPtr.Zero, IntPtr.Zero); }
  static IntPtr OnMouse(int code, IntPtr w, IntPtr l) {
    if (code == 0 && (long)w == 0x020A) {
      var s = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(l, typeof(MSLLHOOKSTRUCT));
      turned += (short)(s.mouseData >> 16);
      while (Math.Abs(turned) >= 120) { int d = Math.Sign(turned); turned -= d * 120; Send(new { scroll = -d }); }
      return (IntPtr)1;
    }
    return CallNextHookEx(hook, code, w, l);
  }

  // ---- which file a viewer shows

  static readonly HashSet<string> IMG = new HashSet<string>("jpg jpeg jpe jfif png webp heic heif avif tif tiff bmp gif".Split(' '), StringComparer.OrdinalIgnoreCase);
  static readonly HashSet<string> VID = new HashSet<string>("mp4 m4v mov mkv webm avi wmv mpg mpeg ts mts m2ts 3gp flv ogv".Split(' '), StringComparer.OrdinalIgnoreCase);
  static readonly Dictionary<string, string> VIEWERS = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
    { "Photos", "image" }, { "Microsoft.Photos", "image" }, { "PhotosApp", "image" }, { "i_view64", "image" }, { "i_view32", "image" }, { "ImageGlass", "image" }, { "FSViewer", "image" },
    { "xnviewmp", "image" }, { "xnview", "image" }, { "nomacs", "image" }, { "JPEGView", "image" }, { "Honeyview", "image" },
    { "Microsoft.Media.Player", "video" }, { "Video.UI", "video" }, { "wmplayer", "video" }, { "vlc", "video" }, { "mpc-hc64", "video" }, { "mpc-hc", "video" }, { "mpc-be64", "video" },
    { "PotPlayerMini64", "video" }, { "PotPlayerMini", "video" }, { "mpv", "video" },
  };
  static bool IsKind(string path, string kind) { try { string e = Path.GetExtension(path); return e.Length > 1 && (kind == "image" ? IMG : VID).Contains(e.Substring(1)); } catch { return false; } }

  class View { public IntPtr hwnd; public uint pid; public string app, kind, title, name, path, folder; public RECT rect; public bool settled, looking; public long asked, since, front; public double seconds; public int misses; public bool covered; }

  static View Identify(IntPtr h) {
    uint pid; GetWindowThreadProcessId(h, out pid);
    if (ClassOf(h) == "ApplicationFrameWindow") { // Store apps draw inside a frame that belongs to Windows
      IntPtr core = FindWindowEx(h, IntPtr.Zero, "Windows.UI.Core.CoreWindow", null);
      if (core == IntPtr.Zero) return null;
      GetWindowThreadProcessId(core, out pid);
    }
    string n = NameOf(pid), kind;
    return n != null && VIEWERS.TryGetValue(n, out kind) ? new View { hwnd = h, pid = pid, app = n, kind = kind } : null;
  }
  /// Asks about this one program. Process.ProcessName would list every program on the PC each time.
  static string NameOf(uint pid) {
    IntPtr p = OpenProcess(0x1000, false, pid); if (p == IntPtr.Zero) return null;
    try { var s = new StringBuilder(1024); int n = s.Capacity; return QueryFullProcessImageName(p, 0, s, ref n) ? Path.GetFileNameWithoutExtension(s.ToString()) : null; }
    finally { CloseHandle(p); }
  }

  // Windows' own list of what is playing, the one behind the volume flyout. It keeps the title and length while a player hides its controls.
  static T Await<T>(global::Windows.Foundation.IAsyncOperation<T> o, int ms = 1500) { for (int i = 0; i < ms / 10 && o.Status == global::Windows.Foundation.AsyncStatus.Started; i++) Thread.Sleep(10); return o.GetResults(); }
  static bool Playing(View v) { // needs Windows 10 1809; called through a catch
    string id = v.app == "Microsoft.Media.Player" ? "Microsoft.ZuneMusic" : v.app == "Video.UI" ? "Microsoft.ZuneVideo" : v.app;
    if (sessions == null) sessions = Await(global::Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager.RequestAsync());
    foreach (var s in ((global::Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager)sessions).GetSessions()) {
      if (s.SourceAppUserModelId.IndexOf(id, StringComparison.OrdinalIgnoreCase) < 0) continue;
      var p = Await(s.TryGetMediaPropertiesAsync(), clock.ElapsedMilliseconds - v.front < OPENING ? 100 : 1500); // asked while a player is still loading, it may never answer: better to ask again
      if (p.PlaybackType == global::Windows.Media.MediaPlaybackType.Music || string.IsNullOrEmpty(p.Title)) continue;
      v.seconds = s.GetTimelineProperties().EndTime.TotalSeconds; playing = p.Title; surely = p.PlaybackType == global::Windows.Media.MediaPlaybackType.Video;
      return true;
    }
    return false;
  }
  static string playing; static bool surely; static object sessions; // surely: Windows itself calls it a video

  static object Property(string path, string name) {
    try { if (shell == null) Windows(); return shell.NameSpace(Path.GetDirectoryName(path)).ParseName(Path.GetFileName(path)).ExtendedProperty(name); } catch { return null; }
  }
  static bool SameLength(string path, double seconds) {
    object d = Property(path, "System.Media.Duration");
    return seconds > 0 && d != null && Math.Abs(Convert.ToDouble(d) / 1e7 - seconds) < 1.1;
  }

  static AutomationElement ById(IntPtr h, string id) { return AutomationElement.FromHandle(h).FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.AutomationIdProperty, id)); }

  /// What the viewer calls the open file. Usually the window title, with or without the app's own name behind it.
  static string ShownTitle(View v) {
    v.seconds = 0; surely = false;
    if (v.kind == "video") try { if (Playing(v)) return playing; } catch { }
    if (v.app == "Microsoft.Media.Player" || v.app == "Video.UI") {
      try { var e = ById(v.hwnd, "mediaItemTitle"); if (e != null && e.Current.Name.Length > 0) return e.Current.Name; } catch { }
      return "";
    }
    return TitleOf(v.hwnd);
  }

  static readonly char[] MARKS = { '\u200e', '\u200f', '*', ' ', '"' };
  static List<string> Names(string title) {
    var r = new List<string>();
    for (string t = title; ; ) {
      string c = t.Trim(MARKS); if (c.Length > 0) r.Add(c);
      int i = t.LastIndexOf(" - ", StringComparison.Ordinal); if (i < 0) i = t.LastIndexOf(" \u2013 ", StringComparison.Ordinal);
      if (i <= 0) break;
      t = t.Substring(0, i);
    }
    return r;
  }

  static readonly Dictionary<uint, string[]> commandLines = new Dictionary<uint, string[]>();
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CommandLineToArgvW(string cmd, out int n);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
  static string[] Args(uint pid) {
    string[] r;
    if (commandLines.TryGetValue(pid, out r)) return r;
    r = new string[0];
    try {
      using (var q = new ManagementObjectSearcher("SELECT CommandLine FROM Win32_Process WHERE ProcessId=" + pid))
        foreach (ManagementObject o in q.Get()) {
          int n; IntPtr p = CommandLineToArgvW((string)o["CommandLine"] ?? "x", out n);
          if (p == IntPtr.Zero) continue;
          r = Enumerable.Range(1, Math.Max(0, n - 1)).Select(i => Marshal.PtrToStringUni(Marshal.ReadIntPtr(p, i * IntPtr.Size))).ToArray();
          LocalFree(p);
        }
    } catch { }
    if (commandLines.Count > 50) commandLines.Clear();
    return commandLines[pid] = r;
  }

  static IEnumerable<string> Recent(Func<string, bool> wanted, int max) {
    var r = new List<string>();
    try {
      dynamic ws = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
      var links = new DirectoryInfo(Environment.GetFolderPath(Environment.SpecialFolder.Recent)).GetFiles("*.lnk").Where(f => wanted(f.Name.Substring(0, f.Name.Length - 4))).OrderByDescending(f => f.LastWriteTimeUtc).Take(max);
      foreach (var f in links) try { r.Add((string)ws.CreateShortcut(f.FullName).TargetPath); } catch { }
    } catch { }
    return r;
  }

  // Restart Manager is Windows' documented way to ask which programs have a file open.
  [StructLayout(LayoutKind.Sequential)] struct RM_UNIQUE_PROCESS { public int pid; public System.Runtime.InteropServices.ComTypes.FILETIME start; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct RM_PROCESS_INFO {
    public RM_UNIQUE_PROCESS process; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string app; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string service;
    public int type; public uint status, session; [MarshalAs(UnmanagedType.Bool)] public bool restartable;
  }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint h, int flags, StringBuilder key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint h);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint h, uint files, string[] names, uint apps, IntPtr a, uint services, string[] s);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint h, out uint needed, ref uint count, [In, Out] RM_PROCESS_INFO[] list, ref uint reasons);
  static bool HasOpen(uint pid, string path) {
    uint s; if (RmStartSession(out s, 0, new StringBuilder(64)) != 0) return false;
    try {
      if (RmRegisterResources(s, 1, new[] { path }, 0, IntPtr.Zero, 0, null) != 0) return false;
      uint need, n = 16, why = 0; var list = new RM_PROCESS_INFO[16];
      return RmGetList(s, out need, ref n, list, ref why) == 0 && list.Take((int)n).Any(x => x.process.pid == pid);
    } finally { RmEndSession(s); }
  }

  static IEnumerable<string> InFolder(string dir, List<string> names, string kind) {
    foreach (string n in names) {
      string[] hits = null;
      try {
        if (n.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) continue;
        string exact = Path.Combine(dir, n);
        if (IsKind(exact, kind) && File.Exists(exact)) hits = new[] { exact };
        else hits = Directory.GetFiles(dir, n + ".*").Where(f => IsKind(f, kind) && SameName(f, n)).ToArray();
      } catch { }
      if (hits != null) foreach (string h in hits) yield return h;
    }
  }

  static bool chosen; // the file picked in Explorer has the name the viewer shows
  /// The full path of what the viewer shows, or null when that cannot be told for certain.
  static string Resolve(View v, IntPtr explorer) {
    var names = Names(v.title);
    Func<string, bool> named = p => names.Any(n => SameName(p, n));
    var args = Args(v.pid).Where(a => IsKind(a, v.kind) && File.Exists(a)).Select(Path.GetFullPath).ToList();
    var picked = explorer != IntPtr.Zero && IsWindow(explorer) ? Selection(explorer).Where(p => IsKind(p, v.kind)).ToList() : new List<string>();
    chosen = picked.Any(named);
    var found = new List<string>();
    found.AddRange(picked.Where(named)); found.AddRange(args.Where(named));
    var dirs = new List<string>(); // paging through a folder changes the name but not the folder
    if (v.folder != null) dirs.Add(v.folder);
    dirs.AddRange(args.Concat(picked).Select(Path.GetDirectoryName)); dirs.AddRange(OpenFolders());
    foreach (string d in dirs.Distinct(StringComparer.OrdinalIgnoreCase)) found.AddRange(InFolder(d, names, v.kind));
    found.AddRange(Recent(l => names.Any(n => l.StartsWith(n, StringComparison.OrdinalIgnoreCase)), 6).Where(p => IsKind(p, v.kind) && named(p) && File.Exists(p)));
    found = found.Distinct(StringComparer.OrdinalIgnoreCase).ToList();

    if (v.kind == "video") { // players show a title that need not be the file name, so check what is really open or how long it is
      var open = found.Where(p => HasOpen(v.pid, p) || SameLength(p, v.seconds)).ToList();
      if (open.Count == 0) open = picked.Concat(args).Concat(Recent(l => IsKind(l, "video"), 12).Where(p => IsKind(p, "video") && File.Exists(p))).Distinct(StringComparer.OrdinalIgnoreCase)
        .Where(p => HasOpen(v.pid, p) || (SameLength(p, v.seconds) && (Property(p, "System.Title") as string) == v.title)).ToList();
      return open.Count == 1 ? open[0] : null;
    }
    if (found.Count > 1) { // same name in several folders: compare with the size the viewer prints
      try { var e = ById(v.hwnd, "FileSizeText"); if (e != null) { string s = e.Current.Name; var m = found.Where(p => SizeMatches(new FileInfo(p).Length, s)).ToList(); if (m.Count > 0) found = m; } } catch { }
      var open = found.Where(p => HasOpen(v.pid, p)).ToList(); if (open.Count == 1) return open[0];
    }
    return found.Count == 1 ? found[0] : null;
  }
  static bool SizeMatches(long bytes, string shown) {
    var m = System.Text.RegularExpressions.Regex.Match(shown, @"([\d.,]+)\s*([KMG]?)B", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
    double v; if (!m.Success || !double.TryParse(m.Groups[1].Value.Replace(',', '.'), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out v)) return true;
    double unit = Math.Pow(1024, " KMG".IndexOf(m.Groups[2].Value.Length == 0 ? " " : m.Groups[2].Value.ToUpperInvariant()));
    return Math.Abs(bytes / unit - v) <= Math.Max(0.11, v * 0.01);
  }

  static bool Same(RECT a, RECT b) { return a.l == b.l && a.t == b.t && a.r == b.r && a.b == b.b; }
  static bool FullScreen(IntPtr h, RECT r) {
    if (IsZoomed(h) && (GetWindowLong(h, -16) & 0xC00000) == 0xC00000) return false; // maximized with a title bar; some games are maximized without one
    var i = new MONITORINFO { size = Marshal.SizeOf(typeof(MONITORINFO)) };
    return GetMonitorInfo(MonitorFromWindow(h, 2), ref i) && r.l <= i.monitor.l && r.t <= i.monitor.t && r.r >= i.monitor.r && r.b >= i.monitor.b;
  }

  // ---- main loop

  static volatile bool closed, cfgHold, cfgAlt, cfgBadge, endHold;
  static volatile int cfgDelay = 300;

  static readonly Stopwatch clock = Stopwatch.StartNew(); static readonly AutoResetEvent ask = new AutoResetEvent(false);
  static volatile bool news; // the worker found something out: the loop passes it on at once
  const int LOOK = 120, OPENING = 4000; // a player that just came to the front is about to show something, so it is watched closely that long
  static long lookAgain, moved; // when the pointer last moved
  static readonly Dictionary<IntPtr, View> views = new Dictionary<IntPtr, View>();
  static View view; static View sent; static IntPtr lastExplorer, notViewer; static volatile bool resolving;
  static void WatchViewer(long now, uint app) {
    IntPtr fg = GetForegroundWindow();
    uint pid; GetWindowThreadProcessId(fg, out pid);
    if (pid == app) return; // NOVI itself: the viewer is still what the person is working with
    if (IsExplorer(ClassOf(fg))) lastExplorer = fg;
    if (view == null || view.hwnd != fg) {
      view = null;
      if (fg == IntPtr.Zero || (fg == notViewer && now < lookAgain)) { Tell(null); return; }
      View old; view = Identify(fg);
      if (view == null) { notViewer = fg; lookAgain = ClassOf(fg) == "ApplicationFrameWindow" ? FindWindowEx(fg, IntPtr.Zero, "Windows.UI.Core.CoreWindow", null) == IntPtr.Zero ? now : now + 600 : long.MaxValue; Tell(null); return; } // a Store app that is still starting has no content window yet
      if (views.TryGetValue(fg, out old) && old.pid == view.pid) { view = old; view.asked = view.since = 0; view.misses = 0; view.settled = false; } // back to a window seen before
      else { if (views.Count > 40) views.Clear(); views[fg] = view; }
      view.front = now; if (sent == null) Send(new { viewer = true }); // the logo gets ready meanwhile
    }
    var v = view;
    RECT r; DwmGetWindowAttribute(fg, 9, out r, 16);
    if (IsIconic(fg)) { v.settled = false; Tell(null); return; }
    if (!resolving && now >= v.asked) { // while the window is still moving into place, too
      bool opening = now - v.front < OPENING; v.asked = now + 800; resolving = true; IntPtr from = lastExplorer;
      work.Add(() => {
        bool wait = false;
        try {
          string t = ShownTitle(v); bool fresh = t != v.title;
          // The logo needs only the name. Finding the folder can take much longer, or fail; the app then asks for the file.
          string shown = Names(t).FirstOrDefault(n => IsKind(n, v.kind)) ?? (surely ? t : fresh ? null : v.name);
          if (fresh) { v.title = t; v.misses = 0; v.front = now; }
          else if (v.path != null ? File.Exists(v.path) : v.misses > 6 && (v.name != null || shown == null)) return;
          if (shown != null && (fresh || v.name == null)) { v.looking = true; v.path = null; v.name = shown; news = true; ask.Set(); }
          string p = t.Length == 0 ? null : Resolve(v, from);
          if (p == null && shown == null && t.Length > 0 && chosen) shown = t; // opened from Explorer; its length, the proof, follows shortly
          wait = p == null && opening && chosen;
          v.path = p; v.name = p != null ? Path.GetFileName(p) : shown;
          if (p != null) v.folder = Path.GetDirectoryName(p);
          else if (!opening) { v.misses++; v.asked += v.misses * 300; } // a player that has just started may not know its length yet
        } finally {
          v.looking = wait; news = true; ask.Set();
          if (opening) v.asked = clock.ElapsedMilliseconds + Math.Max(LOOK, Math.Min(300, clock.ElapsedMilliseconds - now)); // slow answers leave room for other work
          resolving = false;
        }
      });
    }
    if (!Same(r, v.rect)) { v.rect = r; v.settled = false; Tell(null); return; } // step aside while the window moves
    v.settled = true;
    if (v.name == null) { v.since = 0; Tell(null); return; }
    if (v.since == 0) v.since = now;
    // In full screen the logo behaves like the player's own controls: there while the mouse moves, gone a moment later.
    // Store apps in full screen are drawn above every ordinary window, so there the logo cannot be seen at all.
    v.covered = FullScreen(fg, r) && (ClassOf(fg) == "ApplicationFrameWindow" || now - Math.Max(moved, v.since) > 4500);
    Tell(v);
  }
  static void Tell(View v) {
    if (v == null) { if (sent != null) { sent = null; Send(new { view = (object)null }); } return; }
    if (sent != null && sent.hwnd == v.hwnd && sent.path == v.path && sent.name == v.name && sent.looking == v.looking && sent.covered == v.covered && Same(sent.rect, v.rect)) return;
    sent = new View { hwnd = v.hwnd, path = v.path, name = v.name, looking = v.looking, rect = v.rect, covered = v.covered };
    Send(new { view = new { id = v.hwnd.ToInt64(), v.kind, v.app, v.name, v.path, v.looking, v.covered, v.rect.l, v.rect.t, v.rect.r, v.rect.b } });
  }

  // ---- rest: a game or anything else in full screen has the PC to itself

  static IntPtr front, over; static bool overExplorer, resting; static long nextRest;
  static void WatchRest(long now, uint app) {
    IntPtr fg = GetForegroundWindow();
    if (fg == front && now < nextRest) return;
    if (fg != front) notViewer = IntPtr.Zero; // a handle can be used again by another window
    front = fg; nextRest = now + 1000;
    uint pid; GetWindowThreadProcessId(fg, out pid); RECT r;
    bool rest = fg != IntPtr.Zero && pid != app && view == null && !IsExplorer(ClassOf(fg)) && DwmGetWindowAttribute(fg, 9, out r, 16) == 0 && FullScreen(fg, r);
    if (rest == resting) return;
    resting = rest;
    var t = new POWER_THROTTLING { version = 1, control = 1, state = rest ? 1u : 0u }; // Windows then keeps this program on its most economical cores
    try { SetProcessInformation(GetCurrentProcess(), 4, ref t, 12); } catch { }
    Send(new { game = rest });
  }
  /// Files can only be pressed in Explorer and on the desktop, so only there does the button need a close watch.
  static bool OverExplorer(POINT p) {
    IntPtr h = GetAncestor(WindowFromPoint(p), 2);
    if (h != over) { over = h; overExplorer = IsExplorer(ClassOf(h)); }
    return overExplorer;
  }
  static bool Away() { var i = new LASTINPUTINFO { size = 8 }; return GetLastInputInfo(ref i) && unchecked((uint)Environment.TickCount - i.time) > 30000; }

  static bool Down(int key) { return (GetAsyncKeyState(key) & 0x8000) != 0; }

  // The Store version cannot use the registry to start with Windows. Its manifest lists this program as a startup task instead:
  // run by Windows without arguments it opens NOVI hidden, and "startup get|on|off" reads or changes that task.
  static void OpenHidden() {
    var dir = new DirectoryInfo(AppDomain.CurrentDomain.BaseDirectory);
    for (; dir != null; dir = dir.Parent) {
      string exe = Path.Combine(dir.FullName, "NOVI.exe");
      if (File.Exists(exe)) { Process.Start(new ProcessStartInfo(exe, "--hidden") { UseShellExecute = false }); return; }
    }
  }
  static string Startup(string what) {
    var task = Await(global::Windows.ApplicationModel.StartupTask.GetAsync("NoviStartup"));
    if (what == "on") return Await(task.RequestEnableAsync()).ToString();
    if (what == "off") task.Disable();
    return task.State.ToString();
  }

  static void Main(string[] argv) {
    if (argv.Length == 0) { OpenHidden(); return; }
    if (argv[0] == "startup") {
      string state; try { state = Startup(argv.Length > 1 ? argv[1] : "get"); } catch (Exception e) { state = "Error " + e.Message; }
      var o = new StreamWriter(Console.OpenStandardOutput()); o.Write(state); o.Flush(); return;
    }
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
    uint app = 0; uint.TryParse(argv[0], out app);
    Start(Writer, false); Start(Worker, true); Start(HookLoop, true);
    Start(delegate() {
      var input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8);
      string line;
      while ((line = input.ReadLine()) != null) {
        if (line == "sel") work.Add(() => Send(new { sel = Selection(GetForegroundWindow()) }));
        else if (line == "end") endHold = true;
        else if (line == "clear") { // the shortcut was pressed over a full-screen Store app, which would hide the wheel
          IntPtr h = GetForegroundWindow(); RECT r;
          if (ClassOf(h) == "ApplicationFrameWindow" && DwmGetWindowAttribute(h, 9, out r, 16) == 0 && FullScreen(h, r)) ShowWindow(h, 6);
        }
        else if (line.StartsWith("cfg ")) try {
          var c = json.Deserialize<Dictionary<string, object>>(line.Substring(4));
          cfgHold = (bool)c["hold"]; cfgAlt = (bool)c["alt"]; cfgDelay = Convert.ToInt32(c["delay"]); cfgBadge = (bool)c["badge"];
        } catch { }
        ask.Set();
      }
      closed = true; ask.Set(); // the app is gone
    }, false);

    int button = GetSystemMetrics(23) != 0 ? 2 : 1, other = button == 1 ? 2 : 1; // swapped mouse buttons
    bool ours = false, wasDown = false, dragging = false, holding = false, candidate = false, asked = false;
    long t0 = 0, nextView = 0; POINT p0 = new POINT(), seen = new POINT(); IntPtr root = IntPtr.Zero;
    List<string> files = null; int press = 0;
    // The first question to Explorer is slow because everything is still loading. Ask it before anyone waits for the answer.
    work.Add(() => { Selection(IntPtr.Zero); OpenFolders(); NamesAt(new POINT()); });

    while (!closed) {
      bool down = Down(button); long now = clock.ElapsedMilliseconds;
      POINT p; GetCursorPos(out p);
      if (Math.Abs(p.x - seen.x) > 3 || Math.Abs(p.y - seen.y) > 3) { seen = p; moved = now; }
      if (down && !wasDown) {
        t0 = now; p0 = p; asked = false; press++; files = null; endHold = false;
        root = GetAncestor(WindowFromPoint(p), 2); ours = IsExplorer(ClassOf(root));
        candidate = ours && cfgHold && Down(0x12) == cfgAlt && !Down(0x11) && !Down(0x10);
      }
      if (down && candidate && !holding) {
        // A hand is never quite still, and Explorer already calls 4 pixels a drag. Only a quick pull well away from the file is meant as one.
        int slack = 64 * GetDpiForSystem() / 96;
        if (Math.Abs(p.x - p0.x) > slack || Math.Abs(p.y - p0.y) > slack || Down(other)) candidate = false;
        else if (!asked && now - t0 >= 80) {
          asked = true; int mine = press; IntPtr r = root; POINT q = p0;
          work.Add(() => { var f = Pressed(r, q); if (mine == press) files = f; });
        } else if (files != null && now - t0 >= cfgDelay) {
          candidate = false;
          if (files.Count > 0) { holding = true; Wheel(true); bool still = Math.Abs(p.x - p0.x) < 10 && Math.Abs(p.y - p0.y) < 10; POINT c = still ? p0 : p; Send(new { hold = files, c.x, c.y }); }
        }
      }
      if (holding) {
        if (endHold) { holding = false; Wheel(false); }
        else if (!down) { holding = false; Wheel(false); Send(new { release = true, p.x, p.y, dragged = DragImageVisible() || dragging }); }
        else if (Down(0x1B) || Down(other)) { holding = false; Wheel(false); Send(new { cancel = true }); }
      }
      endHold = false;
      if (!dragging && down && ours && !candidate && DragImageVisible()) {
        dragging = true; bool quiet = holding; IntPtr r = root;
        work.Add(() => Send(new { drag = true, files = Selection(GetForegroundWindow()), held = quiet }));
      } else if (dragging && !down) { dragging = false; work.Add(() => Send(new { drag = false })); }
      wasDown = down;
      WatchRest(now, app);
      if (!cfgBadge) { if (view != null) { view = null; Tell(null); } }
      else if (now >= nextView || news) { news = false; nextView = now + LOOK; WatchViewer(now, app); }
      // Look often only when it matters: every other look would be a waste of power, above all during a game.
      ask.WaitOne(down && (ours || holding || dragging) ? 12 : resting ? 150 : down ? 60 : !cfgHold ? 120 : !OverExplorer(p) ? 90 : now - moved > 30000 && Away() ? 150 : 30);
    }
    if (hook != IntPtr.Zero) UnhookWindowsHookEx(hook);
  }
}
