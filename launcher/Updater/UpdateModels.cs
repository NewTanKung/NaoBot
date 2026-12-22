using System.IO;
using System.Text.Json;

namespace NaoBotLauncher.Updater;

public sealed record ReleaseManifest(
    string Version,
    string Tag,
    string PublishedAt,
    string Notes,
    string PackageFile,
    string PackageSha256,
    long PackageSizeBytes,
    string BotLockSha256,
    string VoiceDepsSha256,
    string MinUpdaterVersion = "2.0.0");

public sealed record UpdateCheckResult(
    bool UpdateAvailable,
    string CurrentVersion,
    ReleaseManifest? Manifest,
    string? PackageDownloadUrl,
    string? Error);

public sealed record RollbackNotice(
    string FailedVersion,
    string RestoredVersion,
    string Reason,
    DateTimeOffset OccurredAtUtc);

public sealed record SwarmUpdateTriggerRequest(
    ReleaseManifest Manifest,
    bool DownloadFromPrimary = true);

public sealed record SwarmUpdateTriggerResponse(
    bool Accepted,
    string Message);

public static class SemVerComparer
{
    public static int Compare(string? a, string? b)
    {
        var pa = Parse(a);
        var pb = Parse(b);

        int c = pa.Major.CompareTo(pb.Major);
        if (c != 0) return c;
        c = pa.Minor.CompareTo(pb.Minor);
        if (c != 0) return c;
        c = pa.Patch.CompareTo(pb.Patch);
        if (c != 0) return c;

        // Release > Prerelease of same core version
        bool aPre = !string.IsNullOrEmpty(pa.Prerelease);
        bool bPre = !string.IsNullOrEmpty(pb.Prerelease);
        if (!aPre && !bPre) return 0;
        if (!aPre) return 1;
        if (!bPre) return -1;

        var aParts = pa.Prerelease!.Split('.');
        var bParts = pb.Prerelease!.Split('.');
        int len = Math.Max(aParts.Length, bParts.Length);
        for (int i = 0; i < len; i++)
        {
            if (i >= aParts.Length) return -1;
            if (i >= bParts.Length) return 1;
            bool aNum = int.TryParse(aParts[i], out var ai);
            bool bNum = int.TryParse(bParts[i], out var bi);
            if (aNum && bNum)
            {
                c = ai.CompareTo(bi);
                if (c != 0) return c;
            }
            else
            {
                c = string.CompareOrdinal(aParts[i], bParts[i]);
                if (c != 0) return c;
            }
        }
        return 0;
    }

    private static (int Major, int Minor, int Patch, string? Prerelease) Parse(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return (0, 0, 0, null);
        var s = raw.Trim().TrimStart('v', 'V');
        string? pre = null;
        int dash = s.IndexOf('-');
        if (dash >= 0)
        {
            pre = s[(dash + 1)..];
            s = s[..dash];
        }
        int plus = s.IndexOf('+');
        if (plus >= 0) s = s[..plus];

        var parts = s.Split('.');
        int major = parts.Length > 0 && int.TryParse(parts[0], out var m0) ? m0 : 0;
        int minor = parts.Length > 1 && int.TryParse(parts[1], out var m1) ? m1 : 0;
        int patch = parts.Length > 2 && int.TryParse(parts[2], out var m2) ? m2 : 0;
        return (major, minor, patch, pre);
    }
}

public static class VersionReader
{
    public static string ReadInstalledVersion(string projectRoot)
    {
        try
        {
            var path = Path.Combine(projectRoot, "version.json");
            if (File.Exists(path))
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(path));
                if (doc.RootElement.TryGetProperty("version", out var v) && v.ValueKind == JsonValueKind.String)
                {
                    var s = v.GetString();
                    if (!string.IsNullOrWhiteSpace(s)) return s.Trim().TrimStart('v', 'V');
                }
            }
        }
        catch { }

        var asmVer = System.Reflection.Assembly.GetExecutingAssembly().GetName().Version;
        return asmVer is not null ? $"{asmVer.Major}.{asmVer.Minor}.{Math.Max(0, asmVer.Build)}" : "2.0.0";
    }
}
