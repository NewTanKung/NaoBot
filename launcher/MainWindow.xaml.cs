using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using NaoBotLauncher.Infrastructure;
using NaoBotLauncher.Services;
using NaoBotLauncher.Swarm;
using NaoBotLauncher.UI;
using NaoBotLauncher.Updater;

namespace NaoBotLauncher;

public sealed record ClusterNodeRow(
    string Name,
    string Role,
    string AppVersion,
    int Score,
    string Gpu,
    string Services,
    string Address,
    string StateVersion);

public partial class MainWindow : Window
{
    private readonly EnvConfig _env;
    private readonly LauncherSettings _settings;
    private readonly string _settingsPath;
    private readonly LogManager _logs;
    private readonly ServiceManager _services;
    private readonly SwarmCoordinator _swarm;
    private readonly UpdateManager _updater;
    private readonly TrayController _tray;

    private readonly DispatcherTimer _uiTimer;
    private readonly object _pendingLogLock = new();
    private readonly List<LogEntry> _pendingLogEntries = new();
    private string _activeLogTab = "all";
    private bool _logDirty = true;
    private bool _isInitializing = true;
    private bool _allowExit;
    private bool _shownTrayBalloonOnce;

    private static readonly Brush GreenBrush = FreezeBrush("#22C55E");
    private static readonly Brush GreenBg = FreezeBrush("#11261A");
    private static readonly Brush AmberBrush = FreezeBrush("#F59E0B");
    private static readonly Brush AmberBg = FreezeBrush("#2A2010");
    private static readonly Brush CyanBrush = FreezeBrush("#38BDF8");
    private static readonly Brush CyanBg = FreezeBrush("#102431");
    private static readonly Brush RedBrush = FreezeBrush("#EF4444");
    private static readonly Brush RedBg = FreezeBrush("#2B161B");
    private static readonly Brush GrayBrush = FreezeBrush("#64748B");
    private static readonly Brush GrayBg = FreezeBrush("#1E293B");
    private static readonly Brush MutedText = FreezeBrush("#94A3B8");
    private static readonly Brush GoldBrush = FreezeBrush("#FACC15");

