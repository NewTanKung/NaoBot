using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace NaoBotLauncher.Swarm;

public sealed record SyncManifestFile(string RelativePath, string Sha256, long SizeBytes);

public sealed record SyncManifest(
    string StateVersion,
    DateTimeOffset CreatedAtUtc,
    List<SyncManifestFile> Files);

public sealed record SyncBundleResult(
    byte[] ZipBytes,
    string StateVersion,
    int FileCount);

public static class SwarmStateSync
{
    public const long MaxBundleBytes = 50L * 1024 * 1024;
    private const string ManifestEntryName = "manifest.json";

    private static readonly string[] SingleFiles =
    [
        "config/persona.md",
        "config/voice.md",
        "config/mcp-servers.json"
    ];

    public static async Task<SyncBundleResult> BuildBundleAsync(
        string projectRoot,
        Func<Task<string?>>? requestBotSnapshotAsync = null,
        CancellationToken ct = default)
    {
        string? tempSnapshotPath = null;
        try
        {
            var filesToPack = new List<(string RelativePath, string FullPath)>();

            if (requestBotSnapshotAsync is not null)
            {
                try
                {
                    tempSnapshotPath = await requestBotSnapshotAsync().ConfigureAwait(false);
                }
                catch
                {
                    tempSnapshotPath = null;
                }
            }

            if (!string.IsNullOrWhiteSpace(tempSnapshotPath) && File.Exists(tempSnapshotPath))
            {
                filesToPack.Add(("data/naobot.db", tempSnapshotPath));
            }
            else
            {
                var dbPath = Path.Combine(projectRoot, "data", "naobot.db");
                if (File.Exists(dbPath))
                {
                    filesToPack.Add(("data/naobot.db", dbPath));
                }
            }

            foreach (var rel in SingleFiles)
            {
                var full = Path.Combine(projectRoot, rel.Replace('/', Path.DirectorySeparatorChar));
                if (File.Exists(full))
                {
                    filesToPack.Add((rel, full));
                }
            }

            var voicesDir = Path.Combine(projectRoot, "data", "voices");
            if (Directory.Exists(voicesDir))
            {
                foreach (var file in Directory.EnumerateFiles(voicesDir, "*", SearchOption.AllDirectories))
                {
                    var rel = "data/voices/" + Path.GetRelativePath(voicesDir, file).Replace('\\', '/');
                    filesToPack.Add((rel, file));
                }
            }

            long totalSize = 0;
            var manifestFiles = new List<SyncManifestFile>();
            string version;

            using var ms = new MemoryStream();
            using (var archive = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
            {
                foreach (var (rel, full) in filesToPack.OrderBy(f => f.RelativePath, StringComparer.OrdinalIgnoreCase))
                {
                    ct.ThrowIfCancellationRequested();
                    byte[] bytes;
                    try
                    {
                        bytes = await ReadFileSharedAsync(full, ct).ConfigureAwait(false);
                    }
                    catch (IOException)
                    {
                        continue;
                    }

                    totalSize += bytes.Length;
                    if (totalSize > MaxBundleBytes)
                    {
                        throw new InvalidOperationException($"Sync bundle exceeds maximum size ({MaxBundleBytes / (1024 * 1024)} MB).");
                    }

                    var sha = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
                    manifestFiles.Add(new SyncManifestFile(rel, sha, bytes.Length));

                    var entry = archive.CreateEntry(rel, CompressionLevel.Fastest);
                    await using var entryStream = entry.Open();
                    await entryStream.WriteAsync(bytes, ct).ConfigureAwait(false);
                }

                version = ComputeStateVersion(manifestFiles);
                var manifest = new SyncManifest(version, DateTimeOffset.UtcNow, manifestFiles);
                var manifestEntry = archive.CreateEntry(ManifestEntryName, CompressionLevel.Fastest);
                await using var manifestStream = manifestEntry.Open();
                await JsonSerializer.SerializeAsync(manifestStream, manifest, cancellationToken: ct).ConfigureAwait(false);
            }

            return new SyncBundleResult(ms.ToArray(), version, manifestFiles.Count);
        }
        finally
        {
            if (!string.IsNullOrWhiteSpace(tempSnapshotPath) && File.Exists(tempSnapshotPath))
            {
                try { File.Delete(tempSnapshotPath); } catch { }
            }
        }
    }

    public static async Task<string> ApplySyncBundleAsync(
        string projectRoot,
        byte[] zipBytes,
        CancellationToken ct = default)
    {
        if (zipBytes.Length == 0)
        {
            throw new InvalidOperationException("Sync bundle is empty.");
        }
        if (zipBytes.Length > MaxBundleBytes)
        {
            throw new InvalidOperationException("Sync bundle exceeds maximum size limit.");
        }

        var stagingDir = Path.Combine(Path.GetTempPath(), "naobot-sync-stage-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(stagingDir);

        try
        {
            using var ms = new MemoryStream(zipBytes, writable: false);
            using var archive = new ZipArchive(ms, ZipArchiveMode.Read);

            var manifestEntry = archive.GetEntry(ManifestEntryName)
                ?? throw new InvalidDataException("Sync bundle missing manifest.json.");

            SyncManifest manifest;
            await using (var mStream = manifestEntry.Open())
            {
                manifest = await JsonSerializer.DeserializeAsync<SyncManifest>(mStream, cancellationToken: ct).ConfigureAwait(false)
                    ?? throw new InvalidDataException("Invalid manifest.json.");
            }

            var expectedMap = manifest.Files.ToDictionary(f => f.RelativePath, StringComparer.Ordinal);
            var verifiedPaths = new List<(string RelativePath, string StagedPath)>();

            foreach (var entry in archive.Entries)
            {
                if (string.Equals(entry.FullName, ManifestEntryName, StringComparison.Ordinal)) continue;
                var normalized = NormalizeSafeRelativePath(entry.FullName);

                if (!IsAllowedSyncPath(normalized))
                {
                    throw new InvalidDataException($"Disallowed path in sync bundle: {entry.FullName}");
                }
                if (!expectedMap.TryGetValue(normalized, out var meta))
                {
                    throw new InvalidDataException($"Unlisted file in sync bundle: {entry.FullName}");
                }

                var stagedDest = Path.GetFullPath(Path.Combine(stagingDir, normalized.Replace('/', Path.DirectorySeparatorChar)));
                var stagingRoot = Path.GetFullPath(stagingDir) + Path.DirectorySeparatorChar;
                if (!stagedDest.StartsWith(stagingRoot, StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidDataException($"Zip Slip detected: {entry.FullName}");
                }

                var stagedParent = Path.GetDirectoryName(stagedDest);
                if (!string.IsNullOrEmpty(stagedParent)) Directory.CreateDirectory(stagedParent);

                byte[] bytes;
                await using (var entryStream = entry.Open())
                await using (var buf = new MemoryStream())
                {
                    await entryStream.CopyToAsync(buf, ct).ConfigureAwait(false);
                    bytes = buf.ToArray();
                }

                var actualSha = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
                if (!string.Equals(actualSha, meta.Sha256, StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidDataException($"Checksum mismatch for {normalized}.");
                }

                await File.WriteAllBytesAsync(stagedDest, bytes, ct).ConfigureAwait(false);
                verifiedPaths.Add((normalized, stagedDest));
            }

            // Ensure every file listed in manifest was present
            if (verifiedPaths.Count != expectedMap.Count)
            {
                throw new InvalidDataException("Sync bundle is incomplete compared to manifest.");
            }

            // Atomically apply verified files into projectRoot
            var projectFull = Path.GetFullPath(projectRoot) + Path.DirectorySeparatorChar;
            bool replacingDb = verifiedPaths.Any(p => string.Equals(p.RelativePath, "data/naobot.db", StringComparison.OrdinalIgnoreCase));
            if (replacingDb)
            {
                foreach (var sidecar in new[] { "naobot.db-wal", "naobot.db-shm" })
                {
                    var p = Path.Combine(projectRoot, "data", sidecar);
                    if (File.Exists(p))
                    {
                        try { File.Delete(p); } catch { }
                    }
                }
            }

            foreach (var (rel, stagedPath) in verifiedPaths)
            {
                var destPath = Path.GetFullPath(Path.Combine(projectRoot, rel.Replace('/', Path.DirectorySeparatorChar)));
                if (!destPath.StartsWith(projectFull, StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidDataException($"Target path escape: {rel}");
                }
                var parent = Path.GetDirectoryName(destPath);
                if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);

                var tmpDest = destPath + ".sync-tmp";
                File.Copy(stagedPath, tmpDest, overwrite: true);
                File.Move(tmpDest, destPath, overwrite: true);
            }

            return manifest.StateVersion;
        }
        finally
        {
            try { Directory.Delete(stagingDir, recursive: true); } catch { }
        }
    }

    public static string NormalizeSafeRelativePath(string raw)
    {
        var replaced = raw.Replace('\\', '/').TrimStart();
        if (string.IsNullOrWhiteSpace(replaced)
            || replaced.StartsWith('/')
            || replaced.Contains(':'))
        {
            throw new InvalidDataException($"Unsafe relative path: {raw}");
        }

        var parts = replaced.Split('/', StringSplitOptions.RemoveEmptyEntries);
        foreach (var part in parts)
        {
            if (part is "." or "..")
            {
                throw new InvalidDataException($"Path traversal segment detected: {raw}");
            }
        }
        return string.Join('/', parts);
    }

    private static bool IsAllowedSyncPath(string normalized)
    {
        if (string.Equals(normalized, "data/naobot.db", StringComparison.OrdinalIgnoreCase)) return true;
        if (SingleFiles.Contains(normalized, StringComparer.OrdinalIgnoreCase)) return true;
        if (normalized.StartsWith("data/voices/", StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }

    private static string ComputeStateVersion(List<SyncManifestFile> files)
    {
        var canonical = string.Join('\n', files
            .OrderBy(f => f.RelativePath, StringComparer.Ordinal)
            .Select(f => $"{f.RelativePath}:{f.Sha256}"));
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(canonical)))[..16].ToLowerInvariant();
    }

    private static async Task<byte[]> ReadFileSharedAsync(string path, CancellationToken ct)
    {
        await using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var ms = new MemoryStream();
        await fs.CopyToAsync(ms, ct).ConfigureAwait(false);
        return ms.ToArray();
    }
}
