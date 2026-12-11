param(
  [int]$PreferredPort = 47841,
  [string]$StateDir = (Join-Path $env:USERPROFILE '.gemini\antigravity\computer-use')
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

New-Item -ItemType Directory -Force -Path $StateDir | Out-Null
$StateFile = Join-Path $StateDir 'worker.json'
$ShotDir = Join-Path $StateDir 'screenshots'
New-Item -ItemType Directory -Force -Path $ShotDir | Out-Null

$csCode = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public static class AgComputerUseNative
{
    public static volatile bool EmergencyStopped = false;
    public static long IgnoreEscUntilTicks = 0;
    private static Thread _escThread;
    private static volatile bool _monitorRunning = false;

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);

    [DllImport("user32.dll")]
    private static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    private static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [return: MarshalAs(UnmanagedType.Bool)]
    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern short VkKeyScanW(char ch);

    private const int VK_ESCAPE = 0x1B;
    private const uint INPUT_MOUSE = 0;
    private const uint INPUT_KEYBOARD = 1;
    private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    private const uint MOUSEEVENTF_LEFTUP = 0x0004;
    private const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    private const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    private const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    private const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    private const uint MOUSEEVENTF_WHEEL = 0x0800;
    private const uint MOUSEEVENTF_HWHEEL = 0x1000;
    private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    private const uint KEYEVENTF_KEYUP = 0x0002;
    private const uint KEYEVENTF_UNICODE = 0x0004;

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct INPUT
    {
        public uint type;
        public InputUnion U;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct InputUnion
    {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MOUSEINPUT
    {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KEYBDINPUT
    {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    public class WindowInfo
    {
        public long hwnd;
        public string title;
        public string processName;
        public int x;
        public int y;
        public int width;
        public int height;
    }

    public static void Init()
    {
        try { SetProcessDPIAware(); } catch { }
        if (_monitorRunning) return;
        _monitorRunning = true;
        _escThread = new Thread(() =>
        {
            bool wasDown = false;
            while (_monitorRunning)
            {
                try
                {
                    bool isDown = (GetAsyncKeyState(VK_ESCAPE) & 0x8000) != 0;
                    if (isDown && !wasDown)
                    {
                        if (DateTime.UtcNow.Ticks > Interlocked.Read(ref IgnoreEscUntilTicks))
                        {
                            EmergencyStopped = true;
                        }
                    }
                    wasDown = isDown;
                }
                catch { }
                Thread.Sleep(25);
            }
        });
        _escThread.IsBackground = true;
        _escThread.Start();
    }

    public static void StopMonitor() { _monitorRunning = false; }

    public static int[] GetScreenAndMouse()
    {
        Rectangle b = Screen.PrimaryScreen.Bounds;
        POINT pt;
        GetCursorPos(out pt);
        return new int[] { b.Width, b.Height, pt.X, pt.Y };
    }

    public static int[] CaptureScreen(string outPath, int x, int y, int width, int height)
    {
        Rectangle bounds = Screen.PrimaryScreen.Bounds;
        int cx = width > 0 ? x : bounds.X;
        int cy = height > 0 ? y : bounds.Y;
        int cw = width > 0 ? width : bounds.Width;
        int ch = height > 0 ? height : bounds.Height;
        if (cw < 1) cw = 1;
        if (ch < 1) ch = 1;
        string dir = Path.GetDirectoryName(outPath);
        if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
        using (Bitmap bmp = new Bitmap(cw, ch, PixelFormat.Format32bppArgb))
        using (Graphics g = Graphics.FromImage(bmp))
        {
            g.CopyFromScreen(cx, cy, 0, 0, new Size(cw, ch), CopyPixelOperation.SourceCopy);
            bmp.Save(outPath, ImageFormat.Png);
        }
        return new int[] { cw, ch };
    }

    public static void MouseMove(int x, int y)
    {
        SetCursorPos(x, y);
    }

    private static void SendMouseFlag(uint flag, uint data = 0)
    {
        INPUT[] inp = new INPUT[1];
        inp[0].type = INPUT_MOUSE;
        inp[0].U.mi.dwFlags = flag;
        inp[0].U.mi.mouseData = data;
        SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void MouseClick(int x, int y, bool hasPos, string button, int clicks)
    {
        if (hasPos) { SetCursorPos(x, y); Thread.Sleep(15); }
        uint downFlag = MOUSEEVENTF_LEFTDOWN;
        uint upFlag = MOUSEEVENTF_LEFTUP;
        string b = (button ?? "left").ToLowerInvariant();
        if (b == "right") { downFlag = MOUSEEVENTF_RIGHTDOWN; upFlag = MOUSEEVENTF_RIGHTUP; }
        else if (b == "middle") { downFlag = MOUSEEVENTF_MIDDLEDOWN; upFlag = MOUSEEVENTF_MIDDLEUP; }
        int cnt = clicks <= 1 ? 1 : Math.Min(3, clicks);
        for (int i = 0; i < cnt; i++)
        {
            if (EmergencyStopped) return;
            SendMouseFlag(downFlag);
            Thread.Sleep(20);
            SendMouseFlag(upFlag);
            if (i + 1 < cnt) Thread.Sleep(60);
        }
    }

    public static bool MouseDrag(int fromX, int fromY, int toX, int toY, int durationMs)
    {
        if (EmergencyStopped) return false;
        SetCursorPos(fromX, fromY);
        Thread.Sleep(25);
        SendMouseFlag(MOUSEEVENTF_LEFTDOWN);
        try
        {
            int dur = Math.Max(40, Math.Min(4000, durationMs <= 0 ? 220 : durationMs));
            int steps = Math.Max(4, dur / 15);
            for (int i = 1; i <= steps; i++)
            {
                if (EmergencyStopped) return false;
                double t = (double)i / steps;
                int nx = (int)Math.Round(fromX + (toX - fromX) * t);
                int ny = (int)Math.Round(fromY + (toY - fromY) * t);
                SetCursorPos(nx, ny);
                Thread.Sleep(dur / steps);
            }
            return !EmergencyStopped;
        }
        finally
        {
            SendMouseFlag(MOUSEEVENTF_LEFTUP);
        }
    }

    public static void MouseScroll(int x, int y, bool hasPos, int deltaX, int deltaY)
    {
        if (hasPos) { SetCursorPos(x, y); Thread.Sleep(15); }
        if (deltaY != 0) SendMouseFlag(MOUSEEVENTF_WHEEL, unchecked((uint)deltaY));
        if (deltaX != 0) SendMouseFlag(MOUSEEVENTF_HWHEEL, unchecked((uint)deltaX));
    }

    private static void SendVk(ushort vk, bool keyUp)
    {
        INPUT[] inp = new INPUT[1];
        inp[0].type = INPUT_KEYBOARD;
        inp[0].U.ki.wVk = vk;
        uint flags = keyUp ? KEYEVENTF_KEYUP : 0;
        if (vk == 0x21 || vk == 0x22 || vk == 0x23 || vk == 0x24 || vk == 0x25 || vk == 0x26 || vk == 0x27 || vk == 0x28 || vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C)
        {
            flags |= KEYEVENTF_EXTENDEDKEY;
        }
        inp[0].U.ki.dwFlags = flags;
        SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void TypeText(string text)
    {
        if (string.IsNullOrEmpty(text)) return;
        foreach (char ch in text)
        {
            if (EmergencyStopped) return;
            if (ch == '\r') continue;
            if (ch == '\n')
            {
                SendVk(0x0D, false);
                SendVk(0x0D, true);
                Thread.Sleep(5);
                continue;
            }
            if (ch == '\t')
            {
                SendVk(0x09, false);
                SendVk(0x09, true);
                Thread.Sleep(5);
                continue;
            }
            INPUT[] inp = new INPUT[2];
            inp[0].type = INPUT_KEYBOARD;
            inp[0].U.ki.wScan = ch;
            inp[0].U.ki.dwFlags = KEYEVENTF_UNICODE;
            inp[1].type = INPUT_KEYBOARD;
            inp[1].U.ki.wScan = ch;
            inp[1].U.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
            SendInput(2, inp, Marshal.SizeOf(typeof(INPUT)));
            Thread.Sleep(2);
        }
    }

    private static ushort ResolveKey(string token)
    {
        string k = (token ?? "").Trim().ToLowerInvariant();
        switch (k)
        {
            case "ctrl": case "control": return 0x11;
            case "alt": case "menu": return 0x12;
            case "shift": return 0x10;
            case "win": case "meta": case "cmd": case "lwin": return 0x5B;
            case "enter": case "return": return 0x0D;
            case "tab": return 0x09;
            case "esc": case "escape": return 0x1B;
            case "space": return 0x20;
            case "backspace": case "bs": return 0x08;
            case "delete": case "del": return 0x2E;
            case "insert": case "ins": return 0x2D;
            case "home": return 0x24;
            case "end": return 0x23;
            case "pageup": case "pgup": return 0x21;
            case "pagedown": case "pgdn": return 0x22;
            case "up": case "arrowup": return 0x26;
            case "down": case "arrowdown": return 0x28;
            case "left": case "arrowleft": return 0x25;
            case "right": case "arrowright": return 0x27;
            case "printscreen": case "prtsc": return 0x2C;
            case "f1": return 0x70; case "f2": return 0x71; case "f3": return 0x72; case "f4": return 0x73;
            case "f5": return 0x74; case "f6": return 0x75; case "f7": return 0x76; case "f8": return 0x77;
            case "f9": return 0x78; case "f10": return 0x79; case "f11": return 0x7A; case "f12": return 0x7B;
        }
        if (k.Length == 1)
        {
            char c = char.ToUpperInvariant(k[0]);
            if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return (ushort)c;
            short scan = VkKeyScanW(k[0]);
            if (scan != -1) return (ushort)(scan & 0xFF);
        }
        return 0;
    }

    public static bool PressKeys(string combo)
    {
        if (string.IsNullOrWhiteSpace(combo) || EmergencyStopped) return false;
        string[] parts = combo.Split(new char[] { '+' }, StringSplitOptions.RemoveEmptyEntries);
        List<ushort> vks = new List<ushort>();
        foreach (string p in parts)
        {
            ushort vk = ResolveKey(p);
            if (vk == 0) return false;
            vks.Add(vk);
        }
        if (vks.Count == 0) return false;
        if (vks.Contains(VK_ESCAPE))
        {
            Interlocked.Exchange(ref IgnoreEscUntilTicks, DateTime.UtcNow.AddMilliseconds(250).Ticks);
        }
        for (int i = 0; i < vks.Count; i++) { SendVk(vks[i], false); Thread.Sleep(10); }
        for (int i = vks.Count - 1; i >= 0; i--) { SendVk(vks[i], true); Thread.Sleep(10); }
        return true;
    }

    public static WindowInfo[] ListWindows()
    {
        List<WindowInfo> list = new List<WindowInfo>();
        HashSet<long> seen = new HashSet<long>();
        EnumWindowsProc cb = (hWnd, lParam) =>
        {
            if (!IsWindowVisible(hWnd)) return true;
            int len = GetWindowTextLength(hWnd);
            if (len <= 0) return true;
            StringBuilder sb = new StringBuilder(len + 1);
            GetWindowText(hWnd, sb, sb.Capacity);
            string title = sb.ToString().Trim();
            if (string.IsNullOrEmpty(title)) return true;
            RECT r;
            if (!GetWindowRect(hWnd, out r)) return true;
            int w = r.Right - r.Left;
            int h = r.Bottom - r.Top;
            if (w <= 0 || h <= 0) return true;
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            string procName = "";
            try { procName = Process.GetProcessById((int)pid).ProcessName; } catch { }
            long id = hWnd.ToInt64();
            if (seen.Add(id))
            {
                list.Add(new WindowInfo
                {
                    hwnd = id,
                    title = title,
                    processName = procName,
                    x = r.Left,
                    y = r.Top,
                    width = w,
                    height = h
                });
            }
            return true;
        };
        EnumWindows(cb, IntPtr.Zero);
        GC.KeepAlive(cb);
        if (list.Count == 0)
        {
            foreach (Process p in Process.GetProcesses())
            {
                try
                {
                    if (p.MainWindowHandle == IntPtr.Zero || string.IsNullOrWhiteSpace(p.MainWindowTitle)) continue;
                    RECT r;
                    GetWindowRect(p.MainWindowHandle, out r);
                    long id = p.MainWindowHandle.ToInt64();
                    if (seen.Add(id))
                    {
                        list.Add(new WindowInfo
                        {
                            hwnd = id,
                            title = p.MainWindowTitle.Trim(),
                            processName = p.ProcessName,
                            x = r.Left,
                            y = r.Top,
                            width = Math.Max(0, r.Right - r.Left),
                            height = Math.Max(0, r.Bottom - r.Top)
                        });
                    }
                }
                catch { }
            }
        }
        return list.ToArray();
    }

    public static bool FocusWindow(long hwndVal, string titleContains, out long matchedHwnd, out string matchedTitle)
    {
        matchedHwnd = 0;
        matchedTitle = "";
        IntPtr target = IntPtr.Zero;
        if (hwndVal > 0)
        {
            target = new IntPtr(hwndVal);
            int len = GetWindowTextLength(target);
            if (len > 0)
            {
                StringBuilder sb = new StringBuilder(len + 1);
                GetWindowText(target, sb, sb.Capacity);
                matchedTitle = sb.ToString().Trim();
            }
        }
        else if (!string.IsNullOrWhiteSpace(titleContains))
        {
            string needle = titleContains.Trim().ToLowerInvariant();
            foreach (WindowInfo w in ListWindows())
            {
                if ((w.title ?? "").ToLowerInvariant().Contains(needle) ||
                    (w.processName ?? "").ToLowerInvariant().Contains(needle))
                {
                    target = new IntPtr(w.hwnd);
                    matchedTitle = w.title;
                    break;
                }
            }
        }
        if (target == IntPtr.Zero) return false;
        matchedHwnd = target.ToInt64();
        if (IsIconic(target)) ShowWindow(target, 9); // SW_RESTORE
        else ShowWindow(target, 5); // SW_SHOW
        return SetForegroundWindow(target);
    }
}
'@

Add-Type -TypeDefinition $csCode -ReferencedAssemblies System.Drawing, System.Windows.Forms
[AgComputerUseNative]::Init()

# 랜덤 인증 토큰 생성
$rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
$tokBytes = New-Object byte[] 24
$rng.GetBytes($tokBytes)
$Token = ([System.BitConverter]::ToString($tokBytes) -replace '-', '').ToLowerInvariant()

# 127.0.0.1 TcpListener 바인딩 (관리자 권한/URL ACL 불필요)
$Listener = $null
$BoundPort = 0
for ($p = $PreferredPort; $p -lt ($PreferredPort + 30); $p++) {
  try {
    $l = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $p)
    $l.Start()
    $Listener = $l
    $BoundPort = $p
    break
  } catch {
    continue
  }
}
if (-not $Listener) {
  Write-Error 'Failed to bind local loopback port.'
  exit 1
}

$IsElevated = $false
try {
  $wp = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  $IsElevated = [bool]$wp.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
} catch {}

$StartedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$stateObj = @{
  port      = $BoundPort
  token     = $Token
  pid       = $PID
  elevated  = $IsElevated
  startedAt = $StartedAt
}
$tmpState = "$StateFile.$PID.tmp"
[System.IO.File]::WriteAllText($tmpState, ($stateObj | ConvertTo-Json -Compress), [System.Text.UTF8Encoding]::new($false))
Move-Item -Force $tmpState $StateFile

function Write-HttpJson($stream, [int]$statusCode, $payloadObj) {
  $json = $payloadObj | ConvertTo-Json -Depth 6 -Compress
  $bodyBytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  $statusText = if ($statusCode -eq 200) { 'OK' } elseif ($statusCode -eq 401) { 'Unauthorized' } elseif ($statusCode -eq 404) { 'Not Found' } else { 'Bad Request' }
  $hdr = "HTTP/1.1 $statusCode $statusText`r`nContent-Type: application/json; charset=utf-8`r`nContent-Length: $($bodyBytes.Length)`r`nConnection: close`r`n`r`n"
  $hdrBytes = [System.Text.Encoding]::ASCII.GetBytes($hdr)
  $stream.Write($hdrBytes, 0, $hdrBytes.Length)
  $stream.Write($bodyBytes, 0, $bodyBytes.Length)
  $stream.Flush()
}

function Read-HttpRequest($stream) {
  $ms = New-Object System.IO.MemoryStream
  $buf = New-Object byte[] 4096
  $headerEnd = -1
  $contentLength = 0
  while ($true) {
    $read = $stream.Read($buf, 0, $buf.Length)
    if ($read -le 0) { break }
    $ms.Write($buf, 0, $read)
    $arr = $ms.ToArray()
    if ($headerEnd -lt 0) {
      $text = [System.Text.Encoding]::UTF8.GetString($arr)
      $idx = $text.IndexOf("`r`n`r`n")
      if ($idx -ge 0) {
        $headerEnd = $idx + 4
        $hdrPart = $text.Substring(0, $idx)
        if ($hdrPart -match '(?i)Content-Length:\s*(\d+)') {
          $contentLength = [int]$Matches[1]
        }
      }
    }
    if ($headerEnd -ge 0 -and $arr.Length -ge ($headerEnd + $contentLength)) {
      break
    }
    if ($arr.Length -gt 2097152) { break }
  }
  $all = $ms.ToArray()
  if ($headerEnd -lt 0) { return $null }
  $hdrStr = [System.Text.Encoding]::UTF8.GetString($all, 0, $headerEnd - 4)
  $lines = $hdrStr -split "`r`n"
  $reqLine = ($lines[0] -split ' ')
  $method = $reqLine[0]
  $pathOnly = ($reqLine[1] -split '\?')[0]
  $headers = @{}
  for ($i = 1; $i -lt $lines.Length; $i++) {
    $c = $lines[$i].IndexOf(':')
    if ($c -gt 0) {
      $k = $lines[$i].Substring(0, $c).Trim().ToLowerInvariant()
      $v = $lines[$i].Substring($c + 1).Trim()
      $headers[$k] = $v
    }
  }
  $bodyStr = ''
  if ($contentLength -gt 0 -and $all.Length -ge ($headerEnd + $contentLength)) {
    $bodyStr = [System.Text.Encoding]::UTF8.GetString($all, $headerEnd, $contentLength)
  }
  return @{ method = $method; path = $pathOnly; headers = $headers; body = $bodyStr }
}

$MUTATING_ACTIONS = @('mouse_move', 'click', 'drag', 'scroll', 'type_text', 'press_key', 'focus_window')

function Handle-Action([string]$action, $p) {
  if ($MUTATING_ACTIONS -contains $action -and [AgComputerUseNative]::EmergencyStopped) {
    return @{
      ok      = $false
      error   = 'EMERGENCY_STOPPED'
      message = 'Esc 키로 긴급 중지되었습니다. 재개하려면 computer_resume을 호출하세요.'
    }
  }

  switch ($action) {
    'status' {
      $sm = [AgComputerUseNative]::GetScreenAndMouse()
      return @{
        ok               = $true
        pid              = $PID
        port             = $BoundPort
        elevated         = $IsElevated
        width            = $sm[0]
        height           = $sm[1]
        mouseX           = $sm[2]
        mouseY           = $sm[3]
        emergencyStopped = [bool][AgComputerUseNative]::EmergencyStopped
        uptimeMs         = ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $StartedAt)
      }
    }
    'resume' {
      [AgComputerUseNative]::EmergencyStopped = $false
      return @{ ok = $true; emergencyStopped = $false; message = '긴급 중지가 해제되었습니다.' }
    }
    'emergency_stop' {
      [AgComputerUseNative]::EmergencyStopped = $true
      return @{ ok = $true; emergencyStopped = $true }
    }
    'screenshot' {
      $x = if ($null -ne $p.x) { [int]$p.x } else { 0 }
      $y = if ($null -ne $p.y) { [int]$p.y } else { 0 }
      $w = if ($null -ne $p.width) { [int]$p.width } else { 0 }
      $h = if ($null -ne $p.height) { [int]$p.height } else { 0 }
      $outPath = if ($p.savePath) { [string]$p.savePath } else { Join-Path $ShotDir ("screen_" + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + ".png") }
      $dims = [AgComputerUseNative]::CaptureScreen($outPath, $x, $y, $w, $h)
      $size = (Get-Item -LiteralPath $outPath).Length
      return @{ ok = $true; path = $outPath; width = $dims[0]; height = $dims[1]; bytes = $size }
    }
    'mouse_move' {
      [AgComputerUseNative]::MouseMove([int]$p.x, [int]$p.y)
      return @{ ok = $true; x = [int]$p.x; y = [int]$p.y }
    }
    'click' {
      $hasPos = ($null -ne $p.x -and $null -ne $p.y)
      $x = if ($hasPos) { [int]$p.x } else { 0 }
      $y = if ($hasPos) { [int]$p.y } else { 0 }
      $btn = if ($p.button) { [string]$p.button } else { 'left' }
      $clicks = if ($null -ne $p.clicks) { [int]$p.clicks } else { 1 }
      [AgComputerUseNative]::MouseClick($x, $y, $hasPos, $btn, $clicks)
      return @{ ok = $true; button = $btn; clicks = $clicks }
    }
    'drag' {
      $dur = if ($null -ne $p.durationMs) { [int]$p.durationMs } else { 220 }
      $completed = [AgComputerUseNative]::MouseDrag([int]$p.fromX, [int]$p.fromY, [int]$p.toX, [int]$p.toY, $dur)
      if (-not $completed) {
        return @{ ok = $false; error = 'EMERGENCY_STOPPED'; message = '드래그 도중 Esc 키로 긴급 중지되었습니다.' }
      }
      return @{ ok = $true }
    }
    'scroll' {
      $hasPos = ($null -ne $p.x -and $null -ne $p.y)
      $x = if ($hasPos) { [int]$p.x } else { 0 }
      $y = if ($hasPos) { [int]$p.y } else { 0 }
      $dx = if ($null -ne $p.deltaX) { [int]$p.deltaX } else { 0 }
      $dy = if ($null -ne $p.deltaY) { [int]$p.deltaY } else { 0 }
      [AgComputerUseNative]::MouseScroll($x, $y, $hasPos, $dx, $dy)
      return @{ ok = $true; deltaX = $dx; deltaY = $dy }
    }
    'type_text' {
      [AgComputerUseNative]::TypeText([string]$p.text)
      return @{ ok = $true; length = ([string]$p.text).Length }
    }
    'press_key' {
      $keys = [string]$p.keys
      $ok = [AgComputerUseNative]::PressKeys($keys)
      if (-not $ok) { return @{ ok = $false; error = "지원하지 않는 키 조합입니다: $keys" } }
      return @{ ok = $true; keys = $keys }
    }
    'list_windows' {
      $wins = [AgComputerUseNative]::ListWindows()
      $items = @()
      foreach ($w in $wins) {
        $items += @{
          hwnd        = $w.hwnd
          title       = $w.title
          processName = $w.processName
          rect        = @{ x = $w.x; y = $w.y; width = $w.width; height = $w.height }
        }
      }
      return @{ ok = $true; count = $items.Count; windows = $items }
    }
    'focus_window' {
      $hwndVal = if ($null -ne $p.hwnd) { [long]$p.hwnd } else { 0L }
      $tc = if ($p.titleContains) { [string]$p.titleContains } else { '' }
      [long]$mHwnd = 0L
      [string]$mTitle = ''
      $ok = [AgComputerUseNative]::FocusWindow($hwndVal, $tc, [ref]$mHwnd, [ref]$mTitle)
      if (-not $ok) { return @{ ok = $false; error = '일치하는 창을 찾지 못했거나 활성화에 실패했습니다.' } }
      return @{ ok = $true; hwnd = $mHwnd; title = $mTitle }
    }
    default {
      return @{ ok = $false; error = "Unknown action: $action" }
    }
  }
}

try {
  while ($true) {
    $client = $Listener.AcceptTcpClient()
    try {
      $client.ReceiveTimeout = 10000
      $client.SendTimeout = 10000
      $stream = $client.GetStream()
      $req = Read-HttpRequest $stream
      if (-not $req) { continue }

      if ($req.path -eq '/health' -and $req.method -eq 'GET') {
        $sm = [AgComputerUseNative]::GetScreenAndMouse()
        Write-HttpJson $stream 200 @{
          ok               = $true
          service          = 'antigravity-computer-use-worker'
          pid              = $PID
          port             = $BoundPort
          elevated         = $IsElevated
          width            = $sm[0]
          height           = $sm[1]
          emergencyStopped = [bool][AgComputerUseNative]::EmergencyStopped
        }
        continue
      }

      if ($req.path -eq '/shutdown' -and $req.method -eq 'POST') {
        $hdrTok = $req.headers['x-ag-cu-token']
        if ($hdrTok -ne $Token) {
          Write-HttpJson $stream 401 @{ ok = $false; error = 'Unauthorized' }
          continue
        }
        Write-HttpJson $stream 200 @{ ok = $true; shutdown = $true; pid = $PID }
        break
      }

      if ($req.path -eq '/action' -and $req.method -eq 'POST') {
        $hdrTok = $req.headers['x-ag-cu-token']
        if ($hdrTok -ne $Token) {
          Write-HttpJson $stream 401 @{ ok = $false; error = 'Unauthorized' }
          continue
        }
        $payload = $req.body | ConvertFrom-Json
        $act = [string]$payload.action
        $params = if ($payload.params) { $payload.params } else { @{} }
        if ($act -eq 'shutdown') {
          Write-HttpJson $stream 200 @{ ok = $true; shutdown = $true }
          break
        }
        $res = Handle-Action $act $params
        Write-HttpJson $stream 200 $res
        continue
      }

      Write-HttpJson $stream 404 @{ ok = $false; error = 'Not found' }
    } catch {
      try { Write-HttpJson $stream 400 @{ ok = $false; error = $_.Exception.Message } } catch {}
    } finally {
      try { $client.Close() } catch {}
    }
  }
} finally {
  [AgComputerUseNative]::StopMonitor()
  try { $Listener.Stop() } catch {}
  try {
    if (Test-Path $StateFile) {
      $cur = Get-Content $StateFile -Raw | ConvertFrom-Json
      if ($cur.pid -eq $PID) { Remove-Item -Force $StateFile -ErrorAction SilentlyContinue }
    }
  } catch {}
}
