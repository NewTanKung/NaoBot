using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using NaoBotLauncher.Services;
using NaoBotLauncher.Swarm;

namespace NaoBotLauncher.Updater;

public sealed class UpdateManager : IAsyncDisposable
{
    private readonly EnvConfig _env;
    private readonly LauncherSettings _settings;
    private readonly LogManager _logs;
    private readonly ServiceManager _services;
    private readonly SwarmCoordinator _swarm;
    private readonly GitHubReleaseClient _client = new();
    private readonly CancellationTokenSource _cts = new();
    private readonly Task _pollTask;
    private readonly object _stateLock = new();

    private UpdateCheckResult? _lastResult;
    private DateTimeOffset? _lastCheckedUtc;
    private bool _isUpdating;

    public string CurrentVersion => VersionReader.ReadInstalledVersion(_env.ProjectRoot);
    public DateTimeOffset? LastCheckedUtc { get { lock (_stateLock) return _lastCheckedUtc; } }
    public UpdateCheckResult? LastResult { get { lock (_stateLock) return _lastResult; } }

    public event Action<UpdateCheckResult>? UpdateChecked;
    public event Action<string, double?>? ProgressChanged; // (statusText, percent 0..100 or null)
    public event Action<string, string, bool>? NotificationRequested;
    public event Func<Task>? ExitForUpdateRequested;

    public UpdateManager(
        EnvConfig env,
        LauncherSettings settings,
        LogManager logs,
        ServiceManager services,
        SwarmCoordinator swarm)
    {
        _env = env;
        _settings = settings;
        _logs = logs;
        _services = services;
        _swarm = swarm;

        _swarm.OnUpdateTriggerReceived = HandleSwarmUpdateTriggerAsync;
        _pollTask = Task.Run(() => BackgroundCheckLoopAsync(_cts.Token));
    }

    public async Task<UpdateCheckResult> CheckNowAsync(bool silent = false, CancellationToken ct = default)
    {
        var cfg = _settings.Update;
        var token = DpapiSecretStore.UnprotectFromBase64(cfg.EncryptedGitHubToken);
        var result = await _client.CheckForUpdateAsync(
            cfg.GitHubRepo,
            CurrentVersion,
            string.IsNullOrWhiteSpace(token) ? null : token,
            cfg.IncludePrereleases,
            ct).ConfigureAwait(false);

        lock (_stateLock)
        {
            _lastCheckedUtc = DateTimeOffset.UtcNow;
            _lastResult = result;
        }

        if (result.Error is not null && !silent)
        {
            _logs.Warn(LogChannel.Launcher, $"ตรวจหาอัปเดตไม่สำเร็จ: {result.Error}");
        }
        else if (result.UpdateAvailable && result.Manifest is not null)
        {
            _logs.Info(LogChannel.Launcher, $"พบ NaoBot เวอร์ชันใหม่: v{result.Manifest.Version} (ปัจจุบัน v{result.CurrentVersion})");
            NotificationRequested?.Invoke(
                "พบอัปเดต NaoBot ใหม่",
                $"เวอร์ชัน v{result.Manifest.Version} พร้อมติดตั้งแล้ว (ปัจจุบัน v{result.CurrentVersion})",
                false);
        }

        UpdateChecked?.Invoke(result);
        return result;
    }

