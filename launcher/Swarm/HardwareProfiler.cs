using System.Diagnostics;
using System.Globalization;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace NaoBotLauncher.Swarm;

public static partial class HardwareProfiler
{
    public sealed record NvidiaGpuReading(
        string Name,
        double TotalGb,
        double FreeGb,
        int UtilizationPct);

    public static NvidiaGpuReading? ParseNvidiaSmiOutput(string output)
    {
        if (string.IsNullOrWhiteSpace(output)) return null;
        NvidiaGpuReading? best = null;

        foreach (var rawLine in output.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries))
        {
            var parts = rawLine.Split(',');
            if (parts.Length < 3) continue;

            var name = parts[0].Trim();
            if (string.IsNullOrWhiteSpace(name)) continue;

            if (!double.TryParse(parts[1].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var totalMb))
                continue;
            if (!double.TryParse(parts[2].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var freeMb))
                freeMb = 0;

            int util = 0;
            if (parts.Length >= 4 && int.TryParse(parts[3].Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var u))
                util = Math.Clamp(u, 0, 100);

            var reading = new NvidiaGpuReading(
                Name: name,
                TotalGb: Math.Round(totalMb / 1024.0, 2),
                FreeGb: Math.Round(freeMb / 1024.0, 2),
                UtilizationPct: util);

            if (best is null || reading.TotalGb > best.TotalGb)
            {
                best = reading;
            }
        }
        return best;
    }

    public static int CalculateRawHardwareScore(HardwareProfile profile)
    {
        int score = 0;
        if (profile.HasNvidiaGpu)
        {
            score += 300;
            score += GpuGenerationBonus(profile.GpuName);
            score += (int)Math.Round(profile.GpuVramTotalGb * 50.0);
        }

        score += Math.Min((int)Math.Round(profile.SystemRamTotalGb * 4.0), 256);
        score += Math.Min(profile.CpuCores * 5, 160);
        return score;
    }

    public static int CalculatePowerScore(
        HardwareProfile profile,
        bool ollamaOnline,
        bool voiceOnline,
        string rolePreference,
        int priorityBonus)
    {
        if (string.Equals(rolePreference, "WorkerOnly", StringComparison.OrdinalIgnoreCase))
        {
            return -1;
        }

        int score = CalculateRawHardwareScore(profile);
        if (ollamaOnline) score += 100;
        if (voiceOnline) score += 25;
        if (string.Equals(rolePreference, "PreferPrimary", StringComparison.OrdinalIgnoreCase))
        {
            score += 500;
        }
        score += Math.Clamp(priorityBonus, -500, 2000);
        return Math.Max(0, score);
    }

    public static int CompareLeaderPriority(SwarmNodeInfo a, SwarmNodeInfo b)
    {
        int byScore = b.EffectiveScore.CompareTo(a.EffectiveScore);
        if (byScore != 0) return byScore;
        return string.CompareOrdinal(a.NodeId, b.NodeId);
    }

    public static async Task<HardwareProfile> ProbeAsync(
        HttpClient http,
        string ollamaHost,
        string voiceServiceUrl,
        CancellationToken ct = default)
    {
        var gpu = await ProbeNvidiaSmiAsync(ct).ConfigureAwait(false);
        var (ramTotalGb, ramFreeGb) = GetSystemMemoryGb();
        var models = await ProbeOllamaModelsAsync(http, ollamaHost, ct).ConfigureAwait(false);

        if (gpu is null)
        {
            gpu = await ProbeVoiceVramFallbackAsync(http, voiceServiceUrl, ct).ConfigureAwait(false);
        }

        return new HardwareProfile(
            GpuName: gpu?.Name ?? "CPU Only",
            GpuVramTotalGb: gpu?.TotalGb ?? 0,
            GpuVramFreeGb: gpu?.FreeGb ?? 0,
            GpuUtilizationPct: gpu?.UtilizationPct ?? 0,
            HasNvidiaGpu: gpu is not null,
            SystemRamTotalGb: ramTotalGb,
            SystemRamFreeGb: ramFreeGb,
            CpuCores: Environment.ProcessorCount,
            InstalledOllamaModels: models);
    }

    private static int GpuGenerationBonus(string gpuName)
    {
        if (Rtx50Regex().IsMatch(gpuName)) return 150;
        if (Rtx40Regex().IsMatch(gpuName)) return 120;
        if (Rtx30Regex().IsMatch(gpuName)) return 80;
        return 40;
    }

    private static async Task<NvidiaGpuReading?> ProbeNvidiaSmiAsync(CancellationToken ct)
    {
        try
        {
            var psi = new ProcessStartInfo("nvidia-smi", "--query-gpu=name,memory.total,memory.free,utilization.gpu --format=csv,noheader,nounits")
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            using var proc = Process.Start(psi);
            if (proc is null) return null;

            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(TimeSpan.FromMilliseconds(2500));

            var output = await proc.StandardOutput.ReadToEndAsync(timeoutCts.Token).ConfigureAwait(false);
            await proc.WaitForExitAsync(timeoutCts.Token).ConfigureAwait(false);
            return proc.ExitCode == 0 ? ParseNvidiaSmiOutput(output) : null;
        }
        catch
        {
            return null;
        }
    }

    private static async Task<List<string>> ProbeOllamaModelsAsync(HttpClient http, string ollamaHost, CancellationToken ct)
    {
        var list = new List<string>();
        try
        {
            using var resp = await http.GetAsync($"{ollamaHost.TrimEnd('/')}/api/tags", ct).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode) return list;
            await using var stream = await resp.Content.ReadAsStreamAsync(ct).ConfigureAwait(false);
            using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: ct).ConfigureAwait(false);
            if (doc.RootElement.TryGetProperty("models", out var models) && models.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in models.EnumerateArray())
                {
                    if (item.TryGetProperty("name", out var nameProp))
                    {
                        var name = nameProp.GetString();
                        if (!string.IsNullOrWhiteSpace(name)) list.Add(name);
                    }
                }
            }
        }
        catch
        {
            // Ollama may be stopped.
        }
        return list;
    }

    private static async Task<NvidiaGpuReading?> ProbeVoiceVramFallbackAsync(HttpClient http, string voiceUrl, CancellationToken ct)
    {
        try
        {
            using var resp = await http.GetAsync($"{voiceUrl.TrimEnd('/')}/health", ct).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode) return null;
            await using var stream = await resp.Content.ReadAsStreamAsync(ct).ConfigureAwait(false);
            using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: ct).ConfigureAwait(false);
            if (doc.RootElement.TryGetProperty("vram", out var vram) && vram.ValueKind == JsonValueKind.Object)
            {
                var dev = vram.TryGetProperty("device", out var d) ? d.GetString() : null;
                var total = vram.TryGetProperty("total_gb", out var t) && t.TryGetDouble(out var tv) ? tv : 0;
                var free = vram.TryGetProperty("free_gb", out var f) && f.TryGetDouble(out var fv) ? fv : 0;
                if (!string.IsNullOrWhiteSpace(dev) && total > 0)
                {
                    return new NvidiaGpuReading(dev, total, free, 0);
                }
            }
        }
        catch
        {
            // Ignore.
        }
        return null;
    }

    private static (double TotalGb, double FreeGb) GetSystemMemoryGb()
    {
        try
        {
            var mem = new MEMORYSTATUSEX { dwLength = (uint)Marshal.SizeOf<MEMORYSTATUSEX>() };
            if (GlobalMemoryStatusEx(ref mem))
            {
                return (
                    Math.Round(mem.ullTotalPhys / (1024.0 * 1024.0 * 1024.0), 1),
                    Math.Round(mem.ullAvailPhys / (1024.0 * 1024.0 * 1024.0), 1));
            }
        }
        catch
        {
            // Fallback below.
        }
        return (16.0, 8.0);
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
    private struct MEMORYSTATUSEX
    {
        public uint dwLength;
        public uint dwMemoryLoad;
        public ulong ullTotalPhys;
        public ulong ullAvailPhys;
        public ulong ullTotalPageFile;
        public ulong ullAvailPageFile;
        public ulong ullTotalVirtual;
        public ulong ullAvailVirtual;
        public ulong ullAvailExtendedVirtual;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX lpBuffer);

    [GeneratedRegex(@"RTX\s*50\d{2}", RegexOptions.IgnoreCase)]
    private static partial Regex Rtx50Regex();

    [GeneratedRegex(@"RTX\s*40\d{2}", RegexOptions.IgnoreCase)]
    private static partial Regex Rtx40Regex();

    [GeneratedRegex(@"RTX\s*30\d{2}", RegexOptions.IgnoreCase)]
    private static partial Regex Rtx30Regex();
}
