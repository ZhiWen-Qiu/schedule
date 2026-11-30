// Schedule 啟動器：打開 Schedule 的同時在旁邊待命，點到別的地方就把 Schedule 縮小；Schedule 關掉後自己結束。
// 用法（捷徑的目標）：ScheduleLauncher.exe "<chrome_proxy.exe 的路徑>" --profile-directory=Default --app-id=<id>
// 待命時完全休眠（0% CPU），只有 Windows 換了最前面的視窗、或 Chrome 關了視窗時才會被叫醒一下。只看視窗標題，不碰任何資料。
// 編譯：build.ps1
using System;
using System.Text;
using System.Threading;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Net;
using System.Net.Sockets;

static class ScheduleLauncher {
  delegate void WinEventProc(IntPtr hook, uint ev, IntPtr hwnd, int obj, int child, uint thread, uint time);
  delegate bool EnumProc(IntPtr h, IntPtr p);
  [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint msg; public IntPtr w, l; public uint time; public int x, y; }
  [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr mod, WinEventProc cb, uint pid, uint tid, uint flags);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint a, uint b);
  [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG m);
  [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG m);
  [DllImport("user32.dll")] static extern void PostQuitMessage(int code);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);

  const uint EVENT_SYSTEM_FOREGROUND = 3, EVENT_OBJECT_DESTROY = 0x8001;
  static readonly string[] Browsers = { "chrome", "msedge" };
  static readonly Regex BrowserTab = new Regex("(Google Chrome|Microsoft.? Edge)$");
  static readonly Regex GoogleLogin = new Regex("Google (帳戶|帳號|Accounts)|accounts\\.google|登入|Sign in");
  static WinEventProc fgProc, destroyProc;   // 留著，避免被回收
  static IntPtr last = IntPtr.Zero;          // 剛剛在最前面的 Schedule 視窗

  static string Title(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
  static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
  static string Proc(IntPtr h) { try { return Process.GetProcessById((int)Pid(h)).ProcessName.ToLower(); } catch { return ""; } }
  // Schedule 的 App 視窗：標題是 Schedule（或含 My Schedule），不是一般瀏覽器分頁（一般分頁結尾是「- Google Chrome」）
  static bool IsSchedule(IntPtr h, string t) {
    return (t == "Schedule" || t.Contains("My Schedule")) && !BrowserTab.IsMatch(t) && Array.IndexOf(Browsers, Proc(h)) >= 0;
  }
  // 這個視窗是不是掛在 Schedule 底下的小視窗：擁有者是 Schedule，或是同一個 Chrome、沒有標題的彈出框
  static bool BelongsToSchedule(IntPtr h) {
    if (last == IntPtr.Zero) return false;
    if (GetAncestor(h, 3) == last || GetWindow(h, 4) == last) return true;      // 3 = GA_ROOTOWNER, 4 = GW_OWNER
    return Pid(h) == Pid(last) && Title(h).Length == 0;
  }
  static IntPtr FindSchedule() {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate (IntPtr h, IntPtr p) {
      if (IsWindowVisible(h) && IsSchedule(h, Title(h))) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  // 右下角的 ScheduleTray 在跑的話，自動縮小交給它（它會分辨「點系統匣圖示」），這邊不要重複縮
  static bool TrayRunning() { Mutex m; if (!Mutex.TryOpenExisting("Local\\ScheduleTray", out m)) return false; m.Dispose(); return true; }

  static void OnForeground(IntPtr hook, uint ev, IntPtr hwnd, int obj, int child, uint thread, uint time) {
    if (hwnd == IntPtr.Zero || TrayRunning()) return;
    string t = Title(hwnd);
    if (IsSchedule(hwnd, t)) { last = hwnd; return; }
    if (last == IntPtr.Zero || GoogleLogin.IsMatch(t)) return;          // Google 登入的小視窗閃一下時不要縮小
    if (BelongsToSchedule(hwnd)) return;                               // Schedule 自己跳出來的小視窗（Chrome 的「允許」詢問、⋮ 選單）不算點別的地方
    if (pinned || (IsWindow(last) && Title(last).Contains("📌"))) { last = IntPtr.Zero; return; }   // App 裡按了釘子 → 不縮小
    if (IsWindow(last) && !IsIconic(last)) ShowWindowAsync(last, 6);    // 6 = 縮小
    last = IntPtr.Zero;
  }
  static void OnDestroy(IntPtr hook, uint ev, IntPtr hwnd, int obj, int child, uint thread, uint time) {
    if (obj != 0) return;                                               // 只看「整個視窗」被關掉
    if (FindSchedule() == IntPtr.Zero) PostQuitMessage(0);              // Schedule 都關了 → 結束
  }

  // 釘住的狀態：App 按釘子時會送 http://127.0.0.1:47391/pin?on=1 或 0 過來
  // 只聽本機（127.0.0.1），外面的電腦連不到；收到的只有「有沒有釘住」這一個開關
  // （標題列模式下視窗標題固定是 Schedule，沒辦法用標題傳暗號，所以改用這個）
  const int PinPort = 47391;
  static volatile bool pinned = false;
  static void ServePin() {
    TcpListener l;
    try { l = new TcpListener(IPAddress.Loopback, PinPort); l.Start(); } catch { return; }   // 被別的程式佔用就算了
    while (true) {
      try {
        using (var c = l.AcceptTcpClient()) {
          c.ReceiveTimeout = 2000; c.SendTimeout = 2000;
          var s = c.GetStream(); var buf = new byte[2048];
          int n = s.Read(buf, 0, buf.Length);
          string first = Encoding.ASCII.GetString(buf, 0, Math.Max(0, n)).Split('\n')[0];
          if (first.StartsWith("GET /pin?on=1")) pinned = true;
          else if (first.StartsWith("GET /pin?on=0")) pinned = false;
          string body = pinned ? "1" : "0";
          string resp = "HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Private-Network: true\r\n"
            + "Access-Control-Allow-Methods: GET, OPTIONS\r\nAccess-Control-Allow-Headers: *\r\nCache-Control: no-store\r\n"
            + "Content-Type: text/plain\r\nContent-Length: " + body.Length + "\r\nConnection: close\r\n\r\n" + body;
          var o = Encoding.ASCII.GetBytes(resp); s.Write(o, 0, o.Length);
        }
      } catch { }
    }
  }

  static string Quote(string a) { return a.IndexOfAny(new[] { ' ', '\t', '"' }) >= 0 ? "\"" + a.Replace("\"", "\\\"") + "\"" : a; }

  [STAThread]
  static int Main(string[] args) {
    if (args.Length == 0) return 1;
    var rest = new StringBuilder();
    for (int i = 1; i < args.Length; i++) rest.Append(i > 1 ? " " : "").Append(Quote(args[i]));
    IntPtr open = FindSchedule();
    if (open != IntPtr.Zero) { ShowWindowAsync(open, 9); SetForegroundWindow(open); }   // 已經開著：叫到最前面就好，不要再開一個（9 = 還原）
    else {
      try { Process.Start(new ProcessStartInfo(args[0], rest.ToString()) { UseShellExecute = false }); }
      catch { return 2; }
    }

    bool created;
    var mutex = new Mutex(true, "Local\\ScheduleLauncher", out created);
    if (!created) return 0;                                            // 已經有一個在待命了
    new Thread(ServePin) { IsBackground = true }.Start();             // 一開始就聽，App 載入時會把釘住狀態送過來

    IntPtr w = IntPtr.Zero;                                            // 等 Schedule 視窗出現（最多 30 秒）
    for (int i = 0; i < 100 && w == IntPtr.Zero; i++) { Thread.Sleep(300); w = FindSchedule(); }
    if (w == IntPtr.Zero) return 0;
    if (GetForegroundWindow() == w) last = w;

    fgProc = OnForeground; destroyProc = OnDestroy;
    SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, IntPtr.Zero, fgProc, 0, 0, 0);
    SetWinEventHook(EVENT_OBJECT_DESTROY, EVENT_OBJECT_DESTROY, IntPtr.Zero, destroyProc, Pid(w), 0, 0);   // 只聽 Chrome 的視窗
    MSG m;
    while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) { TranslateMessage(ref m); DispatchMessage(ref m); }
    GC.KeepAlive(mutex);
    return 0;
  }
}
