using System.IO;
using System.Text;
using NaoBotUpdater.Core;

string? installDir = null;
string? zipPath = null;
string? manifestPath = null;
int launcherPid = 0;
string relaunchArgs = "";
int healthTimeout = 25;

for (int i = 0; i < args.Length; i++)
{
    switch (args[i].ToLowerInvariant())
    {
        case "--install-dir" when i + 1 < args.Length: installDir = args[++i]; break;
        case "--zip" when i + 1 < args.Length: zipPath = args[++i]; break;
        case "--manifest" when i + 1 < args.Length: manifestPath = args[++i]; break;
        case "--launcher-pid" when i + 1 < args.Length: int.TryParse(args[++i], out launcherPid); break;
        case "--relaunch-args" when i + 1 < args.Length: relaunchArgs = args[++i]; break;
        case "--health-timeout" when i + 1 < args.Length: int.TryParse(args[++i], out healthTimeout); break;
    }
}

if (string.IsNullOrWhiteSpace(installDir) || string.IsNullOrWhiteSpace(zipPath) || string.IsNullOrWhiteSpace(manifestPath))
{
    Console.Error.WriteLine("Usage: NaoBotUpdater --install-dir <dir> --zip <zip> --manifest <manifest.json> [--launcher-pid <pid>] [--relaunch-args <args>] [--health-timeout <sec>]");
    return 2;
}

var logDir = Path.Combine(installDir, "data", "runtime", "launcher-logs");
Directory.CreateDirectory(logDir);
var logFile = Path.Combine(logDir, $"updater-{DateTime.Now:yyyy-MM-dd}.log");
var logLock = new object();

void Log(string msg)
{
    var line = $"[{DateTime.Now:HH:mm:ss}] [Updater] {msg}";
    Console.WriteLine(line);
    lock (logLock)
    {
        try { File.AppendAllText(logFile, line + Environment.NewLine, Encoding.UTF8); } catch { }
    }
}

Log($"เริ่มต้นอัปเดต (InstallDir: {installDir}, LauncherPid: {launcherPid})");
var options = new UpdaterOptions(
    InstallDir: installDir,
    ZipPath: zipPath,
    ManifestPath: manifestPath,
    LauncherPid: launcherPid,
    RelaunchArgs: relaunchArgs,
    HealthTimeoutSeconds: Math.Clamp(healthTimeout, 5, 120));

try
{
    bool ok = await UpdaterEngine.ApplyUpdateAsync(options, Log);
    Log(ok ? "กระบวนการอัปเดตเสร็จสมบูรณ์" : "อัปเดตไม่สำเร็จ — ดำเนินการ Rollback แล้ว");
    return ok ? 0 : 1;
}
catch (Exception ex)
{
    Log($"[FATAL] {ex}");
    return 1;
}
