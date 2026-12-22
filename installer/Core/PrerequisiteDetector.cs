using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;

namespace NaoBotSetup.Core;

public sealed record PrerequisiteStatus(
    string Id,
    string DisplayName,
    string WingetId,
    bool Installed,
    string VersionOrNote,
    bool Optional = false);

public static partial class PrerequisiteDetector
{
    public static int ParseMajorVersion(string? output)
    {
        if (string.IsNullOrWhiteSpace(output)) return 0;
        var match = VersionRegex().Match(output);
        if (match.Success && int.TryParse(match.Groups[1].Value, out var major))
        {
            return major;
        }
        return 0;
    }

    public static async Task<IReadOnlyList<PrerequisiteStatus>> CheckAllAsync(CancellationToken ct = default)
    {
        var results = new List<PrerequisiteStatus>();

        // 1. Node.js >= 20
        var nodeOut = await RunVersionCommandAsync("node", "-v", ct).ConfigureAwait(false);
        var nodeMajor = ParseMajorVersion(nodeOut);
        results.Add(new PrerequisiteStatus(
            "node",
            "Node.js (LTS v20+)",
            "OpenJS.NodeJS.LTS",
            nodeMajor >= 20,
            nodeOut is not null ? $"{nodeOut.Trim()}" : "ยังไม่ติดตั้ง"));

        // 2. uv (manages Python 3.11)
        var uvOut = await RunVersionCommandAsync("uv", "--version", ct).ConfigureAwait(false);
        results.Add(new PrerequisiteStatus(
            "uv",
            "uv (Python 3.11 Manager)",
            "astral-sh.uv",
            !string.IsNullOrWhiteSpace(uvOut),
            uvOut is not null ? uvOut.Trim() : "ยังไม่ติดตั้ง"));

        // 3. ffmpeg
        var ffOut = await RunVersionCommandAsync("ffmpeg", "-version", ct).ConfigureAwait(false);
        var ffLine = ffOut?.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
        results.Add(new PrerequisiteStatus(
            "ffmpeg",
            "ffmpeg (ระบบเสียง/เพลง)",
            "Gyan.FFmpeg",
            !string.IsNullOrWhiteSpace(ffLine),
            ffLine is not null ? (ffLine.Length > 42 ? ffLine[..42] + "..." : ffLine) : "ยังไม่ติดตั้ง"));

        // 4. Ollama
        var ollamaExe = ResolveOllamaPath();
        var ollamaOut = ollamaExe is not null
            ? await RunVersionCommandAsync(ollamaExe, "--version", ct).ConfigureAwait(false)
            : null;
        results.Add(new PrerequisiteStatus(
            "ollama",
            "Ollama (Local LLM Engine)",
            "Ollama.Ollama",
            ollamaExe is not null,
            ollamaOut is not null ? ollamaOut.Trim() : (ollamaExe is not null ? "ติดตั้งแล้ว" : "ยังไม่ติดตั้ง")));

        // 5. NVIDIA GPU (informational / optional)
        var gpuOut = await RunVersionCommandAsync("nvidia-smi", "--query-gpu=name,memory.total --format=csv,noheader", ct).ConfigureAwait(false);
        var gpuLine = gpuOut?.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
        results.Add(new PrerequisiteStatus(
            "gpu",
            "NVIDIA GPU (แนะนำ 12GB+)",
            string.Empty,
            !string.IsNullOrWhiteSpace(gpuLine),
            gpuLine is not null ? gpuLine.Trim() : "ไม่พบ NVIDIA GPU (รันโหมด CPU/Worker ได้)",
            Optional: true));

        return results;
    }

    public static async Task<bool> HasWingetAsync(CancellationToken ct = default)
    {
        var outStr = await RunVersionCommandAsync("winget", "--version", ct).ConfigureAwait(false);
        return !string.IsNullOrWhiteSpace(outStr);
    }

    public static async Task<bool> InstallViaWingetAsync(
        string wingetId,
        Action<string> log,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(wingetId)) return false;
        log($"กำลังติดตั้ง {wingetId} ผ่าน winget...");
        var psi = new ProcessStartInfo("winget", $"install --id {wingetId} -e --accept-package-agreements --accept-source-agreements --silent")
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        try
        {
            using var proc = new Process { StartInfo = psi };
            proc.OutputDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) log(e.Data); };
            proc.ErrorDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) log(e.Data); };
            if (!proc.Start()) return false;
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();
            await proc.WaitForExitAsync(ct).ConfigureAwait(false);
            RefreshProcessPathFromRegistry();
            return proc.ExitCode == 0;
        }
        catch (Exception ex)
        {
            log($"ติดตั้ง {wingetId} ล้มเหลว: {ex.Message}");
            return false;
        }
    }

    public static void RefreshProcessPathFromRegistry()
    {
        try
        {
            var machinePath = Environment.GetEnvironmentVariable("PATH", EnvironmentVariableTarget.Machine) ?? "";
            var userPath = Environment.GetEnvironmentVariable("PATH", EnvironmentVariableTarget.User) ?? "";
            var merged = $"{machinePath};{userPath}";
            if (!string.IsNullOrWhiteSpace(merged))
            {
                Environment.SetEnvironmentVariable("PATH", merged, EnvironmentVariableTarget.Process);
            }
        }
        catch
        {
            // Ignore.
        }
    }

    public static string? ResolveOllamaPath()
    {
        var localApp = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Programs", "Ollama", "ollama.exe");
        if (File.Exists(localApp)) return localApp;

        var pathEnv = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
        foreach (var dir in pathEnv.Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            try
            {
                var candidate = Path.Combine(dir.Trim(), "ollama.exe");
                if (File.Exists(candidate)) return candidate;
            }
            catch { }
        }
        return null;
    }

    private static async Task<string?> RunVersionCommandAsync(string fileName, string args, CancellationToken ct)
    {
        try
        {
            var psi = new ProcessStartInfo(fileName, args)
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            using var proc = Process.Start(psi);
            if (proc is null) return null;

            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(TimeSpan.FromSeconds(5));
            var stdout = await proc.StandardOutput.ReadToEndAsync(cts.Token).ConfigureAwait(false);
            await proc.WaitForExitAsync(cts.Token).ConfigureAwait(false);
            return proc.ExitCode == 0 ? stdout : null;
        }
        catch
        {
            return null;
        }
    }

    [GeneratedRegex(@"v?(\d+)\.\d+")]
    private static partial Regex VersionRegex();
}