    public async Task<bool> DownloadAndApplyLocalAsync(
        UpdateCheckResult check,
        bool startMinimizedAfter,
        CancellationToken ct = default)
    {
        if (check.Manifest is null || string.IsNullOrWhiteSpace(check.PackageDownloadUrl))
        {
            ProgressChanged?.Invoke("ไม่มีข้อมูลแพ็กเกจอัปเดต", null);
            return false;
        }
        if (_isUpdating) return false;
        _isUpdating = true;

        try
        {
            var updatesDir = Path.Combine(_env.ProjectRoot, "data", "runtime", "updates");
            Directory.CreateDirectory(updatesDir);
            var zipPath = Path.Combine(updatesDir, check.Manifest.PackageFile);
            var token = DpapiSecretStore.UnprotectFromBase64(_settings.Update.EncryptedGitHubToken);

            ProgressChanged?.Invoke($"กำลังดาวน์โหลด {check.Manifest.PackageFile}...", 0);
            await _client.DownloadAndVerifyPackageAsync(
                check.PackageDownloadUrl,
                string.IsNullOrWhiteSpace(token) ? null : token,
                check.Manifest.PackageSha256,
                zipPath,
                CurrentVersion,
                (received, total) =>
                {
                    if (total > 0)
                    {
                        double pct = Math.Clamp(received * 100.0 / total, 0, 100);
                        ProgressChanged?.Invoke($"กำลังดาวน์โหลด {received / 1024.0 / 1024.0:0.0} / {total / 1024.0 / 1024.0:0.0} MB", pct);
                    }
                    else
                    {
                        ProgressChanged?.Invoke($"กำลังดาวน์โหลด {received / 1024.0 / 1024.0:0.0} MB...", null);
                    }
                },
                ct).ConfigureAwait(false);

            ProgressChanged?.Invoke("ตรวจสอบ SHA-256 ผ่านแล้ว — กำลังเตรียมตัวอัปเดต...", 100);
            return await LaunchExternalUpdaterAndExitAsync(check.Manifest, zipPath, startMinimizedAfter).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            _isUpdating = false;
            _logs.Error(LogChannel.Launcher, $"อัปเดตไม่สำเร็จ: {ex.Message}");
            ProgressChanged?.Invoke($"อัปเดตไม่สำเร็จ: {ex.Message}", null);
            return false;
        }
    }

    public async Task<bool> RunSwarmRollingUpdateAsync(
        UpdateCheckResult check,
        bool startMinimizedAfter,
        CancellationToken ct = default)
    {
        if (check.Manifest is null || string.IsNullOrWhiteSpace(check.PackageDownloadUrl))
        {
            ProgressChanged?.Invoke("ไม่มีข้อมูลแพ็กเกจอัปเดต", null);
            return false;
        }
        if (_isUpdating) return false;
        _isUpdating = true;

        try
        {
            var updatesDir = Path.Combine(_env.ProjectRoot, "data", "runtime", "updates");
            Directory.CreateDirectory(updatesDir);
            var zipPath = Path.Combine(updatesDir, check.Manifest.PackageFile);
            var token = DpapiSecretStore.UnprotectFromBase64(_settings.Update.EncryptedGitHubToken);

            // 1. Download once on Primary and verify SHA-256
            ProgressChanged?.Invoke($"[Rolling 1/4] ดาวน์โหลด {check.Manifest.PackageFile} บนเครื่องหลัก...", 5);
            await _client.DownloadAndVerifyPackageAsync(
                check.PackageDownloadUrl,
                string.IsNullOrWhiteSpace(token) ? null : token,
                check.Manifest.PackageSha256,
                zipPath,
                CurrentVersion,
                (r, t) =>
                {
                    if (t > 0) ProgressChanged?.Invoke($"[Rolling 1/4] ดาวน์โหลด {r / 1024.0 / 1024.0:0.0}/{t / 1024.0 / 1024.0:0.0} MB", r * 40.0 / t);
                },
                ct).ConfigureAwait(false);

            _swarm.SetStagedUpdatePackage(check.Manifest, zipPath);

            var targetVer = check.Manifest.Version;
            var workers = _swarm.GetSnapshot().Peers
                .Where(p => !p.IsLocal && !string.Equals(p.AppVersion, targetVer, StringComparison.OrdinalIgnoreCase))
                .ToList();

            // 2. Update Workers first sequentially
            int workerIdx = 0;
            SwarmNodeInfo? updatedWorker = null;
            foreach (var worker in workers)
            {
                workerIdx++;
                ProgressChanged?.Invoke($"[Rolling 2/4] สั่งอัปเดต Worker '{worker.NodeName}' ({workerIdx}/{workers.Count})...", 45 + (workerIdx * 20.0 / Math.Max(1, workers.Count)));
                var resp = await _swarm.SendUpdateTriggerToPeerAsync(worker, new SwarmUpdateTriggerRequest(check.Manifest, DownloadFromPrimary: true), ct).ConfigureAwait(false);
                if (resp?.Accepted != true)
                {
                    _logs.Warn(LogChannel.Swarm, $"Worker '{worker.NodeName}' ปฏิเสธคำสั่งอัปเดต: {resp?.Message}");
                    continue;
                }

                // Wait up to 90s for Worker to return online with new version
                var deadline = DateTimeOffset.UtcNow.AddSeconds(90);
                while (DateTimeOffset.UtcNow < deadline && !ct.IsCancellationRequested)
                {
                    var peerNow = _swarm.GetSnapshot().Peers.FirstOrDefault(p => p.NodeId == worker.NodeId);
                    if (peerNow is not null && string.Equals(peerNow.AppVersion, targetVer, StringComparison.OrdinalIgnoreCase))
                    {
                        updatedWorker = peerNow;
                        _logs.Info(LogChannel.Swarm, $"Worker '{worker.NodeName}' อัปเดตเป็น v{targetVer} สำเร็จแล้ว!");
                        break;
                    }
                    await Task.Delay(2000, ct).ConfigureAwait(false);
                }
            }

            // 3. Hand off Discord Bot temporarily to an updated Worker so bot stays online
            if (_swarm.GetSnapshot().LocalRole == SwarmRole.Primary)
            {
                updatedWorker ??= _swarm.GetSnapshot().Peers
                    .FirstOrDefault(p => !p.IsLocal && string.Equals(p.AppVersion, targetVer, StringComparison.OrdinalIgnoreCase));
                if (updatedWorker is not null)
                {
                    ProgressChanged?.Invoke($"[Rolling 3/4] ส่งไม้ต่อให้ '{updatedWorker.NodeName}' ชั่วคราว...", 80);
                    await _swarm.ForceHandoffToPeerAsync(updatedWorker.NodeId, ct).ConfigureAwait(false);
                    await Task.Delay(1500, ct).ConfigureAwait(false);
                }
            }

            // 4. Update Primary itself (Graceful Failback will return leadership automatically)
            ProgressChanged?.Invoke("[Rolling 4/4] กำลังอัปเดตเครื่องหลัก...", 95);
            return await LaunchExternalUpdaterAndExitAsync(check.Manifest, zipPath, startMinimizedAfter).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            _isUpdating = false;
            _logs.Error(LogChannel.Swarm, $"Rolling Update ล้มเหลว: {ex.Message}");
            ProgressChanged?.Invoke($"Rolling Update ล้มเหลว: {ex.Message}", null);
            return false;
        }
    }