    public MainWindow(
        EnvConfig env,
        LauncherSettings settings,
        string settingsPath,
        LogManager logs,
        ServiceManager services,
        SwarmCoordinator swarm,
        UpdateManager updater,
        TrayController tray,
        RollbackNotice? rollbackNotice = null)
    {
        _env = env;
        _settings = settings;
        _settingsPath = settingsPath;
        _logs = logs;
        _services = services;
        _swarm = swarm;
        _updater = updater;
        _tray = tray;

        InitializeComponent();

        Title = $"NaoBot Launcher v{_updater.CurrentVersion} — {_env.BotName}";
        SubtitleText.Text = $"บอท: {_env.BotName} · v{_updater.CurrentVersion} · {_env.ProjectRoot}";

        // Load initial settings into controls
        IncludeVoiceCheck.IsChecked = _settings.IncludeVoiceInStartAll;
        AutoStartCheck.IsChecked = _settings.AutoStartOnLaunch;
        AutoRestartCheck.IsChecked = _settings.AutoRestartOnCrash;
        StartupCheck.IsChecked = StartupRegistry.IsEnabled();
        BotModeCombo.SelectedIndex = _settings.BotMode == "dev" ? 1 : 0;

        // Load Swarm & Update settings
        LoadSwarmSettingsIntoUi();
        LoadUpdateSettingsIntoUi();

        _isInitializing = false;

        SourceInitialized += (_, _) => WindowThemeHelper.ApplyDarkTitleBar(this);
        Closing += MainWindow_Closing;

        _services.SnapshotChanged += snapshot => Dispatcher.BeginInvoke(() => UpdateServiceCard(snapshot));
        _swarm.ClusterChanged += snap => Dispatcher.BeginInvoke(() => UpdateSwarmUi(snap));
        _updater.UpdateChecked += res => Dispatcher.BeginInvoke(() => RenderUpdateCheckResult(res));
        _updater.ProgressChanged += (msg, pct) => Dispatcher.BeginInvoke(() =>
        {
            UpdateProgressText.Text = msg;
            if (pct.HasValue)
            {
                UpdateProgressBar.IsIndeterminate = false;
                UpdateProgressBar.Value = pct.Value;
            }
            else
            {
                UpdateProgressBar.IsIndeterminate = false;
            }
        });
        _logs.EntryAdded += entry =>
        {
            lock (_pendingLogLock)
            {
                _pendingLogEntries.Add(entry);
            }
        };

        UpdateServiceCard(_services.GetSnapshot(ServiceKind.Ollama));
        UpdateServiceCard(_services.GetSnapshot(ServiceKind.Voice));
        UpdateServiceCard(_services.GetSnapshot(ServiceKind.Bot));
        UpdateSwarmUi(_swarm.GetSnapshot());

        if (rollbackNotice is not null)
        {
            UpdateBanner.Background = RedBg;
            UpdateBanner.BorderBrush = RedBrush;
            UpdateBannerText.Text = $"⚠️ อัปเดตเป็น v{rollbackNotice.FailedVersion} ไม่สำเร็จ — ระบบย้อนกลับเป็น v{rollbackNotice.RestoredVersion} อัตโนมัติแล้ว ({rollbackNotice.Reason})";
            BannerUpdateLocalBtn.Visibility = Visibility.Collapsed;
            BannerUpdateSwarmBtn.Visibility = Visibility.Collapsed;
            UpdateBanner.Visibility = Visibility.Visible;
        }

        _uiTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(150) };
        _uiTimer.Tick += UiTimer_Tick;
        _uiTimer.Start();
    }

    private void LoadUpdateSettingsIntoUi()
    {
        CurrentVersionText.Text = $"v{_updater.CurrentVersion}";
        UpdateRepoBox.Text = _settings.Update.GitHubRepo;
        UpdateAutoCheckBox.IsChecked = _settings.Update.AutoCheckEnabled;
        UpdateAutoIdleBox.IsChecked = _settings.Update.AutoUpdateWhenIdle;
        UpdatePrereleaseBox.IsChecked = _settings.Update.IncludePrereleases;
        bool hasToken = !string.IsNullOrWhiteSpace(_settings.Update.EncryptedGitHubToken);
        UpdateTokenLabel.Text = hasToken
            ? "GitHub Token (บันทึกแบบเข้ารหัส DPAPI แล้ว — ใส่ใหม่เพื่อเปลี่ยน)"
            : "GitHub Token (Private Repo เท่านั้น — เข้ารหัส DPAPI)";
    }

    private void RenderUpdateCheckResult(UpdateCheckResult res)
    {
        var timeStr = _updater.LastCheckedUtc?.ToLocalTime().ToString("HH:mm:ss") ?? DateTime.Now.ToString("HH:mm:ss");
        bool hasWorkers = _swarm.GetSnapshot().Peers.Count > 0;

        if (res.Error is not null)
        {
            UpdateCheckSummaryText.Text = $"ตรวจล่าสุด {timeStr} — {res.Error}";
            ApplyLocalUpdateBtn.IsEnabled = false;
            ApplySwarmUpdateBtn.IsEnabled = false;
            return;
        }

        if (res.UpdateAvailable && res.Manifest is not null)
        {
            var m = res.Manifest;
            UpdateCheckSummaryText.Text = $"ตรวจล่าสุด {timeStr} — พบเวอร์ชันใหม่ v{m.Version}!";
            ReleaseTitleText.Text = $"เวอร์ชันใหม่พร้อมติดตั้ง: v{m.Version} ({m.Tag})";
            ReleaseMetaText.Text = $"เผยแพร่: {m.PublishedAt} · ขนาด {m.PackageSizeBytes / 1024.0 / 1024.0:0.0} MB · SHA-256: {m.PackageSha256[..Math.Min(12, m.PackageSha256.Length)]}...";
            ReleaseNotesBox.Text = string.IsNullOrWhiteSpace(m.Notes) ? "(ไม่มี Release Notes)" : m.Notes;
            ApplyLocalUpdateBtn.IsEnabled = true;
            ApplySwarmUpdateBtn.IsEnabled = hasWorkers;

            UpdateBanner.Background = FreezeBrush("#10243B");
            UpdateBanner.BorderBrush = FreezeBrush("#2563EB");
            UpdateBannerText.Text = $"✨ พบ NaoBot เวอร์ชันใหม่ v{m.Version} (ปัจจุบัน v{res.CurrentVersion}) — กดอัปเดตได้ทันที";
            BannerUpdateLocalBtn.Visibility = Visibility.Visible;
            BannerUpdateSwarmBtn.Visibility = hasWorkers ? Visibility.Visible : Visibility.Collapsed;
            UpdateBanner.Visibility = Visibility.Visible;
        }
        else
        {
            UpdateCheckSummaryText.Text = $"ตรวจล่าสุด {timeStr} — คุณใช้เวอร์ชันล่าสุดแล้ว (v{res.CurrentVersion})";
            if (res.Manifest is not null)
            {
                ReleaseTitleText.Text = $"เวอร์ชันล่าสุด: v{res.Manifest.Version} (ตรงกับเครื่องนี้)";
                ReleaseMetaText.Text = $"เผยแพร่: {res.Manifest.PublishedAt}";
                ReleaseNotesBox.Text = string.IsNullOrWhiteSpace(res.Manifest.Notes) ? "(ไม่มี Release Notes)" : res.Manifest.Notes;
            }
            ApplyLocalUpdateBtn.IsEnabled = false;
            ApplySwarmUpdateBtn.IsEnabled = false;
            UpdateBanner.Visibility = Visibility.Collapsed;
        }
    }

    private void LoadSwarmSettingsIntoUi()
    {
        SwarmEnabledCheck.IsChecked = _settings.Swarm.Enabled;
        SwarmNodeNameBox.Text = _settings.Swarm.NodeName;
        SwarmPortBox.Text = _settings.Swarm.ListenPort.ToString();
        SwarmPriorityBox.Text = _settings.Swarm.PriorityBonus.ToString();
        SwarmAutoFailbackCheck.IsChecked = _settings.Swarm.AutoFailback;
        SwarmRolePrefCombo.SelectedIndex = _settings.Swarm.RolePreference switch
        {
            "PreferPrimary" => 1,
            "WorkerOnly" => 2,
            _ => 0
        };
        RefreshManualPeersList();
    }

    private void RefreshManualPeersList()
    {
        ManualPeersList.ItemsSource = null;
        ManualPeersList.ItemsSource = _settings.Swarm.ManualPeers.ToList();
    }

    private static SolidColorBrush FreezeBrush(string hex)
    {
        var brush = (SolidColorBrush)new BrushConverter().ConvertFromString(hex)!;
        brush.Freeze();
        return brush;
    }

    public void RestoreFromTray()
    {
        if (!IsVisible) Show();
        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
        Activate();
        Topmost = true;
        Topmost = false;
        Focus();
    }

    public async Task TriggerStartAllAsync()
    {
        SetGlobalBusy(true);
        try
        {
            await _services.StartAllAsync();
        }
        finally
        {
            SetGlobalBusy(false);
        }
    }

    public async Task TriggerStopAllAsync()
    {
        SetGlobalBusy(true);
        try
        {
            await _services.StopAllAsync();
        }
        finally
        {
            SetGlobalBusy(false);
        }
    }

    public async Task TriggerRestartAllAsync()
    {
        SetGlobalBusy(true);
        try
        {
            await _services.RestartAllAsync();
        }
        finally
        {
            SetGlobalBusy(false);
        }
    }

    public async Task TriggerRestartBotAsync()
    {
        await _services.RestartServiceAsync(ServiceKind.Bot);
    }

    public void OpenDashboardInBrowser()
    {
        OpenUrlOrPath(_env.DashboardPublicUrl);
    }

    public async Task QuitAsync()
    {
        if (_allowExit) return;
        _allowExit = true;

        _uiTimer.Stop();
        SetGlobalBusy(true);
        QuitBtn.IsEnabled = false;
        OverallBadgeText.Text = "กำลังปิดระบบ...";
        OverallDot.Fill = AmberBrush;
        OverallBadge.Background = AmberBg;

        try
        {
            await _services.ShutdownAsync();
        }
        catch (Exception ex)
        {
            _logs.Error(LogChannel.Launcher, $"เกิดข้อผิดพลาดระหว่างปิดระบบ: {ex.Message}");
        }

        if (Application.Current is App app)
        {
            app.CleanupAndShutdown();
        }
        else
        {
            Application.Current.Shutdown(0);
        }
    }

    private void SetGlobalBusy(bool busy)
    {
        StartAllBtn.IsEnabled = !busy;
        StopAllBtn.IsEnabled = !busy;
        RestartAllBtn.IsEnabled = !busy;
    }

    private void MainWindow_Closing(object? sender, CancelEventArgs e)
    {
        if (_allowExit || !_settings.MinimizeToTrayOnClose)
        {
            return;
        }

        e.Cancel = true;
        Hide();
        if (!_shownTrayBalloonOnce)
        {
            _shownTrayBalloonOnce = true;
            _tray.ShowBalloon("NaoBot ยังทำงานอยู่", "แอปถูกย่อลง System Tray แล้ว ดับเบิลคลิกไอคอนเพื่อเปิดคืน หรือคลิกขวาเพื่อออก");
        }
    }

    private void UpdateServiceCard(ServiceSnapshot snap)
    {
        var (label, fg, bg) = MapStateStyle(snap.State);
        switch (snap.Kind)
        {
            case ServiceKind.Ollama:
                OllamaBadge.Background = bg;
                OllamaDot.Fill = fg;
                OllamaStateText.Text = label;
                OllamaStateText.Foreground = fg;
                OllamaDetailText.Text = snap.DetailText;
                OllamaSecondaryText.Text = snap.SecondaryText;
                OllamaStartBtn.IsEnabled = snap.State is ServiceRunState.Stopped or ServiceRunState.Error;
                OllamaStopBtn.IsEnabled = snap.IsOwnedByLauncher && snap.State is ServiceRunState.Running or ServiceRunState.Starting;
                OllamaRestartBtn.IsEnabled = snap.IsOwnedByLauncher && snap.State is ServiceRunState.Running or ServiceRunState.Error;
                break;

            case ServiceKind.Voice:
                VoiceBadge.Background = bg;
                VoiceDot.Fill = fg;
                VoiceStateText.Text = label;
                VoiceStateText.Foreground = fg;
                VoiceDetailText.Text = snap.DetailText;
                VoiceSecondaryText.Text = snap.SecondaryText;
                VoiceStartBtn.IsEnabled = snap.State is ServiceRunState.Stopped or ServiceRunState.Error;
                VoiceStopBtn.IsEnabled = snap.IsOwnedByLauncher && snap.State is ServiceRunState.Running or ServiceRunState.Starting;
                VoiceRestartBtn.IsEnabled = snap.IsOwnedByLauncher && snap.State is ServiceRunState.Running or ServiceRunState.Error;
                break;

            case ServiceKind.Bot:
                BotBadge.Background = bg;
                BotDot.Fill = fg;
                BotStateText.Text = label;
                BotStateText.Foreground = fg;
                BotDetailText.Text = snap.DetailText;
                BotSecondaryText.Text = FormatBotSecondary(snap);
                BotStartBtn.IsEnabled = snap.State is ServiceRunState.Stopped or ServiceRunState.Error;
                BotStopBtn.IsEnabled = snap.State is ServiceRunState.Running or ServiceRunState.Starting or ServiceRunState.Building;
                BotRestartBtn.IsEnabled = snap.State is ServiceRunState.Running or ServiceRunState.Error or ServiceRunState.Stopped;
                break;
        }

        UpdateOverallStatus();
    }

    private void UpdateSwarmUi(SwarmClusterSnapshot snap)
    {
        // Header badge
        if (!snap.Enabled)
        {
            SwarmHeaderBadge.Background = GrayBg;
            SwarmHeaderBadgeText.Text = "Standalone";
            SwarmHeaderBadgeText.Foreground = MutedText;
        }
        else
        {
            var peerCount = snap.Peers.Count;
            var (text, fg, bg) = snap.LocalRole switch
            {
                SwarmRole.Primary => ($"Primary ★ ({peerCount + 1})", GoldBrush, AmberBg),
                SwarmRole.Worker => ($"Worker ⚡ ({peerCount + 1})", CyanBrush, CyanBg),
                SwarmRole.HandingOff => ("Handing Off...", AmberBrush, AmberBg),
                _ => ($"Electing... ({peerCount + 1})", AmberBrush, AmberBg)
            };
            SwarmHeaderBadge.Background = bg;
            SwarmHeaderBadgeText.Text = text;
            SwarmHeaderBadgeText.Foreground = fg;
        }

        SwarmStatusLine.Text = $"สถานะ: {snap.StatusText}" + (snap.LocalRouterPort > 0 ? $"  ·  Router 127.0.0.1:{snap.LocalRouterPort}" : "");

        if (snap.LocalNode is not null)
        {
            var hw = snap.LocalNode.Hardware;
            SwarmScoreText.Text = snap.LocalNode.EffectiveScore >= 0 ? snap.LocalNode.EffectiveScore.ToString() : "WorkerOnly";
            SwarmGpuText.Text = hw.HasNvidiaGpu
                ? $"GPU: {hw.GpuName} ({hw.GpuVramFreeGb:0.0}/{hw.GpuVramTotalGb:0.0} GB ว่าง)"
                : "GPU: CPU Only";
            SwarmRamCpuText.Text = $"RAM: {hw.SystemRamTotalGb:0.0} GB (ว่าง {hw.SystemRamFreeGb:0.0} GB) · CPU: {hw.CpuCores} threads";
        }

        var syncTime = snap.LastSyncUtc.HasValue ? snap.LastSyncUtc.Value.ToLocalTime().ToString("HH:mm:ss") : "-";
        var ver = string.IsNullOrEmpty(snap.StateVersion) ? "-" : snap.StateVersion;
        SwarmSyncText.Text = $"StateVersion: {ver}  |  Sync ล่าสุด: {syncTime}";

        // Pairing display
        if (snap.ActivePairing is not null)
        {
            PairingCodeDisplay.Text = snap.ActivePairing.Code;
            var left = snap.ActivePairing.ExpiresAtUtc - DateTimeOffset.UtcNow;
            var secs = Math.Max(0, (int)left.TotalSeconds);
            var eps = string.Join(", ", snap.ActivePairing.LocalEndpoints);
            PairingInfoText.Text = $"เหลือ {secs / 60}:{secs % 60:00} · โอกาสผิด {snap.ActivePairing.RemainingAttempts} ครั้ง · IP: {eps}";
            CancelPairingBtn.IsEnabled = true;
        }
        else
        {
            PairingCodeDisplay.Text = "------";
            PairingInfoText.Text = "กด 'สร้างรหัสจับคู่' เพื่อส่งให้เครื่องที่ 2 (หมดอายุใน 5 นาที)";
            CancelPairingBtn.IsEnabled = false;
        }

        // Routing stats
        var st = snap.RoutingStats;
        RoutingStatsLine1.Text = $"Chat: Local {st.LocalChatCount} · Worker {st.WorkerChatCount}  |  Memory: Local {st.LocalMemoryCount} · Worker {st.WorkerMemoryCount}";
        RoutingStatsLine2.Text = $"Vision: Local {st.LocalVisionCount} · Worker {st.WorkerVisionCount}  |  Voice: Local {st.LocalVoiceCount} · Worker {st.WorkerVoiceCount}  |  Failover: {st.FailoverCount}";

        // Cluster nodes list
        var rows = new List<ClusterNodeRow>();
        if (snap.LocalNode is not null)
        {
            rows.Add(ToRow(snap.LocalNode, isSelf: true));
        }
        foreach (var peer in snap.Peers)
        {
            rows.Add(ToRow(peer, isSelf: false));
        }
        ClusterNodesList.ItemsSource = rows;
    }

    private static ClusterNodeRow ToRow(SwarmNodeInfo n, bool isSelf)
    {
        var roleLabel = n.Role switch
        {
            SwarmRole.Primary => "★ Primary",
            SwarmRole.Worker => "⚡ Worker",
            SwarmRole.HandingOff => "HandingOff",
            SwarmRole.Candidate => "Candidate",
            _ => "Standalone"
        };
        var gpu = n.Hardware.HasNvidiaGpu ? $"{n.Hardware.GpuName} ({n.Hardware.GpuVramTotalGb:0}GB)" : "CPU Only";
        var svcs = $"O:{(n.OllamaOnline ? "ON" : "OFF")} V:{(n.VoiceOnline ? "ON" : "OFF")}";
        return new ClusterNodeRow(
            Name: isSelf ? $"{n.NodeName} (เครื่องนี้)" : n.NodeName,
            Role: roleLabel,
            AppVersion: $"v{n.AppVersion}",
            Score: n.EffectiveScore,
            Gpu: gpu,
            Services: svcs,
            Address: $"{n.Address}:{n.HttpPort}",
            StateVersion: string.IsNullOrEmpty(n.StateVersion) ? "-" : n.StateVersion);
    }

    private void UpdateOverallStatus()
    {
        var o = _services.GetSnapshot(ServiceKind.Ollama);
        var v = _services.GetSnapshot(ServiceKind.Voice);
        var b = _services.GetSnapshot(ServiceKind.Bot);

        bool anyError = o.State == ServiceRunState.Error || v.State == ServiceRunState.Error || b.State == ServiceRunState.Error;
        bool anyStarting = o.State is ServiceRunState.Starting or ServiceRunState.Building or ServiceRunState.Stopping
                           || v.State is ServiceRunState.Starting or ServiceRunState.Building or ServiceRunState.Stopping
                           || b.State is ServiceRunState.Starting or ServiceRunState.Building or ServiceRunState.Stopping;
        bool botUp = b.State == ServiceRunState.Running;
        bool ollamaUp = o.State is ServiceRunState.Running or ServiceRunState.External;

        if (anyError)
        {
            OverallBadge.Background = RedBg;
            OverallDot.Fill = RedBrush;
            OverallBadgeText.Text = "พบข้อผิดพลาด";
            OverallBadgeText.Foreground = RedBrush;
        }
        else if (anyStarting)
        {
            OverallBadge.Background = AmberBg;
            OverallDot.Fill = AmberBrush;
            OverallBadgeText.Text = "กำลังดำเนินการ...";
            OverallBadgeText.Foreground = AmberBrush;
        }
        else if (botUp && ollamaUp)
        {
            OverallBadge.Background = GreenBg;
            OverallDot.Fill = GreenBrush;
            OverallBadgeText.Text = "พร้อมใช้งาน";
            OverallBadgeText.Foreground = GreenBrush;
        }
        else if (botUp || ollamaUp || v.State is ServiceRunState.Running or ServiceRunState.External)
        {
            OverallBadge.Background = CyanBg;
            OverallDot.Fill = CyanBrush;
            OverallBadgeText.Text = "ทำงานบางส่วน";
            OverallBadgeText.Foreground = CyanBrush;
        }
        else
        {
            OverallBadge.Background = GrayBg;
            OverallDot.Fill = GrayBrush;
            OverallBadgeText.Text = "หยุดทำงานอยู่";
            OverallBadgeText.Foreground = MutedText;
        }
    }

    private static string FormatBotSecondary(ServiceSnapshot snap)
    {
        if (snap.State == ServiceRunState.Running && snap.StartedAtUtc.HasValue)
        {
            var elapsed = DateTimeOffset.UtcNow - snap.StartedAtUtc.Value;
            if (elapsed < TimeSpan.Zero) elapsed = TimeSpan.Zero;
            var uptime = elapsed.TotalHours >= 1
                ? $"{(int)elapsed.TotalHours}h {elapsed.Minutes:00}m {elapsed.Seconds:00}s"
                : $"{elapsed.Minutes:00}m {elapsed.Seconds:00}s";
            return $"Uptime {uptime} · PID {snap.Pid}";
        }
        return snap.SecondaryText;
    }

    private static (string Label, Brush Fg, Brush Bg) MapStateStyle(ServiceRunState state) => state switch
    {
        ServiceRunState.Running => ("Online", GreenBrush, GreenBg),
        ServiceRunState.External => ("External", CyanBrush, CyanBg),
        ServiceRunState.Building => ("Building", AmberBrush, AmberBg),
        ServiceRunState.Starting => ("Starting", AmberBrush, AmberBg),
        ServiceRunState.Stopping => ("Stopping", AmberBrush, AmberBg),
        ServiceRunState.Error => ("Error", RedBrush, RedBg),
        _ => ("Stopped", MutedText, GrayBg)
    };

    // ------------------------------------------------------------------
    // UI TIMER (BATCHED LOGS + LIVE UPTIME + PAIRING COUNTDOWN)
    // ------------------------------------------------------------------
    private int _uptimeTick;
    private void UiTimer_Tick(object? sender, EventArgs e)
    {
        _uptimeTick++;
        if (_uptimeTick % 6 == 0)
        {
            var bot = _services.GetSnapshot(ServiceKind.Bot);
            if (bot.State == ServiceRunState.Running && bot.StartedAtUtc.HasValue)
            {
                BotSecondaryText.Text = FormatBotSecondary(bot);
            }
            var swarmSnap = _swarm.GetSnapshot();
            if (swarmSnap.ActivePairing is not null)
            {
                UpdateSwarmUi(swarmSnap);
            }
        }

        List<LogEntry>? incoming = null;
        lock (_pendingLogLock)
        {
            if (_pendingLogEntries.Count > 0)
            {
                incoming = [.. _pendingLogEntries];
                _pendingLogEntries.Clear();
            }
        }

        if (_logDirty)
        {
            _logDirty = false;
            RebuildLogView();
            return;
        }

        if (incoming is null || incoming.Count == 0) return;

        var query = LogSearchBox.Text.Trim();
        var sb = new StringBuilder();
        foreach (var entry in incoming)
        {
            if (!MatchesActiveTab(entry.Channel)) continue;
            var line = entry.FormatLine();
            if (!string.IsNullOrEmpty(query) && !line.Contains(query, StringComparison.OrdinalIgnoreCase)) continue;
            sb.AppendLine(line);
        }

        if (sb.Length > 0)
        {
            if (LogTextBox.Text.Length > 250_000)
            {
                RebuildLogView();
                return;
            }
            LogTextBox.AppendText(sb.ToString());
            if (AutoScrollCheck.IsChecked == true)
            {
                LogTextBox.ScrollToEnd();
            }
        }
    }

    private void RebuildLogView()
    {
        IReadOnlyList<LogEntry> entries = _activeLogTab switch
        {
            "bot" => _logs.GetEntries(LogChannel.Bot),
            "voice" => _logs.GetEntries(LogChannel.Voice),
            "ollama" => _logs.GetEntries(LogChannel.Ollama),
            "swarm" => _logs.GetEntries(LogChannel.Swarm),
            "tools" => _logs.GetEntries([LogChannel.Launcher, LogChannel.Tools]),
            _ => _logs.GetEntries()
        };

        var query = LogSearchBox.Text.Trim();
        var sb = new StringBuilder();
        foreach (var entry in entries)
        {
            var line = entry.FormatLine();
            if (!string.IsNullOrEmpty(query) && !line.Contains(query, StringComparison.OrdinalIgnoreCase)) continue;
            sb.AppendLine(line);
        }

        LogTextBox.Text = sb.ToString();
        if (AutoScrollCheck.IsChecked == true)
        {
            LogTextBox.ScrollToEnd();
        }
    }

    private bool MatchesActiveTab(LogChannel channel) => _activeLogTab switch
    {
        "bot" => channel == LogChannel.Bot,
        "voice" => channel == LogChannel.Voice,
        "ollama" => channel == LogChannel.Ollama,
        "swarm" => channel == LogChannel.Swarm,
        "tools" => channel is LogChannel.Launcher or LogChannel.Tools,
        _ => true
    };

    // ------------------------------------------------------------------
    // VIEW SWITCHER & OVERVIEW EVENTS
    // ------------------------------------------------------------------
    private void ViewOverviewBtn_Click(object sender, RoutedEventArgs e) => SwitchView("overview");
    private void ViewSwarmBtn_Click(object sender, RoutedEventArgs e) => SwitchView("swarm");
    private void ViewUpdateBtn_Click(object sender, RoutedEventArgs e) => SwitchView("update");
    private void SwarmHeaderBadge_Click(object sender, MouseButtonEventArgs e) => SwitchView("swarm");

    private void SwitchView(string view)
    {
        var primary = (Style)Application.Current.Resources["PrimaryButton"];
        var dark = (Style)Application.Current.Resources["DarkButton"];

        OverviewPanel.Visibility = view == "overview" ? Visibility.Visible : Visibility.Collapsed;
        SwarmPanel.Visibility = view == "swarm" ? Visibility.Visible : Visibility.Collapsed;
        UpdatePanel.Visibility = view == "update" ? Visibility.Visible : Visibility.Collapsed;
        ViewOverviewBtn.Style = view == "overview" ? primary : dark;
        ViewSwarmBtn.Style = view == "swarm" ? primary : dark;
        ViewUpdateBtn.Style = view == "update" ? primary : dark;
    }

    // ------------------------------------------------------------------
    // UPDATE EVENTS
    // ------------------------------------------------------------------
    private void SaveUpdateSettingsBtn_Click(object sender, RoutedEventArgs e)
    {
        _settings.Update.GitHubRepo = UpdateRepoBox.Text.Trim();
        _settings.Update.AutoCheckEnabled = UpdateAutoCheckBox.IsChecked == true;
        _settings.Update.AutoUpdateWhenIdle = UpdateAutoIdleBox.IsChecked == true;
        _settings.Update.IncludePrereleases = UpdatePrereleaseBox.IsChecked == true;
        if (!string.IsNullOrWhiteSpace(UpdateTokenBox.Password))
        {
            try
            {
                _settings.Update.EncryptedGitHubToken = DpapiSecretStore.ProtectToBase64(UpdateTokenBox.Password.Trim());
                UpdateTokenBox.Clear();
            }
            catch (Exception ex)
            {
                UpdateProgressText.Text = $"เข้ารหัส Token ไม่สำเร็จ: {ex.Message}";
                return;
            }
        }
        _settings.Update.EnsureDefaults();
        SaveSettingsSafe();
        LoadUpdateSettingsIntoUi();
        UpdateProgressText.Text = "บันทึกการตั้งค่าอัปเดตเรียบร้อยแล้ว";
    }

    private void ClearUpdateTokenBtn_Click(object sender, RoutedEventArgs e)
    {
        _settings.Update.EncryptedGitHubToken = string.Empty;
        UpdateTokenBox.Clear();
        SaveSettingsSafe();
        LoadUpdateSettingsIntoUi();
        UpdateProgressText.Text = "ล้าง GitHub Token เรียบร้อยแล้ว";
    }

    private async void CheckUpdateBtn_Click(object sender, RoutedEventArgs e)
    {
        CheckUpdateBtn.IsEnabled = false;
        UpdateProgressText.Text = "กำลังตรวจสอบ Release ล่าสุดจาก GitHub...";
        try
        {
            await _updater.CheckNowAsync(silent: false);
            UpdateProgressText.Text = "ตรวจสอบเรียบร้อยแล้ว";
        }
        finally
        {
            CheckUpdateBtn.IsEnabled = true;
        }
    }

    private async void ApplyLocalUpdateBtn_Click(object sender, RoutedEventArgs e)
    {
        var check = _updater.LastResult;
        if (check is null || !check.UpdateAvailable) return;
        ApplyLocalUpdateBtn.IsEnabled = false;
        ApplySwarmUpdateBtn.IsEnabled = false;
        BannerUpdateLocalBtn.IsEnabled = false;
        BannerUpdateSwarmBtn.IsEnabled = false;
        SwitchView("update");

        bool ok = await _updater.DownloadAndApplyLocalAsync(check, startMinimizedAfter: !IsVisible);
        if (!ok)
        {
            ApplyLocalUpdateBtn.IsEnabled = true;
            ApplySwarmUpdateBtn.IsEnabled = _swarm.GetSnapshot().Peers.Count > 0;
            BannerUpdateLocalBtn.IsEnabled = true;
            BannerUpdateSwarmBtn.IsEnabled = true;
        }
    }

    private async void ApplySwarmUpdateBtn_Click(object sender, RoutedEventArgs e)
    {
        var check = _updater.LastResult;
        if (check is null || !check.UpdateAvailable) return;
        ApplyLocalUpdateBtn.IsEnabled = false;
        ApplySwarmUpdateBtn.IsEnabled = false;
        BannerUpdateLocalBtn.IsEnabled = false;
        BannerUpdateSwarmBtn.IsEnabled = false;
        SwitchView("update");

        bool ok = await _updater.RunSwarmRollingUpdateAsync(check, startMinimizedAfter: !IsVisible);
        if (!ok)
        {
            ApplyLocalUpdateBtn.IsEnabled = true;
            ApplySwarmUpdateBtn.IsEnabled = _swarm.GetSnapshot().Peers.Count > 0;
            BannerUpdateLocalBtn.IsEnabled = true;
            BannerUpdateSwarmBtn.IsEnabled = true;
        }
    }

    private async void StartAllBtn_Click(object sender, RoutedEventArgs e) => await TriggerStartAllAsync();
    private async void StopAllBtn_Click(object sender, RoutedEventArgs e) => await TriggerStopAllAsync();
    private async void RestartAllBtn_Click(object sender, RoutedEventArgs e) => await TriggerRestartAllAsync();
    private void OpenDashboardBtn_Click(object sender, RoutedEventArgs e) => OpenDashboardInBrowser();

    private async void OllamaStartBtn_Click(object sender, RoutedEventArgs e) => await _services.StartServiceAsync(ServiceKind.Ollama);
    private async void OllamaStopBtn_Click(object sender, RoutedEventArgs e) => await _services.StopServiceAsync(ServiceKind.Ollama);
    private async void OllamaRestartBtn_Click(object sender, RoutedEventArgs e) => await _services.RestartServiceAsync(ServiceKind.Ollama);

    private async void VoiceStartBtn_Click(object sender, RoutedEventArgs e) => await _services.StartServiceAsync(ServiceKind.Voice);
    private async void VoiceStopBtn_Click(object sender, RoutedEventArgs e) => await _services.StopServiceAsync(ServiceKind.Voice);
    private async void VoiceRestartBtn_Click(object sender, RoutedEventArgs e) => await _services.RestartServiceAsync(ServiceKind.Voice);

    private async void BotStartBtn_Click(object sender, RoutedEventArgs e) => await _services.StartServiceAsync(ServiceKind.Bot);
    private async void BotStopBtn_Click(object sender, RoutedEventArgs e) => await _services.StopServiceAsync(ServiceKind.Bot);
    private async void BotRestartBtn_Click(object sender, RoutedEventArgs e) => await _services.RestartServiceAsync(ServiceKind.Bot);

    // ------------------------------------------------------------------
    // SWARM EVENTS
    // ------------------------------------------------------------------
    private async void SwarmSaveApplyBtn_Click(object sender, RoutedEventArgs e)
    {
        SwarmSaveApplyBtn.IsEnabled = false;
        try
        {
            var s = _settings.Swarm;
            s.Enabled = SwarmEnabledCheck.IsChecked == true;
            s.NodeName = string.IsNullOrWhiteSpace(SwarmNodeNameBox.Text) ? Environment.MachineName : SwarmNodeNameBox.Text.Trim();
            if (int.TryParse(SwarmPortBox.Text.Trim(), out var port) && port is >= 1024 and <= 65535) s.ListenPort = port;
            if (int.TryParse(SwarmPriorityBox.Text.Trim(), out var bonus)) s.PriorityBonus = Math.Clamp(bonus, -500, 2000);
            s.AutoFailback = SwarmAutoFailbackCheck.IsChecked == true;
            if (SwarmRolePrefCombo.SelectedItem is ComboBoxItem item && item.Tag is string tag) s.RolePreference = tag;
            if (s.Enabled && string.IsNullOrWhiteSpace(s.ClusterKey)) s.ClusterKey = SwarmCrypto.GenerateClusterKey();
            s.EnsureDefaults();
            SaveSettingsSafe();

            if (s.Enabled)
            {
                await _swarm.StopAsync();
                await _swarm.StartAsync();
            }
            else
            {
                await _swarm.StopAsync();
            }
            UpdateSwarmUi(_swarm.GetSnapshot());
        }
        catch (Exception ex)
        {
            _logs.Error(LogChannel.Swarm, $"บันทึก/เปิดใช้งาน Swarm ไม่สำเร็จ: {ex.Message}");
            SwarmStatusLine.Text = $"ผิดพลาด: {ex.Message}";
        }
        finally
        {
            SwarmSaveApplyBtn.IsEnabled = true;
        }
    }

    private async void CreatePairingBtn_Click(object sender, RoutedEventArgs e)
    {
        if (!_swarm.IsRunning)
        {
            _settings.Swarm.Enabled = true;
            if (string.IsNullOrWhiteSpace(_settings.Swarm.ClusterKey))
            {
                _settings.Swarm.ClusterKey = SwarmCrypto.GenerateClusterKey();
            }
            SwarmEnabledCheck.IsChecked = true;
            SaveSettingsSafe();
            await _swarm.StartAsync();
        }
        _swarm.StartPairingCode();
        UpdateSwarmUi(_swarm.GetSnapshot());
    }

    private void CancelPairingBtn_Click(object sender, RoutedEventArgs e)
    {
        _swarm.CancelPairingCode();
        UpdateSwarmUi(_swarm.GetSnapshot());
    }

    private async void ScanLanPairBtn_Click(object sender, RoutedEventArgs e)
    {
        ScanLanPairBtn.IsEnabled = false;
        JoinResultText.Foreground = MutedText;
        JoinResultText.Text = "กำลังสแกนหาเครื่องที่เปิด Pairing Code บน LAN...";
        try
        {
            var hosts = await SwarmDiscovery.ScanForPairingHostsAsync(_settings.Swarm.DiscoveryPort, 3500);
            if (hosts.Count == 0)
            {
                JoinResultText.Foreground = AmberBrush;
                JoinResultText.Text = "ไม่พบเครื่องที่เปิด Pairing Code บน LAN — ลองกรอก IP:Port เองได้";
            }
            else
            {
                JoinHostBox.Text = hosts[0].Endpoint;
                JoinResultText.Foreground = GreenBrush;
                JoinResultText.Text = $"พบ {hosts[0].NodeName} ({hosts[0].Endpoint})";
            }
        }
        finally
        {
            ScanLanPairBtn.IsEnabled = true;
        }
    }

    private async void JoinSwarmBtn_Click(object sender, RoutedEventArgs e)
    {
        JoinSwarmBtn.IsEnabled = false;
        JoinResultText.Foreground = MutedText;
        JoinResultText.Text = "กำลังเชื่อมต่อและถอดรหัสการตั้งค่าจากเครื่องหลัก...";
        try
        {
            var bundle = await SwarmPairingManager.JoinClusterWithCodeAsync(
                JoinHostBox.Text,
                JoinCodeBox.Text,
                _settings.Swarm.NodeId,
                _settings.Swarm.NodeName,
                _settings.Swarm.ListenPort);

            _settings.Swarm.Enabled = true;
            _settings.Swarm.ClusterKey = bundle.ClusterKey;
            _swarm.AddManualPeer(bundle.PrimaryAddress);
            if (!string.IsNullOrEmpty(bundle.EnvContent))
            {
                await File.WriteAllTextAsync(Path.Combine(_env.ProjectRoot, ".env"), bundle.EnvContent, Encoding.UTF8);
            }
            if (!string.IsNullOrEmpty(bundle.InitialSyncZipBase64))
            {
                await _services.StopBotAsync();
                await SwarmStateSync.ApplySyncBundleAsync(_env.ProjectRoot, Convert.FromBase64String(bundle.InitialSyncZipBase64));
            }
            SaveSettingsSafe();
            LoadSwarmSettingsIntoUi();

            await _swarm.StopAsync();
            await _swarm.StartAsync();

            JoinResultText.Foreground = GreenBrush;
            JoinResultText.Text = $"เข้าร่วม Swarm ของ {bundle.PrimaryNodeName} สำเร็จแล้ว!";
        }
        catch (Exception ex)
        {
            JoinResultText.Foreground = RedBrush;
            JoinResultText.Text = $"เข้าร่วมไม่สำเร็จ: {ex.Message}";
        }
        finally
        {
            JoinSwarmBtn.IsEnabled = true;
        }
    }

    private void AddPeerBtn_Click(object sender, RoutedEventArgs e)
    {
        var ep = ManualPeerBox.Text.Trim();
        if (string.IsNullOrEmpty(ep)) return;
        _swarm.AddManualPeer(ep);
        SaveSettingsSafe();
        ManualPeerBox.Clear();
        RefreshManualPeersList();
    }

    private void RemovePeerBtn_Click(object sender, RoutedEventArgs e)
    {
        if (ManualPeersList.SelectedItem is string ep)
        {
            _swarm.RemoveManualPeer(ep);
            SaveSettingsSafe();
            RefreshManualPeersList();
        }
    }

    private async void SyncNowBtn_Click(object sender, RoutedEventArgs e)
    {
        SyncNowBtn.IsEnabled = false;
        try
        {
            await _swarm.SyncNowAsync();
        }
        finally
        {
            SyncNowBtn.IsEnabled = true;
        }
    }

    private async void ForcePrimaryBtn_Click(object sender, RoutedEventArgs e)
    {
        ForcePrimaryBtn.IsEnabled = false;
        try
        {
            var (_, msg) = await _swarm.ForceBecomePrimaryAsync();
            SwarmStatusLine.Text = msg;
        }
        finally
        {
            ForcePrimaryBtn.IsEnabled = true;
        }
    }

    // ------------------------------------------------------------------
    // GENERAL SETTINGS & TOOL EVENTS
    // ------------------------------------------------------------------
    private void IncludeVoiceCheck_Changed(object sender, RoutedEventArgs e)
    {
        if (_isInitializing) return;
        _settings.IncludeVoiceInStartAll = IncludeVoiceCheck.IsChecked == true;
        SaveSettingsSafe();
    }

    private void SettingsCheck_Changed(object sender, RoutedEventArgs e)
    {
        if (_isInitializing) return;
        _settings.AutoStartOnLaunch = AutoStartCheck.IsChecked == true;
        _settings.AutoRestartOnCrash = AutoRestartCheck.IsChecked == true;
        SaveSettingsSafe();
    }

    private void StartupCheck_Click(object sender, RoutedEventArgs e)
    {
        if (_isInitializing) return;
        bool wantEnabled = StartupCheck.IsChecked == true;
        try
        {
            var exePath = Environment.ProcessPath ?? Path.Combine(AppContext.BaseDirectory, "NaoBotLauncher.exe");
            StartupRegistry.SetEnabled(wantEnabled, exePath);
            _logs.Info(LogChannel.Launcher, wantEnabled
                ? "เปิดใช้งาน 'รันพร้อม Windows (Tray)' แล้ว"
                : "ปิดใช้งาน 'รันพร้อม Windows (Tray)' แล้ว");
        }
        catch (Exception ex)
        {
            StartupCheck.IsChecked = !wantEnabled;
            _logs.Error(LogChannel.Launcher, $"ตั้งค่า Windows Startup ไม่สำเร็จ: {ex.Message}");
        }
    }

    private void BotModeCombo_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_isInitializing) return;
        if (BotModeCombo.SelectedItem is ComboBoxItem item && item.Tag is string tag)
        {
            _settings.BotMode = tag == "dev" ? "dev" : "prod";
            SaveSettingsSafe();
            _services.NotifySettingsChanged();
            _logs.Info(LogChannel.Launcher, $"เปลี่ยนโหมด Bot เป็น {_settings.BotMode} (มีผลเมื่อ Start/Restart Bot ครั้งถัดไป)");
        }
    }

    private void SaveSettingsSafe()
    {
        try
        {
            _settings.Save(_settingsPath);
        }
        catch (Exception ex)
        {
            _logs.Error(LogChannel.Launcher, $"บันทึกการตั้งค่าไม่สำเร็จ: {ex.Message}");
        }
    }

    private async void BuildBotBtn_Click(object sender, RoutedEventArgs e)
    {
        BuildBotBtn.IsEnabled = false;
        SelectLogTab("tools");
        try
        {
            await _services.RunBuildBotAsync();
        }
        finally
        {
            BuildBotBtn.IsEnabled = true;
        }
    }

    private async void DeployCmdsBtn_Click(object sender, RoutedEventArgs e)
    {
        DeployCmdsBtn.IsEnabled = false;
        SelectLogTab("tools");
        try
        {
            await _services.RunDeployCommandsAsync();
        }
        finally
        {
            DeployCmdsBtn.IsEnabled = true;
        }
    }

    private void OpenFolderBtn_Click(object sender, RoutedEventArgs e) => OpenUrlOrPath(_env.ProjectRoot);

    private void OpenEnvBtn_Click(object sender, RoutedEventArgs e)
    {
        var envPath = Path.Combine(_env.ProjectRoot, ".env");
        if (File.Exists(envPath))
        {
            OpenUrlOrPath("notepad.exe", $"\"{envPath}\"");
        }
        else
        {
            _logs.Warn(LogChannel.Launcher, $"ไม่พบไฟล์ .env ที่ {envPath}");
        }
    }

    private void OpenLogsBtn_Click(object sender, RoutedEventArgs e)
    {
        Directory.CreateDirectory(_logs.LogDirectory);
        OpenUrlOrPath(_logs.LogDirectory);
    }

    private async void QuitBtn_Click(object sender, RoutedEventArgs e) => await QuitAsync();

    private void LogTab_Click(object sender, RoutedEventArgs e)
    {
        if (sender is Button btn && btn.Tag is string tag)
        {
            SelectLogTab(tag);
        }
    }

    private void SelectLogTab(string tag)
    {
        _activeLogTab = tag;
        var primary = (Style)Application.Current.Resources["PrimaryButton"];
        var dark = (Style)Application.Current.Resources["DarkButton"];

        TabAllBtn.Style = tag == "all" ? primary : dark;
        TabBotBtn.Style = tag == "bot" ? primary : dark;
        TabVoiceBtn.Style = tag == "voice" ? primary : dark;
        TabOllamaBtn.Style = tag == "ollama" ? primary : dark;
        TabSwarmBtn.Style = tag == "swarm" ? primary : dark;
        TabToolsBtn.Style = tag == "tools" ? primary : dark;

        _logDirty = true;
    }

    private void LogSearchBox_TextChanged(object sender, TextChangedEventArgs e) => _logDirty = true;

    private void CopyLogsBtn_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            Clipboard.SetText(LogTextBox.Text);
            _logs.Info(LogChannel.Launcher, "คัดลอก Log ไปยัง Clipboard แล้ว");
        }
        catch (Exception ex)
        {
            _logs.Warn(LogChannel.Launcher, $"คัดลอก Log ไม่สำเร็จ: {ex.Message}");
        }
    }

    private void ClearLogsBtn_Click(object sender, RoutedEventArgs e)
    {
        switch (_activeLogTab)
        {
            case "bot": _logs.ClearMemory(LogChannel.Bot); break;
            case "voice": _logs.ClearMemory(LogChannel.Voice); break;
            case "ollama": _logs.ClearMemory(LogChannel.Ollama); break;
            case "swarm": _logs.ClearMemory(LogChannel.Swarm); break;
            case "tools":
                _logs.ClearMemory(LogChannel.Launcher);
                _logs.ClearMemory(LogChannel.Tools);
                break;
            default: _logs.ClearMemory(); break;
        }
        _logDirty = true;
    }

    private void OpenUrlOrPath(string target, string? args = null)
    {
        try
        {
            var psi = args is null
                ? new ProcessStartInfo(target) { UseShellExecute = true }
                : new ProcessStartInfo(target, args) { UseShellExecute = true };
            Process.Start(psi);
        }
        catch (Exception ex)
        {
            _logs.Error(LogChannel.Launcher, $"เปิด '{target}' ไม่สำเร็จ: {ex.Message}");
        }
    }
}
