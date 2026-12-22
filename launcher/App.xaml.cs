using System.IO;
using System.Text;
using System.Text.Json;
using System.Windows;
using NaoBotLauncher.Infrastructure;
using NaoBotLauncher.Services;
using NaoBotLauncher.Swarm;
using NaoBotLauncher.UI;
using NaoBotLauncher.Updater;

namespace NaoBotLauncher;

public partial class App : Application
{
    private SingleInstanceManager? _singleInstance;
    private ServiceManager? _serviceManager;
    private SwarmCoordinator? _swarm;
    private UpdateManager? _updater;
    private TrayController? _tray;
    private MainWindow? _mainWindow;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        _singleInstance = new SingleInstanceManager();
        if (!_singleInstance.IsPrimaryInstance)
        {
            Shutdown(0);
            return;
        }

        bool startMinimized = false;
        bool verifyUpdate = false;
        string? explicitRoot = null;
        for (int i = 0; i < e.Args.Length; i++)
        {
            if (string.Equals(e.Args[i], "--minimized", StringComparison.OrdinalIgnoreCase))
            {
                startMinimized = true;
            }
            else if (string.Equals(e.Args[i], "--verify-update", StringComparison.OrdinalIgnoreCase))
            {
                verifyUpdate = true;
            }
            else if (string.Equals(e.Args[i], "--root", StringComparison.OrdinalIgnoreCase) && i + 1 < e.Args.Length)
            {
                explicitRoot = e.Args[++i];
            }
        }

        var projectRoot = EnvConfigReader.FindProjectRoot(explicitRoot);
        var env = EnvConfigReader.Load(projectRoot);
        var settingsPath = LauncherSettings.GetDefaultPath(projectRoot);
        var settings = LauncherSettings.Load(settingsPath);
        var logDir = Path.Combine(projectRoot, "data", "runtime", "launcher-logs");
        var logs = new LogManager(logDir);
        var currentVer = VersionReader.ReadInstalledVersion(projectRoot);

        logs.Info(LogChannel.Launcher, $"เริ่มทำงาน NaoBot Launcher v{currentVer} (Root: {projectRoot})");

        RollbackNotice? rollbackNotice = ConsumeRollbackNotice(projectRoot, logs);

        _serviceManager = new ServiceManager(env, settings, logs);
        _swarm = new SwarmCoordinator(
            env: env,
            settings: settings.Swarm,
            logs: logs,
            isOllamaOnline: () => _serviceManager.IsOllamaHealthy,
            isVoiceOnline: () => _serviceManager.IsVoiceHealthy,
            isBotRunning: () => _serviceManager.IsBotActive,
            startBotCallback: () => _serviceManager.StartBotAsync(),
            stopBotCallback: () => _serviceManager.StopBotAsync(),
            getBotIdleCallback: () => _serviceManager.GetBotIdleStatusAsync(),
            requestBotDbSnapshotCallback: () => _serviceManager.RequestBotDbSnapshotAsync());
        _serviceManager.AttachSwarm(_swarm);

        _updater = new UpdateManager(env, settings, logs, _serviceManager, _swarm);

        _tray = new TrayController(env.BotName);
        _mainWindow = new MainWindow(env, settings, settingsPath, logs, _serviceManager, _swarm, _updater, _tray, rollbackNotice);
        MainWindow = _mainWindow;

        _singleInstance.ActivateRequested += () => Dispatcher.Invoke(() => _mainWindow.RestoreFromTray());
        _tray.OpenWindowRequested += () => Dispatcher.Invoke(() => _mainWindow.RestoreFromTray());
        _tray.StartAllRequested += () => Dispatcher.Invoke(() => _ = _mainWindow.TriggerStartAllAsync());
        _tray.StopAllRequested += () => Dispatcher.Invoke(() => _ = _mainWindow.TriggerStopAllAsync());
        _tray.RestartBotRequested += () => Dispatcher.Invoke(() => _ = _mainWindow.TriggerRestartBotAsync());
        _tray.OpenDashboardRequested += () => Dispatcher.Invoke(() => _mainWindow.OpenDashboardInBrowser());
        _tray.ExitRequested += () => Dispatcher.Invoke(() => _ = _mainWindow.QuitAsync());

