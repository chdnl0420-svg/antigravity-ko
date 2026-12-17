param(
  [int]$PreferredPort = 47841,
  [string]$StateDir = (Join-Path $env:USERPROFILE '.gemini\antigravity\computer-use')
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

New-Item -ItemType Directory -Force -Path $StateDir | Out-Null
$StateFile = Join-Path $StateDir 'worker.json'
$ShotDir = Join-Path $StateDir 'screenshots'
$ShotMaxBytes = 500L * 1024L * 1024L
New-Item -ItemType Directory -Force -Path $ShotDir | Out-Null

function Prune-ScreenshotDir {
  param(
    [string]$Dir = $ShotDir,
    [long]$MaxBytes = $ShotMaxBytes,
    [string]$KeepPath = ''
  )
  try {
    if (-not $Dir -or -not (Test-Path -LiteralPath $Dir -PathType Container)) { return }
    $keepFull = ''
    if ($KeepPath) {
      try { $keepFull = [System.IO.Path]::GetFullPath($KeepPath).ToLowerInvariant() } catch {}
    }
    $imgExts = @('.png', '.jpg', '.jpeg', '.webp')
    $files = @(Get-ChildItem -LiteralPath $Dir -File -ErrorAction SilentlyContinue | Where-Object {
      $imgExts -contains $_.Extension.ToLowerInvariant()
    })
    if ($files.Count -eq 0) { return }
    [long]$total = 0L
    foreach ($f in $files) { $total += [long]$f.Length }
    if ($total -le $MaxBytes) { return }

    $sorted = @($files | Sort-Object LastWriteTimeUtc, Name)
    foreach ($f in $sorted) {
      if ($total -le $MaxBytes) { break }
      $fullLower = ''
      try { $fullLower = [System.IO.Path]::GetFullPath($f.FullName).ToLowerInvariant() } catch {}
      if ($keepFull -and $fullLower -eq $keepFull) { continue }
      try {
        Remove-Item -LiteralPath $f.FullName -Force -ErrorAction Stop
        $total -= [long]$f.Length
      } catch {}
    }
  } catch {}
}

Prune-ScreenshotDir -Dir $ShotDir -MaxBytes $ShotMaxBytes -KeepPath ''

$csCode = @'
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
using System.Windows.Forms;
using Microsoft.Win32;

public static class AgComputerUseNative
{
    public static volatile bool EmergencyStopped = false;
    public static volatile bool OverlayActive = false;
    public static volatile bool CursorApplied = false;
    public static long IgnoreEscUntilTicks = 0;
    public static long LastActivityTicks = 0;
    private static Thread _escThread;
    private static Thread _uiThread;
    private static volatile bool _monitorRunning = false;
    private static OverlayContext _uiCtx;
    private static readonly object _cursorLock = new object();

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int nIndex);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr lprcClip, MonitorEnumProc lpfnEnum, IntPtr dwData);
    [return: MarshalAs(UnmanagedType.Bool)]
    private delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdcMonitor, ref RECT lprcMonitor, IntPtr dwData);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFO lpmi);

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

    [DllImport("user32.dll")]
    private static extern uint MapVirtualKeyW(uint uCode, uint uMapType);

    [DllImport("user32.dll")]
    private static extern bool SetSystemCursor(IntPtr hcur, uint id);

    [DllImport("user32.dll")]
    private static extern bool SystemParametersInfo(uint uiAction, uint uiParam, IntPtr pvParam, uint fWinIni);

    [DllImport("user32.dll")]
    private static extern bool GetIconInfo(IntPtr hIcon, out ICONINFO piconinfo);

    [DllImport("user32.dll")]
    private static extern IntPtr CreateIconIndirect(ref ICONINFO piconinfo);

    [DllImport("user32.dll")]
    private static extern bool DestroyIcon(IntPtr hIcon);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteObject(IntPtr hObject);

    private const int VK_ESCAPE = 0x1B;
    private const int SM_XVIRTUALSCREEN = 76;
    private const int SM_YVIRTUALSCREEN = 77;
    private const int SM_CXVIRTUALSCREEN = 78;
    private const int SM_CYVIRTUALSCREEN = 79;
    private const uint MONITORINFOF_PRIMARY = 0x00000001;
    private const int WM_DISPLAYCHANGE = 0x007E;
    private const int WM_DPICHANGED = 0x02E0;
    private static readonly IntPtr DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = new IntPtr(-4);
    private const uint OCR_NORMAL = 32512;
    private const uint SPI_SETCURSORS = 0x0057;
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
    private const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
    private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    private const uint KEYEVENTF_KEYUP = 0x0002;
    private const uint KEYEVENTF_UNICODE = 0x0004;
    private const uint MAPVK_VK_TO_VSC = 0;

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MONITORINFO
    {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ICONINFO
    {
        public bool fIcon;
        public int xHotspot;
        public int yHotspot;
        public IntPtr hbmMask;
        public IntPtr hbmColor;
    }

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
    public struct KEYBDINPUT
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

    public class MonitorInfo
    {
        public int index;
        public bool primary;
        public int x;
        public int y;
        public int width;
        public int height;
    }

    private sealed class OverlayForm : Form
    {
        private readonly Color _keyColor = Color.FromArgb(255, 0, 255);
        private readonly Action _onDisplayChanged;

        public OverlayForm(Rectangle bounds, Action onDisplayChanged)
        {
            _onDisplayChanged = onDisplayChanged;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            Bounds = bounds;
            ShowInTaskbar = false;
            TopMost = true;
            BackColor = _keyColor;
            TransparencyKey = _keyColor;
            DoubleBuffered = true;
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            Invalidate();
        }

        protected override void WndProc(ref Message m)
        {
            base.WndProc(ref m);
            if (m.Msg == WM_DISPLAYCHANGE || m.Msg == WM_DPICHANGED)
            {
                Invalidate();
                try { if (_onDisplayChanged != null) _onDisplayChanged(); } catch { }
            }
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= 0x00080000 | 0x00000020 | 0x00000080 | 0x08000000;
                return cp;
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            int w = ClientSize.Width;
            int h = ClientSize.Height;

            // 4변 전체 5px 선명한 인디고/파란 테두리
            using (Pen pen = new Pen(Color.FromArgb(79, 140, 255), 5f))
            {
                pen.Alignment = PenAlignment.Inset;
                g.DrawRectangle(pen, 0, 0, w - 1, h - 1);
            }

            // 상단 중앙 "AI 조작 중 · Esc 키로 사용 종료" 배너
            string label = "AI 조작 중 · Esc 키로 사용 종료";
            using (Font font = new Font("Malgun Gothic", 10.5f, FontStyle.Bold))
            {
                SizeF sz = g.MeasureString(label, font);
                int bw = (int)Math.Ceiling(sz.Width) + 34;
                int bh = 32;
                int bx = Math.Max(12, (w - bw) / 2);
                int by = 10;
                Rectangle pill = new Rectangle(bx, by, bw, bh);
                using (GraphicsPath path = new GraphicsPath())
                {
                    int r = 16;
                    path.AddArc(pill.X, pill.Y, r, r, 180, 90);
                    path.AddArc(pill.Right - r, pill.Y, r, r, 270, 90);
                    path.AddArc(pill.Right - r, pill.Bottom - r, r, r, 0, 90);
                    path.AddArc(pill.X, pill.Bottom - r, r, r, 90, 90);
                    path.CloseFigure();
                    using (SolidBrush bg = new SolidBrush(Color.FromArgb(15, 23, 42)))
                    {
                        g.FillPath(bg, path);
                    }
                    using (Pen bp = new Pen(Color.FromArgb(99, 102, 241), 1.8f))
                    {
                        g.DrawPath(bp, path);
                    }
                }
                using (SolidBrush dot = new SolidBrush(Color.FromArgb(96, 165, 250)))
                {
                    g.FillEllipse(dot, bx + 11, by + 11, 9, 9);
                }
                using (SolidBrush fg = new SolidBrush(Color.FromArgb(241, 245, 249)))
                {
                    g.DrawString(label, font, fg, bx + 25, by + (bh - sz.Height) / 2f);
                }
            }
        }
    }

    private sealed class OverlayContext : ApplicationContext
    {
        private readonly Control _invoker;
        private readonly List<OverlayForm> _forms = new List<OverlayForm>();

        public OverlayContext()
        {
            _invoker = new Control();
            IntPtr _ = _invoker.Handle;
            try { SystemEvents.DisplaySettingsChanged += OnDisplaySettingsChanged; } catch { }
        }

        private void OnDisplaySettingsChanged(object sender, EventArgs e)
        {
            if (OverlayActive) SyncBoundsIfNeeded();
        }

        private void RebuildFormsOnUiThread()
        {
            ClearForms();
            MonitorInfo[] monitors = GetLiveMonitorInfos();
            foreach (MonitorInfo mon in monitors)
            {
                Rectangle bounds = new Rectangle(mon.x, mon.y, mon.width, mon.height);
                OverlayForm f = new OverlayForm(bounds, () => SyncBoundsIfNeeded());
                f.Show();
                f.Invalidate();
                _forms.Add(f);
            }
        }

        private void SyncBoundsOnUiThread()
        {
            if (!OverlayActive) return;
            MonitorInfo[] monitors = GetLiveMonitorInfos();
            bool mismatch = (_forms.Count != monitors.Length);
            if (!mismatch)
            {
                for (int i = 0; i < monitors.Length; i++)
                {
                    Rectangle cur = _forms[i].Bounds;
                    if (cur.X != monitors[i].x || cur.Y != monitors[i].y || cur.Width != monitors[i].width || cur.Height != monitors[i].height)
                    {
                        mismatch = true;
                        break;
                    }
                }
            }
            if (mismatch)
            {
                RebuildFormsOnUiThread();
            }
        }

        public void ShowAll()
        {
            try
            {
                if (_invoker.IsDisposed) return;
                _invoker.BeginInvoke((Action)(() => RebuildFormsOnUiThread()));
            }
            catch { }
        }

        public void SyncBoundsIfNeeded()
        {
            try
            {
                if (!OverlayActive || _invoker.IsDisposed) return;
                _invoker.BeginInvoke((Action)(() => SyncBoundsOnUiThread()));
            }
            catch { }
        }

        public void HideAll()
        {
            try
            {
                if (_invoker.IsDisposed) return;
                _invoker.BeginInvoke((Action)(() => ClearForms()));
            }
            catch { }
        }

        public void Shutdown()
        {
            try { SystemEvents.DisplaySettingsChanged -= OnDisplaySettingsChanged; } catch { }
            try
            {
                if (!_invoker.IsDisposed)
                {
                    _invoker.BeginInvoke((Action)(() =>
                    {
                        ClearForms();
                        ExitThread();
                    }));
                }
            }
            catch { }
        }

        private void ClearForms()
        {
            foreach (OverlayForm f in _forms)
            {
                try { f.Hide(); f.Close(); f.Dispose(); } catch { }
            }
            _forms.Clear();
        }
    }

    private static void ApplyAiCursor()
    {
        lock (_cursorLock)
        {
            if (CursorApplied) return;
            try
            {
                using (Bitmap bmp = new Bitmap(32, 32, PixelFormat.Format32bppArgb))
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.SmoothingMode = SmoothingMode.AntiAlias;
                    g.Clear(Color.Transparent);
                    Point[] arrow = new Point[]
                    {
                        new Point(1, 1),
                        new Point(1, 24),
                        new Point(7, 19),
                        new Point(11, 28),
                        new Point(15, 26),
                        new Point(11, 17),
                        new Point(19, 17)
                    };
                    using (SolidBrush fill = new SolidBrush(Color.FromArgb(99, 102, 241)))
                    using (Pen outline = new Pen(Color.White, 2f))
                    {
                        g.FillPolygon(fill, arrow);
                        g.DrawPolygon(outline, arrow);
                    }
                    using (SolidBrush glow = new SolidBrush(Color.FromArgb(56, 189, 248)))
                    {
                        g.FillEllipse(glow, 18, 2, 9, 9);
                    }
                    IntPtr hIcon = bmp.GetHicon();
                    try
                    {
                        ICONINFO info;
                        if (GetIconInfo(hIcon, out info))
                        {
                            info.fIcon = false;
                            info.xHotspot = 1;
                            info.yHotspot = 1;
                            IntPtr hCur = CreateIconIndirect(ref info);
                            if (info.hbmColor != IntPtr.Zero) DeleteObject(info.hbmColor);
                            if (info.hbmMask != IntPtr.Zero) DeleteObject(info.hbmMask);
                            if (hCur != IntPtr.Zero)
                            {
                                if (SetSystemCursor(hCur, OCR_NORMAL))
                                {
                                    CursorApplied = true;
                                }
                                else
                                {
                                    DestroyIcon(hCur);
                                }
                            }
                        }
                    }
                    finally
                    {
                        DestroyIcon(hIcon);
                    }
                }
            }
            catch { }
        }
    }

    public static void RestoreSystemCursor()
    {
        lock (_cursorLock)
        {
            if (!CursorApplied) return;
            try { SystemParametersInfo(SPI_SETCURSORS, 0, IntPtr.Zero, 0); } catch { }
            CursorApplied = false;
        }
    }

    public static void BeginActiveSession()
    {
        Interlocked.Exchange(ref LastActivityTicks, DateTime.UtcNow.Ticks);
        if (!OverlayActive)
        {
            OverlayActive = true;
            try { if (_uiCtx != null) _uiCtx.ShowAll(); } catch { }
            ApplyAiCursor();
        }
        else
        {
            try { if (_uiCtx != null) _uiCtx.SyncBoundsIfNeeded(); } catch { }
        }
    }

    public static void EndActiveSession()
    {
        if (OverlayActive)
        {
            OverlayActive = false;
            try { if (_uiCtx != null) _uiCtx.HideAll(); } catch { }
        }
        RestoreSystemCursor();
    }

    public static void Init()
    {
        bool dpiSet = false;
        try { dpiSet = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2); } catch { }
        if (!dpiSet)
        {
            try { SetProcessDPIAware(); } catch { }
        }
        if (_monitorRunning) return;
        _monitorRunning = true;

        AppDomain.CurrentDomain.ProcessExit += (s, e) => { EndActiveSession(); };

        ManualResetEventSlim uiReady = new ManualResetEventSlim(false);
        _uiThread = new Thread(() =>
        {
            try
            {
                _uiCtx = new OverlayContext();
                uiReady.Set();
                Application.Run(_uiCtx);
            }
            catch
            {
                uiReady.Set();
            }
        });
        _uiThread.SetApartmentState(ApartmentState.STA);
        _uiThread.IsBackground = true;
        _uiThread.Start();
        uiReady.Wait(1500);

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
                            EndActiveSession();
                        }
                    }
                    wasDown = isDown;

                    if (OverlayActive)
                    {
                        long last = Interlocked.Read(ref LastActivityTicks);
                        // 작업 중간에 오버레이·커서가 꺼졌다 켜지지 않도록 5분(300초) 장기 안전망만 유지 (Esc 키는 즉시 해제)
                        if (last > 0 && (DateTime.UtcNow.Ticks - last) > TimeSpan.FromSeconds(300).Ticks)
                        {
                            EndActiveSession();
                        }
                    }
                }
                catch { }
                Thread.Sleep(25);
            }
        });
        _escThread.IsBackground = true;
        _escThread.Start();
    }

    public static void StopMonitor()
    {
        _monitorRunning = false;
        EndActiveSession();
        try { if (_uiCtx != null) _uiCtx.Shutdown(); } catch { }
    }

    private static Rectangle GetLiveVirtualScreenRect()
    {
        int x = GetSystemMetrics(SM_XVIRTUALSCREEN);
        int y = GetSystemMetrics(SM_YVIRTUALSCREEN);
        int w = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        int h = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        if (w > 0 && h > 0) return new Rectangle(x, y, w, h);
        return SystemInformation.VirtualScreen;
    }

    public static MonitorInfo[] GetLiveMonitorInfos()
    {
        List<MonitorInfo> list = new List<MonitorInfo>();
        try
        {
            EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (IntPtr hMon, IntPtr hdcMon, ref RECT lprcMon, IntPtr data) =>
            {
                MONITORINFO mi = new MONITORINFO();
                mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
                if (GetMonitorInfoW(hMon, ref mi))
                {
                    int w = mi.rcMonitor.Right - mi.rcMonitor.Left;
                    int h = mi.rcMonitor.Bottom - mi.rcMonitor.Top;
                    if (w > 0 && h > 0)
                    {
                        list.Add(new MonitorInfo
                        {
                            index = list.Count,
                            primary = (mi.dwFlags & MONITORINFOF_PRIMARY) != 0,
                            x = mi.rcMonitor.Left,
                            y = mi.rcMonitor.Top,
                            width = w,
                            height = h
                        });
                    }
                }
                return true;
            }, IntPtr.Zero);
        }
        catch { }

        if (list.Count > 0) return list.ToArray();

        Screen[] screens = Screen.AllScreens;
        MonitorInfo[] fallback = new MonitorInfo[screens.Length];
        for (int i = 0; i < screens.Length; i++)
        {
            Rectangle b = screens[i].Bounds;
            fallback[i] = new MonitorInfo
            {
                index = i,
                primary = screens[i].Primary,
                x = b.X,
                y = b.Y,
                width = b.Width,
                height = b.Height
            };
        }
        return fallback;
    }

    public static int[] GetVirtualScreenAndMouse()
    {
        Rectangle vs = GetLiveVirtualScreenRect();
        POINT pt;
        GetCursorPos(out pt);
        return new int[] { vs.X, vs.Y, vs.Width, vs.Height, pt.X, pt.Y };
    }

    public static MonitorInfo[] GetMonitors()
    {
        return GetLiveMonitorInfos();
    }

    private static ImageCodecInfo GetJpegEncoder()
    {
        foreach (ImageCodecInfo codec in ImageCodecInfo.GetImageEncoders())
        {
            if (codec.MimeType == "image/jpeg") return codec;
        }
        return null;
    }

    public static int[] CaptureScreen(string outPath, int x, int y, int width, int height, int monitorIndex)
    {
        int[] r = CaptureScreenEx(outPath, x, y, width, height, monitorIndex, "png", 0, 80);
        return new int[] { r[0], r[1], r[2], r[3] };
    }

    public static int[] CaptureScreenEx(string outPath, int x, int y, int width, int height, int monitorIndex, string format, int maxWidth, int quality)
    {
        Rectangle target;
        MonitorInfo[] monitors = GetLiveMonitorInfos();
        if (monitorIndex >= 0 && monitorIndex < monitors.Length)
        {
            MonitorInfo m = monitors[monitorIndex];
            target = new Rectangle(m.x, m.y, m.width, m.height);
        }
        else if (width > 0 && height > 0)
        {
            target = new Rectangle(x, y, width, height);
        }
        else
        {
            target = GetLiveVirtualScreenRect();
        }

        int cw = Math.Max(1, target.Width);
        int ch = Math.Max(1, target.Height);
        int outW = cw;
        int outH = ch;
        if (maxWidth > 0 && cw > maxWidth)
        {
            outW = maxWidth;
            outH = Math.Max(1, (int)Math.Round(ch * (double)maxWidth / cw));
        }

        string dir = Path.GetDirectoryName(outPath);
        if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);

        bool useJpeg = string.Equals(format, "jpeg", StringComparison.OrdinalIgnoreCase)
            || string.Equals(format, "jpg", StringComparison.OrdinalIgnoreCase);

        using (Bitmap bmp = new Bitmap(cw, ch, PixelFormat.Format32bppArgb))
        {
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.CopyFromScreen(target.X, target.Y, 0, 0, new Size(cw, ch), CopyPixelOperation.SourceCopy);
            }

            Bitmap saveBmp = bmp;
            Bitmap resized = null;
            try
            {
                if (outW != cw || outH != ch)
                {
                    resized = new Bitmap(outW, outH, PixelFormat.Format24bppRgb);
                    using (Graphics rg = Graphics.FromImage(resized))
                    {
                        rg.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        rg.SmoothingMode = SmoothingMode.HighQuality;
                        rg.PixelOffsetMode = PixelOffsetMode.HighQuality;
                        rg.DrawImage(bmp, 0, 0, outW, outH);
                    }
                    saveBmp = resized;
                }

                if (useJpeg)
                {
                    ImageCodecInfo jpegCodec = GetJpegEncoder();
                    if (jpegCodec != null)
                    {
                        int q = Math.Max(10, Math.Min(100, quality <= 0 ? 80 : quality));
                        using (EncoderParameters ep = new EncoderParameters(1))
                        {
                            ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)q);
                            saveBmp.Save(outPath, jpegCodec, ep);
                        }
                    }
                    else
                    {
                        saveBmp.Save(outPath, ImageFormat.Jpeg);
                    }
                }
                else
                {
                    saveBmp.Save(outPath, ImageFormat.Png);
                }
            }
            finally
            {
                if (resized != null) resized.Dispose();
            }
        }
        return new int[] { target.X, target.Y, cw, ch, outW, outH };
    }

    public static void MouseMove(int x, int y)
    {
        BeginActiveSession();
        SetCursorPos(x, y);
    }

    private static void SendMouseFlag(uint flag, uint data = 0)
    {
        INPUT[] inp = new INPUT[1];
        inp[0].type = INPUT_MOUSE;
        inp[0].U.mi.dwFlags = flag | MOUSEEVENTF_VIRTUALDESK;
        inp[0].U.mi.mouseData = data;
        SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void MouseClick(int x, int y, bool hasPos, string button, int clicks)
    {
        MouseClick(x, y, hasPos, button, clicks, 10);
    }

    public static void MouseClick(int x, int y, bool hasPos, string button, int clicks, int holdMs)
    {
        BeginActiveSession();
        if (hasPos) { SetCursorPos(x, y); Thread.Sleep(2); }
        uint downFlag = MOUSEEVENTF_LEFTDOWN;
        uint upFlag = MOUSEEVENTF_LEFTUP;
        string b = (button ?? "left").ToLowerInvariant();
        if (b == "right") { downFlag = MOUSEEVENTF_RIGHTDOWN; upFlag = MOUSEEVENTF_RIGHTUP; }
        else if (b == "middle") { downFlag = MOUSEEVENTF_MIDDLEDOWN; upFlag = MOUSEEVENTF_MIDDLEUP; }
        int cnt = clicks <= 1 ? 1 : Math.Min(3, clicks);
        int hold = Math.Max(5, Math.Min(200, holdMs <= 0 ? 10 : holdMs));
        for (int i = 0; i < cnt; i++)
        {
            if (EmergencyStopped) return;
            SendMouseFlag(downFlag);
            Thread.Sleep(hold);
            SendMouseFlag(upFlag);
            if (i + 1 < cnt) Thread.Sleep(45);
        }
    }

    public static bool MouseDrag(int fromX, int fromY, int toX, int toY, int durationMs)
    {
        if (EmergencyStopped) return false;
        BeginActiveSession();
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
        BeginActiveSession();
        if (hasPos) { SetCursorPos(x, y); Thread.Sleep(15); }
        if (deltaY != 0) SendMouseFlag(MOUSEEVENTF_WHEEL, unchecked((uint)deltaY));
        if (deltaX != 0) SendMouseFlag(MOUSEEVENTF_HWHEEL, unchecked((uint)deltaX));
    }

    private static bool IsExtendedVirtualKey(ushort vk)
    {
        return vk == 0x21 || vk == 0x22 || vk == 0x23 || vk == 0x24
            || vk == 0x25 || vk == 0x26 || vk == 0x27 || vk == 0x28
            || vk == 0x2C || vk == 0x2D || vk == 0x2E
            || vk == 0x5B || vk == 0x5C
            || vk == 0x6F
            || vk == 0xA3 || vk == 0xA5;
    }

    // Windows Chrome은 SendInput의 하드웨어 스캔코드(wScan)와 확장 키 플래그(KEYEVENTF_EXTENDEDKEY)를
    // 보고 KeyboardEvent.code를 생성한다. wScan=0이면 code=""가 되어 2048 같은 웹앱이 방향키/WASD를 무시한다.
    public static KEYBDINPUT BuildKeyInput(ushort vk, bool keyUp)
    {
        KEYBDINPUT ki = new KEYBDINPUT();
        ki.wVk = vk;
        uint scan = MapVirtualKeyW(vk, MAPVK_VK_TO_VSC) & 0xFF;
        // 한국어 103/106 키보드 레이아웃에서는 VK_RCONTROL(0xA3)/VK_RMENU(0xA5)의 MapVirtualKeyW 결과가 0일 수 있어
        // 기본 Control(0x11)/Menu(0x12) 스캔코드 + KEYEVENTF_EXTENDEDKEY 조합으로 보완한다.
        if (scan == 0 && vk == 0xA3) scan = MapVirtualKeyW(0x11, MAPVK_VK_TO_VSC) & 0xFF;
        else if (scan == 0 && vk == 0xA5) scan = MapVirtualKeyW(0x12, MAPVK_VK_TO_VSC) & 0xFF;
        ki.wScan = (ushort)scan;
        uint flags = keyUp ? KEYEVENTF_KEYUP : 0;
        if (IsExtendedVirtualKey(vk))
        {
            flags |= KEYEVENTF_EXTENDEDKEY;
        }
        ki.dwFlags = flags;
        return ki;
    }

    private static void SendVk(ushort vk, bool keyUp)
    {
        INPUT[] inp = new INPUT[1];
        inp[0].type = INPUT_KEYBOARD;
        inp[0].U.ki = BuildKeyInput(vk, keyUp);
        SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void TypeText(string text)
    {
        if (string.IsNullOrEmpty(text)) return;
        BeginActiveSession();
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
            case "rctrl": case "rcontrol": return 0xA3;
            case "alt": case "menu": return 0x12;
            case "ralt": case "rmenu": return 0xA5;
            case "shift": return 0x10;
            case "win": case "meta": case "cmd": case "lwin": return 0x5B;
            case "rwin": return 0x5C;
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
        BeginActiveSession();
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

    public static bool GetWindowBounds(long hwndVal, string titleContains, out int x, out int y, out int w, out int h)
    {
        x = 0; y = 0; w = 0; h = 0;
        IntPtr target = IntPtr.Zero;
        if (hwndVal > 0)
        {
            target = new IntPtr(hwndVal);
        }
        else if (!string.IsNullOrWhiteSpace(titleContains))
        {
            string needle = titleContains.Trim().ToLowerInvariant();
            WindowInfo[] wins = ListWindows();
            foreach (WindowInfo wi in wins)
            {
                if (!string.IsNullOrEmpty(wi.title) && wi.title.ToLowerInvariant().Contains(needle))
                {
                    target = new IntPtr(wi.hwnd);
                    break;
                }
            }
        }
        if (target == IntPtr.Zero) return false;
        RECT r;
        if (!GetWindowRect(target, out r)) return false;
        int rw = r.Right - r.Left;
        int rh = r.Bottom - r.Top;
        if (rw <= 0 || rh <= 0) return false;
        x = r.Left; y = r.Top; w = rw; h = rh;
        return true;
    }

    public static bool FocusWindow(long hwndVal, string titleContains, out long matchedHwnd, out string matchedTitle)
    {
        BeginActiveSession();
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
        if (IsIconic(target)) ShowWindow(target, 9);
        else ShowWindow(target, 5);
        return SetForegroundWindow(target);
    }
}
'@

$ErrLog = Join-Path $StateDir 'worker.err.log'
try {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $hashHex = ([System.BitConverter]::ToString($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($csCode))) -replace '-', '').ToLowerInvariant().Substring(0, 12)
  $dllPath = Join-Path $StateDir ("ag_cu_native_" + $hashHex + ".dll")
  if (-not (Test-Path -LiteralPath $dllPath)) {
    $tmpDll = "$dllPath.$PID.tmp.dll"
    Add-Type -TypeDefinition $csCode -ReferencedAssemblies System.Drawing, System.Windows.Forms -OutputAssembly $tmpDll -OutputType Library
    Move-Item -Force $tmpDll $dllPath
  }
  [void][System.Reflection.Assembly]::LoadFrom($dllPath)
} catch {
  try { [System.IO.File]::AppendAllText($ErrLog, ("[" + (Get-Date -Format o) + "] DLL cache fallback: " + $_.Exception.Message + "`r`n")) } catch {}
  Add-Type -TypeDefinition $csCode -ReferencedAssemblies System.Drawing, System.Windows.Forms
}
[AgComputerUseNative]::Init()

$rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
$tokBytes = New-Object byte[] 24
$rng.GetBytes($tokBytes)
$Token = ([System.BitConverter]::ToString($tokBytes) -replace '-', '').ToLowerInvariant()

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

function Get-MonitorsArray {
  $mons = [AgComputerUseNative]::GetMonitors()
  $out = @()
  foreach ($m in $mons) {
    $out += @{
      index   = $m.index
      primary = [bool]$m.primary
      x       = $m.x
      y       = $m.y
      width   = $m.width
      height  = $m.height
    }
  }
  return $out
}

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

$MUTATING_ACTIONS = @('mouse_move', 'click', 'drag', 'scroll', 'type_text', 'press_key', 'focus_window', 'batch')
$BATCH_ALLOWED_ACTIONS = @('focus_window', 'click', 'mouse_move', 'drag', 'scroll', 'type_text', 'press_key', 'wait', 'screenshot')
$script:ShotCounter = 0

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
      $sm = [AgComputerUseNative]::GetVirtualScreenAndMouse()
      $monitors = Get-MonitorsArray
      return @{
        ok               = $true
        pid              = $PID
        port             = $BoundPort
        elevated         = $IsElevated
        width            = $sm[2]
        height           = $sm[3]
        virtualScreen    = @{ x = $sm[0]; y = $sm[1]; width = $sm[2]; height = $sm[3] }
        monitors         = $monitors
        mouseX           = $sm[4]
        mouseY           = $sm[5]
        overlayActive    = [bool][AgComputerUseNative]::OverlayActive
        cursorActive     = [bool][AgComputerUseNative]::CursorApplied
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
      [AgComputerUseNative]::EndActiveSession()
      return @{
        ok               = $true
        emergencyStopped = $true
        overlayActive    = [bool][AgComputerUseNative]::OverlayActive
        cursorActive     = [bool][AgComputerUseNative]::CursorApplied
      }
    }
    'end_session' {
      [AgComputerUseNative]::EndActiveSession()
      return @{
        ok               = $true
        overlayActive    = [bool][AgComputerUseNative]::OverlayActive
        cursorActive     = [bool][AgComputerUseNative]::CursorApplied
        emergencyStopped = [bool][AgComputerUseNative]::EmergencyStopped
      }
    }
    'screenshot' {
      [AgComputerUseNative]::BeginActiveSession()
      $x = if ($null -ne $p.x) { [int]$p.x } else { 0 }
      $y = if ($null -ne $p.y) { [int]$p.y } else { 0 }
      $w = if ($null -ne $p.width) { [int]$p.width } else { 0 }
      $h = if ($null -ne $p.height) { [int]$p.height } else { 0 }
      $monIdx = if ($null -ne $p.monitor) { [int]$p.monitor } else { -1 }
      $winHwnd = if ($null -ne $p.hwnd) { [long]$p.hwnd } else { 0L }
      $winTitle = if ($p.windowTitle) { [string]$p.windowTitle } else { '' }
      $cropFallback = $false
      if ($monIdx -lt 0 -and $w -le 0 -and $h -le 0 -and ($winHwnd -gt 0 -or $winTitle)) {
        [int]$wx = 0; [int]$wy = 0; [int]$ww = 0; [int]$wh = 0
        if ([AgComputerUseNative]::GetWindowBounds($winHwnd, $winTitle, [ref]$wx, [ref]$wy, [ref]$ww, [ref]$wh)) {
          $x = $wx; $y = $wy; $w = $ww; $h = $wh
        } else {
          $cropFallback = $true
        }
      }
      $fmtRaw = if ($p.format) { ([string]$p.format).ToLowerInvariant() } else { 'jpeg' }
      $fmtNorm = if ($fmtRaw -eq 'png') { 'png' } else { 'jpeg' }
      $maxW = if ($null -ne $p.maxWidth) { [int]$p.maxWidth } else { 1280 }
      if ($maxW -lt 0) { $maxW = 0 }
      elseif ($maxW -gt 0 -and $maxW -lt 320) { $maxW = 320 }
      $qual = if ($null -ne $p.quality) { [int]$p.quality } else { 80 }
      if ($qual -lt 30) { $qual = 30 } elseif ($qual -gt 100) { $qual = 100 }
      $ext = if ($fmtNorm -eq 'jpeg') { '.jpg' } else { '.png' }
      $outPath = if ($p.savePath) { [string]$p.savePath } else { Join-Path $ShotDir ("screen_" + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + $ext) }
      $dims = [AgComputerUseNative]::CaptureScreenEx($outPath, $x, $y, $w, $h, $monIdx, $fmtNorm, $maxW, $qual)
      $size = (Get-Item -LiteralPath $outPath).Length
      $script:ShotCounter++
      if (($script:ShotCounter % 20) -eq 0) {
        Prune-ScreenshotDir -Dir $ShotDir -MaxBytes $ShotMaxBytes -KeepPath $outPath
      }
      return @{
        ok           = $true
        path         = $outPath
        format       = $fmtNorm
        mimeType     = if ($fmtNorm -eq 'jpeg') { 'image/jpeg' } else { 'image/png' }
        originX      = $dims[0]
        originY      = $dims[1]
        cropX        = $dims[0]
        cropY        = $dims[1]
        cropWidth    = $dims[2]
        cropHeight   = $dims[3]
        cropFallback = $cropFallback
        width        = $dims[2]
        height       = $dims[3]
        screenWidth  = $dims[2]
        screenHeight = $dims[3]
        imageWidth   = $dims[4]
        imageHeight  = $dims[5]
        bytes        = $size
        monitors     = (Get-MonitorsArray)
      }
    }
    'wait' {
      $ms = if ($null -ne $p.ms) { [int]$p.ms } else { 0 }
      if ($ms -lt 0) { $ms = 0 }
      if ($ms -gt 5000) { $ms = 5000 }
      $remaining = $ms
      while ($remaining -gt 0) {
        if ([AgComputerUseNative]::EmergencyStopped) {
          return @{ ok = $false; error = 'EMERGENCY_STOPPED'; message = '대기 도중 Esc 키로 긴급 중지되었습니다.' }
        }
        $slice = [Math]::Min(50, $remaining)
        [System.Threading.Thread]::Sleep($slice)
        $remaining -= $slice
      }
      return @{ ok = $true; waitedMs = $ms }
    }
    'batch' {
      $steps = $p.steps
      if ($null -eq $steps) {
        return @{ ok = $false; error = 'MISSING_STEPS'; message = 'steps 배열이 필요합니다.' }
      }
      $stepArr = @($steps)
      if ($stepArr.Count -eq 0) {
        return @{ ok = $true; completedSteps = 0; totalSteps = 0; results = @(); lastScreenshot = $null }
      }
      if ($stepArr.Count -gt 30) {
        return @{ ok = $false; error = 'TOO_MANY_STEPS'; message = 'batch steps는 최대 30개까지 허용됩니다.' }
      }
      $results = @()
      $lastShot = $null
      for ($i = 0; $i -lt $stepArr.Count; $i++) {
        if ([AgComputerUseNative]::EmergencyStopped) {
          return @{
            ok             = $false
            error          = 'EMERGENCY_STOPPED'
            message        = 'Esc 키로 긴급 중지되었습니다.'
            failedStep     = $i
            completedSteps = $i
            totalSteps     = $stepArr.Count
            results        = $results
            lastScreenshot = $lastShot
          }
        }
        $step = $stepArr[$i]
        $stepAct = if ($step -and $step.action) { [string]$step.action } else { '' }
        if ($BATCH_ALLOWED_ACTIONS -notcontains $stepAct) {
          return @{
            ok             = $false
            error          = "INVALID_BATCH_ACTION: $stepAct"
            failedStep     = $i
            completedSteps = $i
            totalSteps     = $stepArr.Count
            results        = $results
            lastScreenshot = $lastShot
          }
        }
        $stepRes = Handle-Action $stepAct $step
        $results += @{ step = $i; action = $stepAct; result = $stepRes }
        if ($stepAct -eq 'screenshot' -and $stepRes -and $stepRes.ok -eq $true) {
          $lastShot = $stepRes
        }
        if (-not $stepRes -or $stepRes.ok -eq $false) {
          return @{
            ok             = $false
            error          = if ($stepRes -and $stepRes.error) { $stepRes.error } else { 'STEP_FAILED' }
            message        = if ($stepRes -and $stepRes.message) { $stepRes.message } else { "스텝 $i ($stepAct) 실행 실패" }
            failedStep     = $i
            completedSteps = $i
            totalSteps     = $stepArr.Count
            results        = $results
            lastScreenshot = $lastShot
          }
        }
        if ([AgComputerUseNative]::EmergencyStopped) {
          return @{
            ok             = $false
            error          = 'EMERGENCY_STOPPED'
            message        = 'Esc 키로 긴급 중지되었습니다.'
            failedStep     = $i
            completedSteps = $i + 1
            totalSteps     = $stepArr.Count
            results        = $results
            lastScreenshot = $lastShot
          }
        }
      }
      return @{
        ok             = $true
        completedSteps = $stepArr.Count
        totalSteps     = $stepArr.Count
        results        = $results
        lastScreenshot = $lastShot
      }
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
      $holdMs = if ($null -ne $p.holdMs) { [int]$p.holdMs } else { 10 }
      if ($holdMs -lt 5) { $holdMs = 5 } elseif ($holdMs -gt 200) { $holdMs = 200 }
      [AgComputerUseNative]::MouseClick($x, $y, $hasPos, $btn, $clicks, $holdMs)
      return @{ ok = $true; button = $btn; clicks = $clicks; holdMs = $holdMs }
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
    $client = $null
    try {
      $client = $Listener.AcceptTcpClient()
    } catch {
      Start-Sleep -Milliseconds 100
      continue
    }
    try {
      $client.ReceiveTimeout = 10000
      $client.SendTimeout = 10000
      $stream = $client.GetStream()
      $req = Read-HttpRequest $stream
      if (-not $req) { continue }

      if ($req.path -eq '/health' -and $req.method -eq 'GET') {
        $sm = [AgComputerUseNative]::GetVirtualScreenAndMouse()
        Write-HttpJson $stream 200 @{
          ok               = $true
          service          = 'antigravity-computer-use-worker'
          pid              = $PID
          port             = $BoundPort
          elevated         = $IsElevated
          width            = $sm[2]
          height           = $sm[3]
          emergencyStopped = [bool][AgComputerUseNative]::EmergencyStopped
        }
        continue
      }

      if ($req.path -eq '/end_session' -and $req.method -eq 'POST') {
        $hdrTok = $req.headers['x-ag-cu-token']
        if ($hdrTok -ne $Token) {
          Write-HttpJson $stream 401 @{ ok = $false; error = 'Unauthorized' }
          continue
        }
        [AgComputerUseNative]::EndActiveSession()
        Write-HttpJson $stream 200 @{
          ok               = $true
          overlayActive    = [bool][AgComputerUseNative]::OverlayActive
          cursorActive     = [bool][AgComputerUseNative]::CursorApplied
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
        [AgComputerUseNative]::EndActiveSession()
        Write-HttpJson $stream 200 @{ ok = $true; shutdown = $true; pid = $PID }
        break
      }

      if ($req.path -eq '/fill_secret' -and $req.method -eq 'POST') {
        $hdrTok = $req.headers['x-ag-cu-token']
        if ($hdrTok -ne $Token) {
          Write-HttpJson $stream 401 @{ ok = $false; error = 'Unauthorized' }
          continue
        }
        if ([AgComputerUseNative]::EmergencyStopped) {
          Write-HttpJson $stream 200 @{
            ok      = $false
            error   = 'EMERGENCY_STOPPED'
            message = 'Esc 긴급 중지 상태입니다. 재개(computer_resume) 후 다시 시도해 주세요.'
          }
          continue
        }
        # Zero-Knowledge: 요청 본문(username/password)은 절대 로그나 응답에 남기지 않고
        # 클립보드를 거치지 않는 KEYEVENTF_UNICODE SendInput으로만 직접 입력한다.
        $secretPayload = $null
        $secUser = ''
        $secPass = ''
        try {
          $secretPayload = $req.body | ConvertFrom-Json
          if ($null -ne $secretPayload.username) { $secUser = [string]$secretPayload.username }
          if ($null -ne $secretPayload.password) { $secPass = [string]$secretPayload.password }

          # 입력 시작 전 모든 좌표 쌍·타입·가상 화면 범위를 엄격 검증한다.
          $smBounds = [AgComputerUseNative]::GetVirtualScreenAndMouse()
          $vsLeft = [int]$smBounds[0]
          $vsTop = [int]$smBounds[1]
          $vsRight = $vsLeft + [int]$smBounds[2]
          $vsBottom = $vsTop + [int]$smBounds[3]

          $parseCoordPair = {
            param($rawX, $rawY)
            $hasX = ($null -ne $rawX)
            $hasY = ($null -ne $rawY)
            if (-not $hasX -and -not $hasY) { return @{ present = $false; ok = $true } }
            if ($hasX -ne $hasY) { return @{ present = $true; ok = $false } }
            if (($rawX -is [bool]) -or ($rawY -is [bool]) -or ($rawX -is [string]) -or ($rawY -is [string])) {
              return @{ present = $true; ok = $false }
            }
            $dx = 0.0; $dy = 0.0
            try {
              $dx = [double]$rawX
              $dy = [double]$rawY
            } catch {
              return @{ present = $true; ok = $false }
            }
            if ([double]::IsNaN($dx) -or [double]::IsInfinity($dx) -or [double]::IsNaN($dy) -or [double]::IsInfinity($dy)) {
              return @{ present = $true; ok = $false }
            }
            $rxd = [Math]::Round($dx)
            $ryd = [Math]::Round($dy)
            # [int] 캐스팅 전 double 상태에서 가상 화면 범위를 먼저 검사해 1e20 같은 오버플로우도 INVALID_COORDS로 처리한다.
            if ($rxd -lt [double]$vsLeft -or $rxd -ge [double]$vsRight -or $ryd -lt [double]$vsTop -or $ryd -ge [double]$vsBottom) {
              return @{ present = $true; ok = $false }
            }
            $rx = [int]$rxd
            $ry = [int]$ryd
            return @{ present = $true; ok = $true; x = $rx; y = $ry }
          }

          $uCoord = & $parseCoordPair $secretPayload.usernameX $secretPayload.usernameY
          $pCoord = & $parseCoordPair $secretPayload.passwordX $secretPayload.passwordY
          $sCoord = & $parseCoordPair $secretPayload.submitX $secretPayload.submitY
          if ((-not $uCoord.ok) -or (-not $pCoord.ok) -or (-not $sCoord.ok)) {
            Write-HttpJson $stream 400 @{
              ok      = $false
              error   = 'INVALID_COORDS'
              message = '로그인 입력 좌표가 올바르지 않거나 화면 범위를 벗어났습니다.'
            }
            continue
          }
          # 아이디 칸 좌표만 지정되고 비밀번호 칸 좌표가 누락되면 아이디 칸에 비밀번호 평문이 입력될 위험이 있으므로 즉시 거부한다.
          if ($uCoord.present -and $secPass.Length -gt 0 -and (-not $pCoord.present)) {
            Write-HttpJson $stream 400 @{
              ok      = $false
              error   = 'MISSING_PASSWORD_COORDS'
              message = '비밀번호 입력란 좌표(passwordX, passwordY)가 누락되어 보안 입력을 중단했습니다.'
            }
            continue
          }

          if ($secUser.Length -gt 0) {
            if ($uCoord.present) {
              [AgComputerUseNative]::MouseClick($uCoord.x, $uCoord.y, 'left', 1, 10)
              Start-Sleep -Milliseconds 60
              [void][AgComputerUseNative]::PressKeys('Ctrl+A')
              Start-Sleep -Milliseconds 30
            }
            if ([AgComputerUseNative]::EmergencyStopped) {
              Write-HttpJson $stream 200 @{ ok = $false; error = 'EMERGENCY_STOPPED'; message = 'Esc 긴급 중지로 입력을 중단했습니다.' }
              continue
            }
            [AgComputerUseNative]::TypeText($secUser)
            Start-Sleep -Milliseconds 50
          }

          if ($secPass.Length -gt 0) {
            if ([AgComputerUseNative]::EmergencyStopped) {
              Write-HttpJson $stream 200 @{ ok = $false; error = 'EMERGENCY_STOPPED'; message = 'Esc 긴급 중지로 입력을 중단했습니다.' }
              continue
            }
            if ($pCoord.present) {
              [AgComputerUseNative]::MouseClick($pCoord.x, $pCoord.y, 'left', 1, 10)
              Start-Sleep -Milliseconds 60
              [void][AgComputerUseNative]::PressKeys('Ctrl+A')
              Start-Sleep -Milliseconds 30
            }
            [AgComputerUseNative]::TypeText($secPass)
            Start-Sleep -Milliseconds 50
          }

          if ([AgComputerUseNative]::EmergencyStopped) {
            Write-HttpJson $stream 200 @{ ok = $false; error = 'EMERGENCY_STOPPED'; message = 'Esc 긴급 중지로 제출을 중단했습니다.' }
            continue
          }

          if ($sCoord.present) {
            [AgComputerUseNative]::MouseClick($sCoord.x, $sCoord.y, 'left', 1, 10)
          } elseif ($secretPayload.pressEnter -eq $true) {
            [void][AgComputerUseNative]::PressKeys('Enter')
          }

          Write-HttpJson $stream 200 @{ ok = $true; filled = $true }
        } catch {
          Write-HttpJson $stream 400 @{ ok = $false; error = 'FILL_SECRET_FAILED'; message = '보안 로그인 자동 입력에 실패했습니다.' }
        } finally {
          $secUser = $null
          $secPass = $null
          $secretPayload = $null
        }
        continue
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
          [AgComputerUseNative]::EndActiveSession()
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
  [AgComputerUseNative]::RestoreSystemCursor()
  try { $Listener.Stop() } catch {}
  try {
    if (Test-Path $StateFile) {
      $cur = Get-Content $StateFile -Raw | ConvertFrom-Json
      if ($cur.pid -eq $PID) { Remove-Item -Force $StateFile -ErrorAction SilentlyContinue }
    }
  } catch {}
}
