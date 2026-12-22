using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace NaoBotUpdater.Core;

public sealed record UpdateManifestData(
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

public sealed record RollbackNoticeData(
    string FailedVersion,
    string RestoredVersion,
    string Reason,
    DateTimeOffset OccurredAtUtc);

public sealed record UpdaterOptions(
    string InstallDir,
    string ZipPath,
    string ManifestPath,
    int LauncherPid = 0,
    string RelaunchArgs = "",
    int HealthTimeoutSeconds = 25,
    bool SkipDependencyInstall = false,
    Func<string, string, CancellationToken, Task<Process?>>? CustomLaunchCommand = null);

public static class UpdaterEngine
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true,
        WriteIndented = true
    };

    private static readonly string[] BackupDirectories =
    [
        "launcher/dist",
        "bot/dist",
        "voice-service/app",
        "voice-service/scripts"
    ];

    private static readonly string[] BackupFiles =
    [
        "bot/package.json",
        "bot/package-lock.json",
        "voice-service/pyproject.toml",
        "voice-service/main.py",
        "version.json",
        "Start-NaoBot.cmd",
        ".env.example"
    ];

    public static string ComputeFileSha256(string filePath)
    {
        using var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        return Convert.ToHexString(SHA256.HashData(fs)).ToLowerInvariant();
    }

    public static string ReadInstalledVersion(string installDir)
    {
        try
        {
            var path = Path.Combine(installDir, "version.json");
            if (File.Exists(path))
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(path, Encoding.UTF8));
                if (doc.RootElement.TryGetProperty("version", out var v) && v.ValueKind == JsonValueKind.String)
                {
                    var s = v.GetString();
                    if (!string.IsNullOrWhiteSpace(s)) return s.Trim().TrimStart('v', 'V');
                }
            }
        }
        catch { }
        return "2.0.0";
    }

    public static int AppendMissingEnvKeys(string envPath, string envExamplePath)
    {
        if (!File.Exists(envPath) || !File.Exists(envExamplePath)) return 0;

        var existingLines = File.ReadAllLines(envPath, Encoding.UTF8);
        var existingKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var line in existingLines)
        {
            var t = line.Trim();
            if (t.Length == 0 || t.StartsWith('#')) continue;
            var eq = t.IndexOf('=');
            if (eq > 0) existingKeys.Add(t[..eq].Trim());
        }

        var toAppend = new List<string>();
        foreach (var line in File.ReadAllLines(envExamplePath, Encoding.UTF8))
        {
            var t = line.Trim();
            if (t.Length == 0 || t.StartsWith('#')) continue;
            var eq = t.IndexOf('=');
            if (eq <= 0) continue;
            var key = t[..eq].Trim();
            if (!existingKeys.Contains(key))
            {
                existingKeys.Add(key);
                toAppend.Add(line);
            }
        }

        if (toAppend.Count == 0) return 0;

        var sb = new StringBuilder();
        var raw = File.ReadAllText(envPath, Encoding.UTF8);
        if (raw.Length > 0 && !raw.EndsWith('\n')) sb.AppendLine();
        sb.AppendLine($"# Added automatically by NaoBotUpdater ({DateTime.Now:yyyy-MM-dd HH:mm})");
        foreach (var line in toAppend)
        {
            sb.AppendLine(line);
        }
        File.AppendAllText(envPath, sb.ToString(), new UTF8Encoding(false));
        return toAppend.Count;
    }

    public static async Task<bool> ApplyUpdateAsync(
        UpdaterOptions opts,
        Action<string> log,
        CancellationToken ct = default)
    {
        var installDir = Path.GetFullPath(opts.InstallDir);
        if (!File.Exists(opts.ManifestPath))
        {
            log($"[ERROR] ไม่พบไฟล์ manifest: {opts.ManifestPath}");
            return false;
        }
        if (!File.Exists(opts.ZipPath))
        {
            log($"[ERROR] ไม่พบไฟล์แพ็กเกจ: {opts.ZipPath}");
            return false;
        }

        var manifest = JsonSerializer.Deserialize<UpdateManifestData>(
            await File.ReadAllTextAsync(opts.ManifestPath, Encoding.UTF8, ct).ConfigureAwait(false), JsonOpts)
            ?? throw new InvalidDataException("Invalid manifest.json");

        // 1. Verify SHA-256
        var actualSha = ComputeFileSha256(opts.ZipPath);
        if (!string.IsNullOrWhiteSpace(manifest.PackageSha256)
            && !string.Equals(actualSha, manifest.PackageSha256.Trim(), StringComparison.OrdinalIgnoreCase))
        {
            log($"[ERROR] SHA-256 mismatch! Expected {manifest.PackageSha256}, got {actualSha}");
            return false;
        }
        log($"[OK] ตรวจสอบ SHA-256 ผ่าน ({actualSha[..12]}...)");

        // 2. Wait for Launcher process to exit
        if (opts.LauncherPid > 0)
        {
            await WaitForProcessExitAsync(opts.LauncherPid, TimeSpan.FromSeconds(30), log, ct).ConfigureAwait(false);
        }
        StopLingeringProcessesInDir(installDir, log);

        // 3. Record pre-update metadata
        var prevVersion = ReadInstalledVersion(installDir);
        var botLockPath = Path.Combine(installDir, "bot", "package-lock.json");
        var voiceDepsPath = Path.Combine(installDir, "voice-service", "pyproject.toml");
        var prevBotLockSha = File.Exists(botLockPath) ? ComputeFileSha256(botLockPath) : string.Empty;
        var prevVoiceDepsSha = File.Exists(voiceDepsPath) ? ComputeFileSha256(voiceDepsPath) : string.Empty;

        // 4. Backup previous app files (keep 2 newest)
        var backupRoot = Path.Combine(installDir, "data", "runtime", "update-backup");
        var backupDir = Path.Combine(backupRoot, $"{SanitizeFileSegment(prevVersion)}-{DateTime.UtcNow:yyyyMMddHHmmss}");
        CreateBackup(installDir, backupDir, log);
        PruneOldBackups(backupRoot, keepCount: 2);

        // 5. Extract Patch ZIP safely
        try
        {
            int extracted = await ExtractPatchZipAsync(opts.ZipPath, installDir, log, ct).ConfigureAwait(false);
            log($"[OK] แตกไฟล์อัปเดตสำเร็จ ({extracted} ไฟล์)");

            // 6. Append missing .env keys without overwriting existing values
            int addedEnv = AppendMissingEnvKeys(Path.Combine(installDir, ".env"), Path.Combine(installDir, ".env.example"));
            if (addedEnv > 0) log($"[OK] เพิ่มตัวแปรใหม่ {addedEnv} รายการต่อท้าย .env (คงค่าเดิมไว้ทั้งหมด)");

            // 7. Smart Dependency Skip
            if (!opts.SkipDependencyInstall)
            {
                if (!string.IsNullOrWhiteSpace(manifest.BotLockSha256)
                    && !string.Equals(prevBotLockSha, manifest.BotLockSha256, StringComparison.OrdinalIgnoreCase))
                {
                    log("[INFO] ตรวจพบ bot/package-lock.json เปลี่ยนแปลง — กำลังรัน npm ci --omit=dev...");
                    var botDir = Path.Combine(installDir, "bot");
                    bool ok = await RunCommandAsync("cmd.exe", "/c npm.cmd ci --omit=dev", botDir, log, ct).ConfigureAwait(false);
                    if (!ok) await RunCommandAsync("cmd.exe", "/c npm.cmd install --omit=dev", botDir, log, ct).ConfigureAwait(false);
                }
                else
                {
                    log("[SKIP] bot dependencies ไม่เปลี่ยนแปลง — ข้าม npm install");
                }

                var venvDir = Path.Combine(installDir, "voice-service", ".venv");
                if (Directory.Exists(venvDir)
                    && !string.IsNullOrWhiteSpace(manifest.VoiceDepsSha256)
                    && !string.Equals(prevVoiceDepsSha, manifest.VoiceDepsSha256, StringComparison.OrdinalIgnoreCase))
                {
                    log("[INFO] ตรวจพบ voice-service/pyproject.toml เปลี่ยนแปลง — กำลังอัปเดต Python packages...");
                    var voiceDir = Path.Combine(installDir, "voice-service");
                    await RunCommandAsync("cmd.exe", "/c uv pip install -r pyproject.toml", voiceDir, log, ct).ConfigureAwait(false);
                    bool hasNvidia = await RunCommandAsync("cmd.exe", "/c nvidia-smi >nul 2>&1", voiceDir, _ => { }, ct).ConfigureAwait(false);
                    if (hasNvidia)
                    {
                        log("[INFO] ตรวจพบ NVIDIA GPU — กำลังติดตั้ง PyTorch CUDA (cu128, <2.12) สำหรับ VoxCPM2 และ Typhoon Whisper Turbo...");
                        await RunCommandAsync("cmd.exe", "/c uv pip install --reinstall-package torch --reinstall-package torchaudio \"torch>=2.5.0,<2.12.0\" \"torchaudio>=2.5.0,<2.12.0\" --index-url https://download.pytorch.org/whl/cu128", voiceDir, log, ct).ConfigureAwait(false);
                    }
                }
                else
                {
                    log("[SKIP] voice-service dependencies ไม่เปลี่ยนแปลง — ข้าม uv pip install");
                }
            }
        }
        catch (Exception ex)
        {
            log($"[ERROR] ระหว่างติดตั้งไฟล์เกิดข้อผิดพลาด: {ex.Message} — เริ่ม Rollback...");
            RestoreBackup(backupDir, installDir, log);
            WriteRollbackNotice(installDir, manifest.Version, prevVersion, ex.Message);
            RelaunchLauncher(installDir, opts.RelaunchArgs, verifyUpdate: false, opts.CustomLaunchCommand, ct, log);
            return false;
        }

        // 8. Clear old markers
        var runtimeDir = Path.Combine(installDir, "data", "runtime");
        Directory.CreateDirectory(runtimeDir);
        var okMarker = Path.Combine(runtimeDir, "update-ok.json");
        var rollbackMarker = Path.Combine(runtimeDir, "update-rollback.json");
        TryDeleteFile(okMarker);
        TryDeleteFile(rollbackMarker);

        // 9. Launch new version with --verify-update
        var launchArgs = string.IsNullOrWhiteSpace(opts.RelaunchArgs)
            ? "--verify-update"
            : $"--verify-update {opts.RelaunchArgs.Trim()}";
        Process? launched = await LaunchAsync(installDir, launchArgs, opts.CustomLaunchCommand, ct, log).ConfigureAwait(false);

        // 10. Wait for health confirmation marker
        var verified = await WaitForHealthMarkerAsync(okMarker, manifest.Version, launched, TimeSpan.FromSeconds(opts.HealthTimeoutSeconds), ct).ConfigureAwait(false);
        if (verified)
        {
            log($"[OK] อัปเดตเป็น v{manifest.Version} และตรวจสอบความพร้อมสำเร็จ!");
            return true;
        }

        // 11. Auto-Rollback
        var reason = launched is { HasExited: true }
            ? $"เวอร์ชันใหม่ปิดตัวผิดปกติ (exit code {SafeExitCode(launched)})"
            : $"เวอร์ชันใหม่ไม่ยืนยันความพร้อมภายใน {opts.HealthTimeoutSeconds} วินาที";

        log($"[ROLLBACK] {reason} — กำลังกู้คืนเวอร์ชันเดิม (v{prevVersion})...");
        KillProcessQuietly(launched);
        StopLingeringProcessesInDir(installDir, log);
        RestoreBackup(backupDir, installDir, log);
        WriteRollbackNotice(installDir, manifest.Version, prevVersion, reason);

        if (opts.CustomLaunchCommand is null)
        {
            RelaunchLauncher(installDir, opts.RelaunchArgs, verifyUpdate: false, null, ct, log);
        }
        return false;
    }

    private static async Task<int> ExtractPatchZipAsync(string zipPath, string installDir, Action<string> log, CancellationToken ct)
    {
        var rootFull = Path.GetFullPath(installDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        int count = 0;

        // Clean bot/dist first so deleted slash commands / old modules don't linger.
        var botDist = Path.Combine(installDir, "bot", "dist");
        if (Directory.Exists(botDist))
        {
            try { Directory.Delete(botDist, recursive: true); } catch { }
        }

        using var archive = ZipFile.OpenRead(zipPath);
        foreach (var entry in archive.Entries)
        {
            ct.ThrowIfCancellationRequested();
            if (string.IsNullOrEmpty(entry.Name)) continue;

            var normalized = entry.FullName.Replace('\\', '/').TrimStart('/');
            if (normalized.Contains(':') || normalized.Split('/').Any(s => s is "." or ".."))
            {
                throw new InvalidDataException($"Unsafe path in update zip: {entry.FullName}");
            }

            // Never overwrite user secrets or data/
            if (string.Equals(normalized, ".env", StringComparison.OrdinalIgnoreCase)
                || normalized.StartsWith("data/", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var destPath = Path.GetFullPath(Path.Combine(installDir, normalized.Replace('/', Path.DirectorySeparatorChar)));
            if (!destPath.StartsWith(rootFull, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidDataException($"Zip Slip blocked: {entry.FullName}");
            }

            // Preserve existing config/* files (only add brand-new config files)
            if (normalized.StartsWith("config/", StringComparison.OrdinalIgnoreCase) && File.Exists(destPath))
            {
                log($"[KEEP] คงไฟล์ตั้งค่าผู้ใช้เดิม: {normalized}");
                continue;
            }

            var parent = Path.GetDirectoryName(destPath);
            if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);

            entry.ExtractToFile(destPath, overwrite: true);
            count++;
        }

        await Task.CompletedTask;
        return count;
    }

    private static void CreateBackup(string installDir, string backupDir, Action<string> log)
    {
        Directory.CreateDirectory(backupDir);
        foreach (var relDir in BackupDirectories)
        {
            var src = Path.Combine(installDir, relDir.Replace('/', Path.DirectorySeparatorChar));
            if (Directory.Exists(src))
            {
                CopyDirectory(src, Path.Combine(backupDir, relDir.Replace('/', Path.DirectorySeparatorChar)));
            }
        }
        foreach (var relFile in BackupFiles)
        {
            var src = Path.Combine(installDir, relFile.Replace('/', Path.DirectorySeparatorChar));
            if (File.Exists(src))
            {
                var dst = Path.Combine(backupDir, relFile.Replace('/', Path.DirectorySeparatorChar));
                var parent = Path.GetDirectoryName(dst);
                if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                File.Copy(src, dst, overwrite: true);
            }
        }
        log($"[OK] สำรองเวอร์ชันเดิมไว้ที่ {backupDir}");
    }

    private static void RestoreBackup(string backupDir, string installDir, Action<string> log)
    {
        if (!Directory.Exists(backupDir))
        {
            log("[WARN] ไม่พบโฟลเดอร์สำรองสำหรับ Rollback");
            return;
        }

        // Remove newly extracted directories before restoring snapshot
        foreach (var relDir in BackupDirectories)
        {
            var dst = Path.Combine(installDir, relDir.Replace('/', Path.DirectorySeparatorChar));
            if (Directory.Exists(dst))
            {
                try { Directory.Delete(dst, recursive: true); } catch { }
            }
            var src = Path.Combine(backupDir, relDir.Replace('/', Path.DirectorySeparatorChar));
            if (Directory.Exists(src))
            {
                CopyDirectory(src, dst);
            }
        }

        foreach (var relFile in BackupFiles)
        {
            var src = Path.Combine(backupDir, relFile.Replace('/', Path.DirectorySeparatorChar));
            var dst = Path.Combine(installDir, relFile.Replace('/', Path.DirectorySeparatorChar));
            if (File.Exists(src))
            {
                var parent = Path.GetDirectoryName(dst);
                if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                File.Copy(src, dst, overwrite: true);
            }
        }
        log("[OK] กู้คืนเวอร์ชันเดิมเรียบร้อยแล้ว");
    }

    private static void CopyDirectory(string sourceDir, string destDir)
    {
        Directory.CreateDirectory(destDir);
        foreach (var file in Directory.EnumerateFiles(sourceDir))
        {
            File.Copy(file, Path.Combine(destDir, Path.GetFileName(file)), overwrite: true);
        }
        foreach (var dir in Directory.EnumerateDirectories(sourceDir))
        {
            CopyDirectory(dir, Path.Combine(destDir, Path.GetFileName(dir)));
        }
    }

    private static void PruneOldBackups(string backupRoot, int keepCount)
    {
        if (!Directory.Exists(backupRoot)) return;
        var dirs = new DirectoryInfo(backupRoot)
            .GetDirectories()
            .OrderByDescending(d => d.CreationTimeUtc)
            .Skip(keepCount);
        foreach (var d in dirs)
        {
            try { d.Delete(recursive: true); } catch { }
        }
    }

    private static async Task<bool> WaitForHealthMarkerAsync(
        string markerPath,
        string expectedVersion,
        Process? launched,
        TimeSpan timeout,
        CancellationToken ct)
    {
        var deadline = DateTimeOffset.UtcNow + timeout;
        while (DateTimeOffset.UtcNow < deadline && !ct.IsCancellationRequested)
        {
            if (File.Exists(markerPath))
            {
                try
                {
                    var text = await File.ReadAllTextAsync(markerPath, Encoding.UTF8, ct).ConfigureAwait(false);
                    using var doc = JsonDocument.Parse(text);
                    if (doc.RootElement.TryGetProperty("version", out var v)
                        && string.Equals(v.GetString()?.Trim().TrimStart('v', 'V'), expectedVersion.Trim().TrimStart('v', 'V'), StringComparison.OrdinalIgnoreCase))
                    {
                        return true;
                    }
                }
                catch { }
            }

            if (launched is { HasExited: true })
            {
                // Give a brief grace window in case marker was flushed right at exit
                await Task.Delay(200, ct).ConfigureAwait(false);
                return File.Exists(markerPath);
            }

            await Task.Delay(250, ct).ConfigureAwait(false);
        }
        return false;
    }

    private static async Task<Process?> LaunchAsync(
        string installDir,
        string args,
        Func<string, string, CancellationToken, Task<Process?>>? custom,
        CancellationToken ct,
        Action<string> log)
    {
        if (custom is not null)
        {
            return await custom(installDir, args, ct).ConfigureAwait(false);
        }

        var exe = Path.Combine(installDir, "launcher", "dist", "NaoBotLauncher.exe");
        if (!File.Exists(exe))
        {
            log($"[ERROR] ไม่พบไฟล์ {exe}");
            return null;
        }
        try
        {
            return Process.Start(new ProcessStartInfo(exe, args)
            {
                WorkingDirectory = installDir,
                UseShellExecute = true
            });
        }
        catch (Exception ex)
        {
            log($"[ERROR] เปิด NaoBotLauncher ไม่สำเร็จ: {ex.Message}");
            return null;
        }
    }

    private static void RelaunchLauncher(
        string installDir,
        string relaunchArgs,
        bool verifyUpdate,
        Func<string, string, CancellationToken, Task<Process?>>? custom,
        CancellationToken ct,
        Action<string> log)
    {
        var args = verifyUpdate ? $"--verify-update {relaunchArgs}".Trim() : relaunchArgs.Trim();
        _ = LaunchAsync(installDir, args, custom, ct, log);
    }

    private static void WriteRollbackNotice(string installDir, string failedVer, string restoredVer, string reason)
    {
        try
        {
            var dir = Path.Combine(installDir, "data", "runtime");
            Directory.CreateDirectory(dir);
            var notice = new RollbackNoticeData(failedVer, restoredVer, reason, DateTimeOffset.UtcNow);
            File.WriteAllText(Path.Combine(dir, "update-rollback.json"), JsonSerializer.Serialize(notice, JsonOpts), Encoding.UTF8);
        }
        catch { }
    }

    private static async Task WaitForProcessExitAsync(int pid, TimeSpan timeout, Action<string> log, CancellationToken ct)
    {
        try
        {
            using var proc = Process.GetProcessById(pid);
            if (proc.HasExited) return;
            log($"[INFO] รอ NaoBotLauncher (PID {pid}) ปิดตัว...");
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(timeout);
            await proc.WaitForExitAsync(cts.Token).ConfigureAwait(false);
        }
        catch (ArgumentException)
        {
            // Already exited.
        }
        catch (OperationCanceledException)
        {
            log($"[WARN] PID {pid} ไม่ปิดตัวตามเวลา — บังคับปิด");
            try
            {
                using var proc = Process.GetProcessById(pid);
                proc.Kill(entireProcessTree: true);
                proc.WaitForExit(3000);
            }
            catch { }
        }
    }

    private static void StopLingeringProcessesInDir(string installDir, Action<string> log)
    {
        var full = Path.GetFullPath(installDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        int selfPid = Environment.ProcessId;
        foreach (var name in new[] { "NaoBotLauncher" })
        {
            foreach (var proc in Process.GetProcessesByName(name))
            {
                try
                {
                    if (proc.Id == selfPid) continue;
                    var file = proc.MainModule?.FileName;
                    if (file is not null && file.StartsWith(full, StringComparison.OrdinalIgnoreCase))
                    {
                        log($"[INFO] ปิดโปรเซสค้าง {name} (PID {proc.Id})");
                        proc.Kill(entireProcessTree: true);
                        proc.WaitForExit(3000);
                    }
                }
                catch { }
                finally { proc.Dispose(); }
            }
        }
    }

    private static async Task<bool> RunCommandAsync(string fileName, string args, string workDir, Action<string> log, CancellationToken ct)
    {
        try
        {
            var psi = new ProcessStartInfo(fileName, args)
            {
                WorkingDirectory = workDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            using var proc = new Process { StartInfo = psi };
            proc.OutputDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) log(e.Data); };
            proc.ErrorDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) log(e.Data); };
            if (!proc.Start()) return false;
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();
            await proc.WaitForExitAsync(ct).ConfigureAwait(false);
            return proc.ExitCode == 0;
        }
        catch (Exception ex)
        {
            log($"[WARN] คำสั่ง '{fileName} {args}' ผิดพลาด: {ex.Message}");
            return false;
        }
    }

    private static void KillProcessQuietly(Process? proc)
    {
        if (proc is null) return;
        try { if (!proc.HasExited) proc.Kill(entireProcessTree: true); } catch { }
        try { proc.Dispose(); } catch { }
    }

    private static int SafeExitCode(Process proc)
    {
        try { return proc.ExitCode; } catch { return -1; }
    }

    private static void TryDeleteFile(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); } catch { }
    }

    private static string SanitizeFileSegment(string value)
    {
        var invalid = Path.GetInvalidFileNameChars();
        return new string(value.Select(c => invalid.Contains(c) ? '_' : c).ToArray());
    }
}
