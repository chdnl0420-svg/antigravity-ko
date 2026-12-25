using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Antigravity 한글 패치 자동 설치 마법사")]
[assembly: AssemblyDescription("Git·Node.js 없이 원클릭으로 Antigravity 한글 패치를 자동 설치합니다.")]
[assembly: AssemblyProduct("Antigravity 한글 패치 설치기")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace AntigravityKoInstaller
{
    internal static class Program
    {
        internal const string RepoOwner = "chdnl0420-svg";
        internal const string RepoName = "antigravity-ko";
        internal const string Branch = "main";
        internal static readonly string CommitApiUrl =
            "https://api.github.com/repos/" + RepoOwner + "/" + RepoName + "/commits/" + Branch;
        internal static readonly string ZipDownloadUrl =
            "https://codeload.github.com/" + RepoOwner + "/" + RepoName + "/zip/refs/heads/" + Branch;

        [STAThread]
        internal static int Main(string[] args)
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | SecurityProtocolType.Tls11 | SecurityProtocolType.Tls;

            bool dryRun = args.Any(a => string.Equals(a, "--dry-run", StringComparison.OrdinalIgnoreCase)
                                     || string.Equals(a, "--check", StringComparison.OrdinalIgnoreCase));
            bool restoreMode = args.Any(a => string.Equals(a, "--restore", StringComparison.OrdinalIgnoreCase));
            string appDirArg = GetArgValue(args, "--app-dir");
            int waitPid = 0;
            int.TryParse(GetArgValue(args, "--wait-pid") ?? "", out waitPid);

            if (dryRun)
            {
                return RunDryCheck(appDirArg);
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new InstallerForm(restoreMode, appDirArg, waitPid));
            return 0;
        }

        private static string GetArgValue(string[] args, string flag)
        {
            if (args == null) return null;
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (string.Equals(args[i], flag, StringComparison.OrdinalIgnoreCase))
                    return (args[i + 1] ?? "").Trim().Trim('"');
            }
            return null;
        }

        private static int RunDryCheck(string appDirArg)
        {
            string tempRoot = null;
            try
            {
                string appDir = InstallerCore.IsValidAntigravityDir(appDirArg)
                    ? appDirArg
                    : InstallerCore.DetectAntigravityDir();
                Console.WriteLine("APP_DIR=" + (appDir ?? "(not-found)"));

                string sha = InstallerCore.FetchLatestCommitSha();
                Console.WriteLine("SHA=" + (string.IsNullOrEmpty(sha) ? "(empty)" : sha));

                tempRoot = InstallerCore.CreateTempDir();
                string patchRoot = InstallerCore.DownloadAndExtractPatch(tempRoot, sha);
                bool hasPatchJs = File.Exists(Path.Combine(patchRoot, "patch.js"));
                Console.WriteLine("PATCH_JS=" + (hasPatchJs ? "OK" : "MISSING"));
                if (!hasPatchJs) return 2;

                Console.WriteLine("DRY_RUN_OK");
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("DRY_RUN_ERROR=" + ex.Message);
                return 1;
            }
            finally
            {
                InstallerCore.SafeDeleteDir(tempRoot);
            }
        }
    }

    internal sealed class TimeoutWebClient : WebClient
    {
        private readonly int _timeoutMs;
        public TimeoutWebClient(int timeoutMs) { _timeoutMs = timeoutMs; }
        protected override WebRequest GetWebRequest(Uri address)
        {
            var req = base.GetWebRequest(address);
            if (req != null) req.Timeout = _timeoutMs;
            var httpReq = req as HttpWebRequest;
            if (httpReq != null) httpReq.ReadWriteTimeout = _timeoutMs;
            return req;
        }
    }

    internal static class InstallerCore
    {
        public static bool IsValidAntigravityDir(string dir)
        {
            if (string.IsNullOrWhiteSpace(dir)) return false;
            try
            {
                return File.Exists(Path.Combine(dir, "Antigravity.exe"))
                    && File.Exists(Path.Combine(dir, "resources", "app.asar"));
            }
            catch
            {
                return false;
            }
        }

        public static string DetectAntigravityDir()
        {
            var candidates = new List<string>();
            string envDir = Environment.GetEnvironmentVariable("ANTIGRAVITY_DIR");
            if (!string.IsNullOrWhiteSpace(envDir)) candidates.Add(envDir.Trim());

            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (!string.IsNullOrEmpty(localApp))
                candidates.Add(Path.Combine(localApp, "Programs", "Antigravity"));

            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            if (!string.IsNullOrEmpty(pf))
                candidates.Add(Path.Combine(pf, "Antigravity"));

            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            if (!string.IsNullOrEmpty(pf86))
                candidates.Add(Path.Combine(pf86, "Antigravity"));

            candidates.Add(@"D:\Programs\Antigravity");

            // 레지스트리 Uninstall 키에서 설치 경로 추가 탐색
            foreach (var root in new[] { Registry.CurrentUser, Registry.LocalMachine })
            {
                foreach (var sub in new[] {
                    @"Software\Microsoft\Windows\CurrentVersion\Uninstall",
                    @"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"
                })
                {
                    try
                    {
                        using (var key = root.OpenSubKey(sub))
                        {
                            if (key == null) continue;
                            foreach (var name in key.GetSubKeyNames())
                            {
                                try
                                {
                                    using (var item = key.OpenSubKey(name))
                                    {
                                        if (item == null) continue;
                                        string disp = Convert.ToString(item.GetValue("DisplayName") ?? "");
                                        if (disp.IndexOf("Antigravity", StringComparison.OrdinalIgnoreCase) < 0) continue;
                                        string loc = Convert.ToString(item.GetValue("InstallLocation") ?? "").Trim().Trim('"');
                                        if (!string.IsNullOrEmpty(loc)) candidates.Add(loc);
                                    }
                                }
                                catch { }
                            }
                        }
                    }
                    catch { }
                }
            }

            foreach (var dir in candidates.Distinct(StringComparer.OrdinalIgnoreCase))
            {
                if (IsValidAntigravityDir(dir)) return dir;
            }
            return null;
        }

        public static string FetchLatestCommitSha()
        {
            try
            {
                using (var wc = new TimeoutWebClient(8000))
                {
                    wc.Encoding = Encoding.UTF8;
                    wc.Headers[HttpRequestHeader.UserAgent] = "Antigravity-ko-Installer/1.0";
                    wc.Headers[HttpRequestHeader.Accept] = "application/vnd.github+json";
                    string json = wc.DownloadString(Program.CommitApiUrl);
                    var m = Regex.Match(json, "\"sha\"\\s*:\\s*\"([a-f0-9]{40})\"", RegexOptions.IgnoreCase);
                    if (m.Success) return m.Groups[1].Value.ToLowerInvariant();
                }
            }
            catch { }
            return "";
        }

        public static string CreateTempDir()
        {
            string dir = Path.Combine(Path.GetTempPath(), "ag-ko-wizard-" + Guid.NewGuid().ToString("N").Substring(0, 10));
            Directory.CreateDirectory(dir);
            return dir;
        }

        public static void SafeDeleteDir(string dir)
        {
            if (string.IsNullOrWhiteSpace(dir)) return;
            try
            {
                if (Directory.Exists(dir)) Directory.Delete(dir, true);
            }
            catch { }
        }

        private static void SafeExtractZip(string zipPath, string extractDir)
        {
            Directory.CreateDirectory(extractDir);
            string baseFull = Path.GetFullPath(extractDir);
            if (!baseFull.EndsWith(Path.DirectorySeparatorChar.ToString(), StringComparison.Ordinal))
                baseFull += Path.DirectorySeparatorChar;

            using (var archive = ZipFile.OpenRead(zipPath))
            {
                foreach (var entry in archive.Entries)
                {
                    if (string.IsNullOrEmpty(entry.FullName)) continue;
                    string destPath = Path.GetFullPath(Path.Combine(extractDir, entry.FullName));
                    if (!destPath.StartsWith(baseFull, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException("압축 파일에 허용되지 않은 경로가 포함되어 있습니다: " + entry.FullName);

                    if (entry.FullName.EndsWith("/", StringComparison.Ordinal) || entry.FullName.EndsWith("\\", StringComparison.Ordinal))
                    {
                        Directory.CreateDirectory(destPath);
                    }
                    else
                    {
                        string parent = Path.GetDirectoryName(destPath);
                        if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                        entry.ExtractToFile(destPath, true);
                    }
                }
            }
        }

        public static string DownloadAndExtractPatch(string tempRoot, string commitSha)
        {
            string zipPath = Path.Combine(tempRoot, "antigravity-ko.zip");
            string extractDir = Path.Combine(tempRoot, "extracted");

            using (var wc = new TimeoutWebClient(30000))
            {
                wc.Headers[HttpRequestHeader.UserAgent] = "Antigravity-ko-Installer/1.0";
                wc.DownloadFile(Program.ZipDownloadUrl, zipPath);
            }

            SafeExtractZip(zipPath, extractDir);

            string patchRoot = extractDir;
            if (!File.Exists(Path.Combine(patchRoot, "patch.js")))
            {
                string sub = Directory.GetDirectories(extractDir)
                    .FirstOrDefault(d => File.Exists(Path.Combine(d, "patch.js")));
                if (string.IsNullOrEmpty(sub))
                    throw new InvalidOperationException("다운로드한 패치 압축 파일에서 patch.js를 찾지 못했습니다.");
                patchRoot = sub;
            }

            // Git이 없는 ZIP 설치에서도 ko_patch_meta.json에 정확한 커밋 SHA가 남도록 기록
            if (!string.IsNullOrEmpty(commitSha))
            {
                string metaPath = Path.Combine(patchRoot, "ko_patch_meta.json");
                string metaJson = "{\"commit\":\"" + commitSha + "\",\"builtAt\":\"" + DateTime.UtcNow.ToString("o") + "\"}";
                File.WriteAllText(metaPath, metaJson, new UTF8Encoding(false));
            }
            return patchRoot;
        }

        public static void WaitForPidExit(int pid, int maxSeconds)
        {
            if (pid <= 0) return;
            try
            {
                using (var proc = Process.GetProcessById(pid))
                {
                    if (!proc.HasExited) proc.WaitForExit(Math.Max(1, maxSeconds) * 1000);
                }
            }
            catch { }
        }

        public static void StopRunningAntigravity()
        {
            var procs = Process.GetProcessesByName("Antigravity");
            if (procs.Length == 0) return;

            foreach (var p in procs)
            {
                try { p.CloseMainWindow(); } catch { }
            }

            DateTime graceEnd = DateTime.UtcNow.AddSeconds(2.5);
            while (DateTime.UtcNow < graceEnd && Process.GetProcessesByName("Antigravity").Length > 0)
            {
                Thread.Sleep(150);
            }

            foreach (var p in Process.GetProcessesByName("Antigravity"))
            {
                try { if (!p.HasExited) p.Kill(); } catch { }
            }

            DateTime hardEnd = DateTime.UtcNow.AddSeconds(6);
            while (DateTime.UtcNow < hardEnd && Process.GetProcessesByName("Antigravity").Length > 0)
            {
                Thread.Sleep(200);
            }
            if (Process.GetProcessesByName("Antigravity").Length > 0)
                throw new InvalidOperationException("실행 중인 Antigravity를 직접 종료한 뒤 다시 실행해 주세요.");
            // 파일 잠금 해제를 위한 짧은 안정화 대기
            Thread.Sleep(350);
        }

        public static void RunPatchScript(string appDir, string patchRoot, string commitSha, bool restore)
        {
            string patchJs = Path.Combine(patchRoot, "patch.js");
            if (!File.Exists(patchJs))
                throw new FileNotFoundException("patch.js 파일을 찾지 못했습니다.", patchJs);

            string agExe = Path.Combine(appDir, "Antigravity.exe");
            string args = "\"" + patchJs + "\"" + (restore ? " --restore" : "");

            // 1순위: Node.js 미설치 PC 대응을 위해 Antigravity 내장 Electron 런타임(ELECTRON_RUN_AS_NODE=1) 사용
            var res = ExecuteProcess(agExe, args, patchRoot, appDir, commitSha, true);
            if (res.ExitCode == 0) return;

            // 2순위: 시스템 node.exe 폴백
            var nodeRes = ExecuteProcess("node", args, patchRoot, appDir, commitSha, false);
            if (nodeRes.ExitCode == 0) return;

            string detail = !string.IsNullOrWhiteSpace(res.Output) ? res.Output : nodeRes.Output;
            throw new InvalidOperationException("패치 스크립트 실행 실패 (종료 코드 " + res.ExitCode + ")\n" + detail);
        }

        private struct ExecResult
        {
            public int ExitCode;
            public string Output;
        }

        private static ExecResult ExecuteProcess(string fileName, string args, string workDir, string appDir, string commitSha, bool electronAsNode)
        {
            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = fileName,
                    Arguments = args,
                    WorkingDirectory = workDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    StandardOutputEncoding = Encoding.UTF8,
                    StandardErrorEncoding = Encoding.UTF8
                };
                if (electronAsNode) psi.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1";
                psi.EnvironmentVariables["ANTIGRAVITY_DIR"] = appDir;
                if (!string.IsNullOrEmpty(commitSha)) psi.EnvironmentVariables["AG_KO_COMMIT_SHA"] = commitSha;

                var sb = new StringBuilder();
                var sbLock = new object();
                using (var proc = new Process { StartInfo = psi })
                {
                    proc.OutputDataReceived += (s, ev) =>
                    {
                        if (!string.IsNullOrEmpty(ev.Data))
                        {
                            lock (sbLock) sb.AppendLine(ev.Data);
                        }
                    };
                    proc.ErrorDataReceived += (s, ev) =>
                    {
                        if (!string.IsNullOrEmpty(ev.Data))
                        {
                            lock (sbLock) sb.AppendLine(ev.Data);
                        }
                    };
                    if (!proc.Start()) return new ExecResult { ExitCode = -1, Output = "프로세스를 시작하지 못했습니다." };
                    proc.BeginOutputReadLine();
                    proc.BeginErrorReadLine();
                    bool exited = proc.WaitForExit(120000);
                    if (!exited)
                    {
                        try { proc.Kill(); } catch { }
                        return new ExecResult { ExitCode = -2, Output = "패치 실행 시간이 초과되었습니다." };
                    }
                    // 비동기 출력 버퍼 플러시 대기
                    proc.WaitForExit();
                    lock (sbLock)
                    {
                        return new ExecResult { ExitCode = proc.ExitCode, Output = sb.ToString().Trim() };
                    }
                }
            }
            catch (Exception ex)
            {
                return new ExecResult { ExitCode = -1, Output = ex.Message };
            }
        }

        public static void AppendLog(string message)
        {
            try
            {
                string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
                if (string.IsNullOrEmpty(appData)) return;
                string logDir = Path.Combine(appData, "Antigravity", "logs");
                Directory.CreateDirectory(logDir);
                string logFile = Path.Combine(logDir, "ko-self-update.log");
                File.AppendAllText(logFile, "[" + DateTime.Now.ToString("s") + "] [installer] " + (message ?? "") + Environment.NewLine, new UTF8Encoding(false));
            }
            catch { }
        }

        public static void LaunchAntigravity(string appDir)
        {
            string exe = Path.Combine(appDir, "Antigravity.exe");
            if (!File.Exists(exe)) return;
            try
            {
                if (Process.GetProcessesByName("Antigravity").Length > 0) return;
                var psi = new ProcessStartInfo
                {
                    FileName = exe,
                    WorkingDirectory = appDir,
                    UseShellExecute = false
                };
                if (psi.EnvironmentVariables.ContainsKey("ELECTRON_RUN_AS_NODE"))
                    psi.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
                Process.Start(psi);
                AppendLog("Antigravity relaunched: " + exe);
                return;
            }
            catch (Exception ex)
            {
                AppendLog("Direct LaunchAntigravity failed: " + ex.Message);
            }
            try
            {
                var fallbackPsi = new ProcessStartInfo
                {
                    FileName = exe,
                    WorkingDirectory = appDir,
                    UseShellExecute = true
                };
                Process.Start(fallbackPsi);
                AppendLog("Antigravity relaunched via ShellExecute: " + exe);
            }
            catch (Exception ex2)
            {
                AppendLog("ShellExecute LaunchAntigravity failed: " + ex2.Message);
            }
        }
    }

    internal sealed class InstallerForm : Form
    {
        private readonly bool _initialRestore;
        private readonly int _waitPid;
        private readonly Label _titleLbl;
        private readonly Label _subLbl;
        private readonly Label _statusLbl;
        private readonly ProgressBar _progress;
        private readonly Label[] _stepLabels;
        private readonly Button _browseBtn;
        private System.Windows.Forms.Timer _autoCloseTimer;
        private bool _busy;
        private string _selectedAppDir;

        private static readonly string[] InstallSteps =
        {
            "Antigravity 설치 폴더 확인",
            "최신 한글 패치 다운로드",
            "실행 중인 Antigravity 종료",
            "한글 패치 자동 적용",
            "Antigravity 다시 실행"
        };

        private static readonly string[] RestoreSteps =
        {
            "Antigravity 설치 폴더 확인",
            "복구 스크립트 준비",
            "실행 중인 Antigravity 종료",
            "원본 파일로 복구",
            "Antigravity 다시 실행"
        };

        public InstallerForm(bool restoreMode, string initialAppDir, int waitPid)
        {
            _initialRestore = restoreMode;
            _waitPid = waitPid;
            if (InstallerCore.IsValidAntigravityDir(initialAppDir)) _selectedAppDir = initialAppDir;
            Text = "Antigravity 한글 패치 설치 마법사";
            ClientSize = new Size(460, 308);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(13, 16, 23);
            ForeColor = Color.FromArgb(241, 245, 249);
            Font = new Font("Malgun Gothic", 9.5f, FontStyle.Regular);

            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch { }

            _titleLbl = new Label
            {
                Text = restoreMode ? "Antigravity 원본 복구" : "Antigravity 한글 패치 자동 설치",
                Font = new Font("Malgun Gothic", 13.5f, FontStyle.Bold),
                ForeColor = Color.FromArgb(248, 250, 252),
                AutoSize = true,
                Location = new Point(24, 20)
            };

            _subLbl = new Label
            {
                Text = "실행만으로 Git·Node.js 없이 최신 패치를 자동으로 적용합니다.",
                Font = new Font("Malgun Gothic", 8.8f),
                ForeColor = Color.FromArgb(148, 163, 184),
                AutoSize = true,
                Location = new Point(25, 50)
            };

            _stepLabels = new Label[5];
            string[] names = restoreMode ? RestoreSteps : InstallSteps;
            for (int i = 0; i < 5; i++)
            {
                var lbl = new Label
                {
                    Text = "○  " + names[i],
                    Font = new Font("Malgun Gothic", 9.5f),
                    ForeColor = Color.FromArgb(148, 163, 184),
                    AutoSize = false,
                    Size = new Size(412, 26),
                    Location = new Point(26, 86 + i * 28)
                };
                _stepLabels[i] = lbl;
                Controls.Add(lbl);
            }

            _progress = new ProgressBar
            {
                Location = new Point(24, 238),
                Size = new Size(412, 12),
                Minimum = 0,
                Maximum = 100,
                Value = 0,
                Style = ProgressBarStyle.Continuous
            };

            _statusLbl = new Label
            {
                Text = "준비 중...",
                Font = new Font("Malgun Gothic", 8.8f),
                ForeColor = Color.FromArgb(203, 213, 225),
                AutoSize = false,
                Size = new Size(412, 36),
                Location = new Point(24, 258)
            };

            _browseBtn = MakeButton("폴더 선택", new Point(24, 304), new Size(105, 32), Color.FromArgb(37, 99, 235));
            _browseBtn.Visible = false;
            _browseBtn.Click += (s, e) => OnPickFolder();

            Controls.AddRange(new Control[] { _titleLbl, _subLbl, _progress, _statusLbl, _browseBtn });

            FormClosing += (s, e) =>
            {
                if (_busy)
                {
                    e.Cancel = true;
                    return;
                }
                if (_autoCloseTimer != null)
                {
                    _autoCloseTimer.Stop();
                    _autoCloseTimer.Dispose();
                    _autoCloseTimer = null;
                }
            };
            Shown += (s, e) => StartWorkflow(_initialRestore);
        }

        private static Button MakeButton(string text, Point loc, Size size, Color bg)
        {
            var b = new Button
            {
                Text = text,
                Location = loc,
                Size = size,
                FlatStyle = FlatStyle.Flat,
                BackColor = bg,
                ForeColor = Color.White,
                Cursor = Cursors.Hand
            };
            b.FlatAppearance.BorderSize = 0;
            return b;
        }

        private void SafeUi(Action action)
        {
            if (IsDisposed || !IsHandleCreated) return;
            try
            {
                if (InvokeRequired) BeginInvoke(new Action(() => { if (!IsDisposed) action(); }));
                else action();
            }
            catch { }
        }

        private void SetStep(int index, string state, string[] stepNames)
        {
            SafeUi(() =>
            {
                if (index < 0 || index >= _stepLabels.Length) return;
                string prefix = state == "done" ? "✓  " : state == "active" ? "●  " : state == "fail" ? "✕  " : "○  ";
                Color color = state == "done" ? Color.FromArgb(134, 239, 172)
                            : state == "active" ? Color.FromArgb(96, 165, 250)
                            : state == "fail" ? Color.FromArgb(248, 113, 113)
                            : Color.FromArgb(148, 163, 184);
                _stepLabels[index].Text = prefix + stepNames[index];
                _stepLabels[index].ForeColor = color;
            });
        }

        private void SetProgress(int? value, string status)
        {
            SafeUi(() =>
            {
                if (value.HasValue) _progress.Value = Math.Max(0, Math.Min(100, value.Value));
                _statusLbl.Text = status ?? "";
            });
        }

        private void OnPickFolder()
        {
            using (var dlg = new FolderBrowserDialog())
            {
                dlg.Description = "Antigravity.exe가 있는 설치 폴더를 선택해 주세요.";
                if (dlg.ShowDialog(this) == DialogResult.OK)
                {
                    if (InstallerCore.IsValidAntigravityDir(dlg.SelectedPath))
                    {
                        _selectedAppDir = dlg.SelectedPath;
                        _browseBtn.Visible = false;
                        ClientSize = new Size(460, 308);
                        StartWorkflow(_initialRestore);
                    }
                    else
                    {
                        MessageBox.Show(this,
                            "선택한 폴더에서 Antigravity.exe 또는 resources\\app.asar를 찾지 못했습니다.",
                            "폴더 확인", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    }
                }
            }
        }

        private void StartWorkflow(bool restore)
        {
            if (_busy) return;
            _busy = true;
            if (_autoCloseTimer != null)
            {
                _autoCloseTimer.Stop();
                _autoCloseTimer.Dispose();
                _autoCloseTimer = null;
            }
            string[] names = restore ? RestoreSteps : InstallSteps;
            _titleLbl.Text = restore ? "Antigravity 원본 복구" : "Antigravity 한글 패치 자동 설치";
            _browseBtn.Visible = false;
            ClientSize = new Size(460, 308);
            for (int i = 0; i < 5; i++) SetStep(i, "pending", names);

            Task.Run(() => RunWorkflowAsync(restore, names));
        }

        private void ScheduleAutoClose()
        {
            if (IsDisposed) return;
            if (_autoCloseTimer != null)
            {
                _autoCloseTimer.Stop();
                _autoCloseTimer.Dispose();
            }
            _autoCloseTimer = new System.Windows.Forms.Timer { Interval = 1200 };
            _autoCloseTimer.Tick += (s, e) =>
            {
                if (_autoCloseTimer != null)
                {
                    _autoCloseTimer.Stop();
                    _autoCloseTimer.Dispose();
                    _autoCloseTimer = null;
                }
                if (!IsDisposed) Close();
            };
            _autoCloseTimer.Start();
        }

        private void RunWorkflowAsync(bool restore, string[] names)
        {
            string tempRoot = null;
            int currentStep = 0;
            bool succeeded = false;
            bool stoppedApp = false;
            InstallerCore.AppendLog("Installer workflow started (restore=" + restore + ", waitPid=" + _waitPid + ").");
            try
            {
                // 1단계: 설치 폴더 탐색
                currentStep = 0;
                SetStep(0, "active", names);
                SetProgress(10, "Antigravity 설치 위치를 찾고 있습니다...");
                string appDir = !string.IsNullOrEmpty(_selectedAppDir)
                    ? _selectedAppDir
                    : InstallerCore.DetectAntigravityDir();

                if (string.IsNullOrEmpty(appDir))
                {
                    SetStep(0, "fail", names);
                    SetProgress(10, "Antigravity 설치 폴더를 자동으로 찾지 못했습니다. 아래 [폴더 선택]을 눌러 주세요.");
                    SafeUi(() =>
                    {
                        ClientSize = new Size(460, 350);
                        _browseBtn.Visible = true;
                        _busy = false;
                    });
                    return;
                }
                _selectedAppDir = appDir;
                SetStep(0, "done", names);

                // 2단계: 패치 파일 준비 (복구 시 기존 ko-patch 우선 사용, 없으면 다운로드)
                currentStep = 1;
                SetStep(1, "active", names);
                string patchRoot = null;
                string sha = "";
                if (restore && File.Exists(Path.Combine(appDir, "ko-patch", "patch.js")))
                {
                    patchRoot = Path.Combine(appDir, "ko-patch");
                    SetProgress(35, "기존 설치된 복구 스크립트를 사용합니다.");
                }
                else
                {
                    SetProgress(25, "GitHub에서 최신 패치 버전을 확인하고 있습니다...");
                    sha = InstallerCore.FetchLatestCommitSha();
                    string shortSha = sha.Length >= 7 ? sha.Substring(0, 7) : "최신";
                    SetProgress(35, "최신 패치(" + shortSha + ")를 내려받아 압축을 풀고 있습니다...");
                    tempRoot = InstallerCore.CreateTempDir();
                    patchRoot = InstallerCore.DownloadAndExtractPatch(tempRoot, sha);
                }
                SetStep(1, "done", names);

                // 3단계: 실행 중인 Antigravity 종료 (--wait-pid가 있으면 먼저 정상 종료 대기)
                currentStep = 2;
                SetStep(2, "active", names);
                SetProgress(55, "실행 중인 Antigravity를 안전하게 종료하고 있습니다...");
                stoppedApp = true;
                if (_waitPid > 0) InstallerCore.WaitForPidExit(_waitPid, 6);
                InstallerCore.StopRunningAntigravity();
                SetStep(2, "done", names);

                // 4단계: 패치 적용 / 복구
                currentStep = 3;
                SetStep(3, "active", names);
                SetProgress(75, restore ? "원본 app.asar로 복구하고 있습니다..." : "한글 패치를 적용하고 있습니다...");
                InstallerCore.RunPatchScript(appDir, patchRoot, sha, restore);
                SetStep(3, "done", names);

                // 5단계: 재실행
                currentStep = 4;
                SetStep(4, "active", names);
                SetProgress(92, "Antigravity를 다시 실행하고 있습니다...");
                InstallerCore.LaunchAntigravity(appDir);
                SetStep(4, "done", names);

                string doneMsg = restore
                    ? "원본 복구가 완료되었습니다!"
                    : ("설치가 완료되었습니다!" + (sha.Length >= 7 ? " (버전 " + sha.Substring(0, 7) + ")" : ""));
                SetProgress(100, doneMsg);
                InstallerCore.AppendLog("Installer workflow succeeded: " + doneMsg);
                succeeded = true;
            }
            catch (Exception ex)
            {
                InstallerCore.AppendLog("Installer workflow error at step " + currentStep + ": " + ex.Message);
                SetStep(currentStep, "fail", names);
                SetProgress(null, "오류: " + ex.Message.Split('\n')[0]);
                SafeUi(() =>
                {
                    MessageBox.Show(this, ex.Message, "설치 오류", MessageBoxButtons.OK, MessageBoxIcon.Error);
                });
            }
            finally
            {
                // 자가 업데이트 또는 앱 종료 이후 단계에서 실패하더라도 Antigravity가 꺼진 채 끝나지 않도록 재실행 보장
                if (!succeeded && (stoppedApp || _waitPid > 0) && !string.IsNullOrEmpty(_selectedAppDir))
                {
                    InstallerCore.LaunchAntigravity(_selectedAppDir);
                }
                InstallerCore.SafeDeleteDir(tempRoot);
                SafeUi(() =>
                {
                    _busy = false;
                    if (succeeded) ScheduleAutoClose();
                });
            }
        }
    }
}
