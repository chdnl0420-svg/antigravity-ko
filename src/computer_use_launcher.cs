using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;

[assembly: AssemblyTitle("안티그래비티 컴퓨터 사용")]
[assembly: AssemblyDescription("안티그래비티 컴퓨터 사용")]
[assembly: AssemblyProduct("안티그래비티 컴퓨터 사용")]
[assembly: AssemblyCompany("Antigravity")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

internal static class Program
{
    private static string Quote(string s)
    {
        return "\"" + (s ?? "").Replace("\"", "\\\"") + "\"";
    }

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string workerScript = (args != null && args.Length >= 1 && !string.IsNullOrWhiteSpace(args[0]))
                ? args[0]
                : Path.Combine(baseDir, "computer_use_worker.ps1");
            string stateDir = (args != null && args.Length >= 2 && !string.IsNullOrWhiteSpace(args[1]))
                ? args[1]
                : Path.GetDirectoryName(workerScript);

            if (!File.Exists(workerScript)) return 2;

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = "powershell.exe";
            psi.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File " + Quote(workerScript) + " -StateDir " + Quote(stateDir);
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.WindowStyle = ProcessWindowStyle.Hidden;

            Process.Start(psi);
            return 0;
        }
        catch
        {
            return 1;
        }
    }
}