        _serviceManager.NotificationRequested += (title, message, isError) =>
            Dispatcher.Invoke(() => _tray.ShowBalloon(title, message, isError));
        _swarm.NotificationRequested += (title, message, isError) =>
            Dispatcher.Invoke(() => _tray.ShowBalloon(title, message, isError));
        _updater.NotificationRequested += (title, message, isError) =>
            Dispatcher.Invoke(() => _tray.ShowBalloon(title, message, isError));
        _updater.ExitForUpdateRequested += () =>
            Dispatcher.InvokeAsync(() => _mainWindow.QuitAsync()).Task.Unwrap();

        _serviceManager.SnapshotChanged += _ =>
            Dispatcher.Invoke(() =>
            {
                _tray.UpdateTooltip(
                    _serviceManager.GetSnapshot(ServiceKind.Ollama),
                    _serviceManager.GetSnapshot(ServiceKind.Voice),
                    _serviceManager.GetSnapshot(ServiceKind.Bot));
            });

        _tray.UpdateTooltip(
            _serviceManager.GetSnapshot(ServiceKind.Ollama),
            _serviceManager.GetSnapshot(ServiceKind.Voice),
            _serviceManager.GetSnapshot(ServiceKind.Bot));

        if (!startMinimized)
        {
            _mainWindow.Show();
        }
        else
        {
            logs.Info(LogChannel.Launcher, "เปิดแบบซ่อนลง System Tray (--minimized)");
        }

        if (verifyUpdate)
        {
            WriteUpdateOkMarker(projectRoot, currentVer, logs);
        }

        if (rollbackNotice is not null)
        {
            _tray.ShowBalloon(
                "อัปเดตไม่สำเร็จ — ย้อนกลับเวอร์ชันเดิมแล้ว",
                $"กู้คืนเป็น v{rollbackNotice.RestoredVersion} ({rollbackNotice.Reason})",
                isError: true);
        }

        if (settings.AutoStartOnLaunch || startMinimized)
        {
            _ = _mainWindow.TriggerStartAllAsync();
        }
    }

    private static void WriteUpdateOkMarker(string projectRoot, string version, LogManager logs)
    {
        try
        {
            var runtimeDir = Path.Combine(projectRoot, "data", "runtime");
            Directory.CreateDirectory(runtimeDir);
            var marker = Path.Combine(runtimeDir, "update-ok.json");
            var json = JsonSerializer.Serialize(new { version, verifiedAtUtc = DateTimeOffset.UtcNow });
            File.WriteAllText(marker, json, Encoding.UTF8);
            logs.Info(LogChannel.Launcher, $"ยืนยันความพร้อมหลังอัปเดต v{version} เรียบร้อย (update-ok.json)");
        }
        catch (Exception ex)
        {
            logs.Warn(LogChannel.Launcher, $"เขียน update-ok.json ไม่สำเร็จ: {ex.Message}");
        }
    }

    private static RollbackNotice? ConsumeRollbackNotice(string projectRoot, LogManager logs)
    {
        var path = Path.Combine(projectRoot, "data", "runtime", "update-rollback.json");
        if (!File.Exists(path)) return null;
        try
        {
            var json = File.ReadAllText(path, Encoding.UTF8);
            var notice = JsonSerializer.Deserialize<RollbackNotice>(json, new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
            File.Delete(path);
            if (notice is not null)
            {
                logs.Warn(LogChannel.Launcher, $"ตรวจพบ Rollback จาก v{notice.FailedVersion} → v{notice.RestoredVersion}: {notice.Reason}");
            }
            return notice;
        }
        catch
        {
            try { File.Delete(path); } catch { }
            return null;
        }
    }

    public void CleanupAndShutdown()
    {
        _updater?.DisposeAsync().AsTask().Wait(1500);
        _updater = null;
        _tray?.Dispose();
        _tray = null;
        _singleInstance?.Dispose();
        _singleInstance = null;
        Shutdown(0);
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _tray?.Dispose();
        _singleInstance?.Dispose();
        base.OnExit(e);
    }
}
