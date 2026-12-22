using System.IO;
using System.IO.Compression;
using System.Reflection;

namespace NaoBotSetup.Core;

public static class PayloadExtractor
{
    public const string EmbeddedResourceName = "NaoBotSetup.payload.zip";

    public static Stream? OpenEmbeddedPayload() =>
        Assembly.GetExecutingAssembly().GetManifestResourceStream(EmbeddedResourceName);

    public static bool HasEmbeddedPayload() =>
        Assembly.GetExecutingAssembly().GetManifestResourceInfo(EmbeddedResourceName) is not null;

    public static async Task<int> ExtractZipToDirectoryAsync(
        Stream zipStream,
        string targetDir,
        bool preserveExistingUserData,
        Action<string>? log = null,
        CancellationToken ct = default)
    {
        Directory.CreateDirectory(targetDir);
        var rootFull = Path.GetFullPath(targetDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        int extractedCount = 0;

        using var archive = new ZipArchive(zipStream, ZipArchiveMode.Read, leaveOpen: true);
        foreach (var entry in archive.Entries)
        {
            ct.ThrowIfCancellationRequested();
            if (string.IsNullOrEmpty(entry.Name)) continue; // Skip directory entries

            var normalized = entry.FullName.Replace('\\', '/').TrimStart('/');
            if (normalized.Contains(':') || normalized.Split('/').Any(s => s is "." or ".."))
            {
                throw new InvalidDataException($"Unsafe entry path in payload: {entry.FullName}");
            }

            var destPath = Path.GetFullPath(Path.Combine(targetDir, normalized.Replace('/', Path.DirectorySeparatorChar)));
            if (!destPath.StartsWith(rootFull, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidDataException($"Zip Slip blocked: {entry.FullName}");
            }

            if (preserveExistingUserData && File.Exists(destPath) && IsUserDataPath(normalized))
            {
                log?.Invoke($"คงไฟล์ผู้ใช้เดิมไว้: {normalized}");
                continue;
            }

            var parent = Path.GetDirectoryName(destPath);
            if (!string.IsNullOrEmpty(parent))
            {
                Directory.CreateDirectory(parent);
            }

            await using var src = entry.Open();
            await using var dst = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.None);
            await src.CopyToAsync(dst, ct).ConfigureAwait(false);
            extractedCount++;
        }

        return extractedCount;
    }

    public static bool IsUserDataPath(string normalizedRelativePath)
    {
        var p = normalizedRelativePath.Replace('\\', '/').TrimStart('/');
        if (string.Equals(p, ".env", StringComparison.OrdinalIgnoreCase)) return true;
        if (p.StartsWith("data/", StringComparison.OrdinalIgnoreCase)) return true;
        if (p.StartsWith("config/", StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }
}