    private async Task<SwarmUpdateTriggerResponse> HandleSwarmUpdateTriggerAsync(
        SwarmUpdateTriggerRequest req,
        SwarmNodeInfo primary)
    {
        if (_isUpdating)
        {
            return new SwarmUpdateTriggerResponse(false, "เครื่องนี้กำลังอัปเดตอยู่แล้ว");
        }
        _isUpdating = true;

        _ = Task.Run(async () =>
        {
            try
            {
                var updatesDir = Path.Combine(_env.ProjectRoot, "data", "runtime", "updates");
                Directory.CreateDirectory(updatesDir);
                var zipPath = Path.Combine(updatesDir, req.Manifest.PackageFile);
                _logs.Info(LogChannel.Swarm, $"กำลังดาวน์โหลดแพ็กเกจอัปเดต v{req.Manifest.Version} จากเครื่องหลัก ({primary.NodeName})...");
                ProgressChanged?.Invoke($"กำลังรับแพ็กเกจอัปเดตจาก {primary.NodeName}...", 30);

                await _swarm.DownloadPackageFromPeerAsync(primary, zipPath, _cts.Token).ConfigureAwait(false);
                var actualSha = ComputeFileSha256(zipPath);
                if (!string.Equals(actualSha, req.Manifest.PackageSha256, StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidDataException($"SHA-256 mismatch from Primary ({actualSha} != {req.Manifest.PackageSha256})");
                }

                await LaunchExternalUpdaterAndExitAsync(req.Manifest, zipPath, startMinimizedAfter: false).ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                _isUpdating = false;
                _logs.Error(LogChannel.Swarm, $"อัปเดตจากเครื่องหลักล้มเหลว: {ex.Message}");
            }
        });

        await Task.CompletedTask;
        return new SwarmUpdateTriggerResponse(true, $"รับคำสั่งอัปเดตเป็น v{req.Manifest.Version} แล้ว");
    }

    private async Task<bool> LaunchExternalUpdaterAndExitAsync(
        ReleaseManifest manifest,
        string verifiedZipPath,
        bool startMinimizedAfter)
    {
        var updatesDir = Path.Combine(_env.ProjectRoot, "data", "runtime", "updates");
        Directory.CreateDirectory(updatesDir);
        var manifestPath = Path.Combine(updatesDir, "manifest.json");
        await File.WriteAllTextAsync(
            manifestPath,
            JsonSerializer.Serialize(manifest, new JsonSerializerOptions { WriteIndented = true }),
            Encoding.UTF8).ConfigureAwait(false);

        var distDir = Path.Combine(_env.ProjectRoot, "launcher", "dist");
        var srcUpdater = Path.Combine(distDir, "NaoBotUpdater.exe");
        if (!File.Exists(srcUpdater))
        {
            _isUpdating = false;
            var msg = $"ไม่พบ {srcUpdater} กรุณาติดตั้งด้วย NaoBotSetup.exe หรือ install-launcher.ps1 รุ่นใหม่";
            _logs.Error(LogChannel.Launcher, msg);
            ProgressChanged?.Invoke(msg, null);
            return false;
        }

        // Copy updater binaries to %TEMP% so launcher/dist/* can be cleanly overwritten.
        var tempUpdaterDir = Path.Combine(Path.GetTempPath(), "naobot-updater-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tempUpdaterDir);
        foreach (var fileName in new[] { "NaoBotUpdater.exe", "NaoBotUpdater.dll", "NaoBotUpdater.runtimeconfig.json", "NaoBotUpdater.deps.json" })
        {
            var src = Path.Combine(distDir, fileName);
            if (File.Exists(src))
            {
                File.Copy(src, Path.Combine(tempUpdaterDir, fileName), overwrite: true);
            }
        }

        var tempUpdaterExe = Path.Combine(tempUpdaterDir, "NaoBotUpdater.exe");
        var relaunch = startMinimizedAfter ? " --relaunch-args \"--minimized\"" : string.Empty;
        var args = $"--install-dir \"{_env.ProjectRoot}\" --zip \"{verifiedZipPath}\" --manifest \"{manifestPath}\" --launcher-pid {Environment.ProcessId}{relaunch}";

        _logs.Info(LogChannel.Launcher, $"เริ่มตัวช่วยอัปเดต: {tempUpdaterExe} (Target v{manifest.Version})");
        Process.Start(new ProcessStartInfo(tempUpdaterExe, args)
        {
            WorkingDirectory = tempUpdaterDir,
            UseShellExecute = false,
            CreateNoWindow = true
        });

        if (ExitForUpdateRequested is not null)
        {
            await ExitForUpdateRequested.Invoke().ConfigureAwait(false);
        }
        return true;
    }

    private async Task BackgroundCheckLoopAsync(CancellationToken ct)
    {
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(10), ct).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            return;
        }

        while (!ct.IsCancellationRequested)
        {
            try
            {
                if (_settings.Update.AutoCheckEnabled && !string.IsNullOrWhiteSpace(_settings.Update.GitHubRepo))
                {
                    var result = await CheckNowAsync(silent: true, ct).ConfigureAwait(false);
                    if (result.UpdateAvailable && _settings.Update.AutoUpdateWhenIdle)
                    {
                        var idle = await _services.GetBotIdleStatusAsync().ConfigureAwait(false);
                        bool safeToUpdate = !_services.IsBotActive
                                            || (idle is not null && idle.ActiveTurns == 0 && idle.ActiveVoiceSessions == 0 && idle.IdleSinceMs >= 60_000);
                        if (safeToUpdate)
                        {
                            _logs.Info(LogChannel.Launcher, "โหมด Auto-Update: บอทว่างอยู่ กำลังอัปเดตอัตโนมัติ...");
                            await DownloadAndApplyLocalAsync(result, startMinimizedAfter: true, ct).ConfigureAwait(false);
                            return;
                        }
                    }
                }
            }
            catch
            {
                // Ignore transient background check errors.
            }

            var intervalHours = Math.Clamp(_settings.Update.CheckIntervalHours, 1, 168);
            try
            {
                await Task.Delay(TimeSpan.FromHours(intervalHours), ct).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    private static string ComputeFileSha256(string path)
    {
        using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        return Convert.ToHexString(SHA256.HashData(fs)).ToLowerInvariant();
    }

    public async ValueTask DisposeAsync()
    {
        _cts.Cancel();
        try { await _pollTask.ConfigureAwait(false); } catch { }
        _cts.Dispose();
        _client.Dispose();
    }
}
