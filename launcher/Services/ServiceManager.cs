using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using NaoBotLauncher.Infrastructure;
using NaoBotLauncher.Swarm;

namespace NaoBotLauncher.Services;

public enum ServiceKind
{
    Ollama,
    Voice,
    Bot
}

public enum ServiceRunState
{
    Stopped,
    Building,
    Starting,
    Running,
    External,
    Stopping,
    Error
}

public sealed record ServiceSnapshot(
    ServiceKind Kind,
    ServiceRunState State,
    string DetailText,
    string SecondaryText,
    bool IsOwnedByLauncher,
    DateTimeOffset? StartedAtUtc,
    int? Pid,
    string? LastError);

public sealed class ServiceManager : IAsyncDisposable
{
    private readonly EnvConfig _env;
    private readonly LauncherSettings _settings;
    private readonly LogManager _logs;
    private readonly JobObjectManager? _jobObject;
    private readonly HttpClient _http;
    private readonly CancellationTokenSource _lifetimeCts = new();
    private readonly Task _pollTask;

    private readonly SemaphoreSlim _ollamaLock = new(1, 1);
    private readonly SemaphoreSlim _voiceLock = new(1, 1);
    private readonly SemaphoreSlim _botLock = new(1, 1);
    private readonly SemaphoreSlim _toolsLock = new(1, 1);

    private readonly RestartBackoffPolicy _ollamaBackoff = new();
    private readonly RestartBackoffPolicy _voiceBackoff = new();
    private readonly RestartBackoffPolicy _botBackoff = new();

    private readonly object _stateLock = new();
    private readonly Dictionary<ServiceKind, ServiceSnapshot> _snapshots = new();
    private readonly Dictionary<ServiceKind, Process?> _procs = new();
    private readonly Dictionary<ServiceKind, long> _procTokens = new();
    private readonly Dictionary<ServiceKind, bool> _userStopped = new();
    private readonly Dictionary<ServiceKind, CancellationTokenSource?> _restartCts = new();
    private long _nextToken = 1;
    private volatile bool _isShuttingDown;

    public event Action<ServiceSnapshot>? SnapshotChanged;
    public event Action<string, string, bool>? NotificationRequested;

    public EnvConfig Env => _env;
    public LauncherSettings Settings => _settings;

    public ServiceManager(EnvConfig env, LauncherSettings settings, LogManager logs)
    {
        _env = env;
        _settings = settings;
        _logs = logs;
        _http = new HttpClient { Timeout = TimeSpan.FromSeconds(3) };

        try
        {
            _jobObject = new JobObjectManager();
        }
        catch (Exception ex)
        {
            _logs.Warn(LogChannel.Launcher, $"ไม่สามารถสร้าง Windows Job Object ได้: {ex.Message}");
        }

        _snapshots[ServiceKind.Ollama] = new ServiceSnapshot(
            ServiceKind.Ollama, ServiceRunState.Stopped, $"โมเดล: {_env.OllamaModel}", _env.OllamaHost, false, null, null, null);
        _snapshots[ServiceKind.Voice] = new ServiceSnapshot(
            ServiceKind.Voice, ServiceRunState.Stopped, "STT: - | TTS: -", _env.VoiceServiceUrl, false, null, null, null);
        _snapshots[ServiceKind.Bot] = new ServiceSnapshot(
            ServiceKind.Bot, ServiceRunState.Stopped, FormatBotMode(), "ยังไม่เริ่มทำงาน", false, null, null, null);

        foreach (var k in Enum.GetValues<ServiceKind>())
        {
            _procs[k] = null;
            _procTokens[k] = 0;
            _userStopped[k] = false;
            _restartCts[k] = null;
        }

        _pollTask = Task.Run(() => PollLoopAsync(_lifetimeCts.Token));
    }

    public ServiceSnapshot GetSnapshot(ServiceKind kind)
    {
        lock (_stateLock)
        {
            return _snapshots[kind];
        }
    }

    public void NotifySettingsChanged()
    {
        var bot = GetSnapshot(ServiceKind.Bot);
        if (bot.State == ServiceRunState.Stopped || bot.State == ServiceRunState.Error)
        {
            SetSnapshot(bot with { DetailText = FormatBotMode() });
        }
    }

    private SwarmCoordinator? _swarm;
    private int _botControlPort;
    private string _botControlToken = string.Empty;

    public bool IsOllamaHealthy => GetSnapshot(ServiceKind.Ollama).State is ServiceRunState.Running or ServiceRunState.External;
    public bool IsVoiceHealthy => GetSnapshot(ServiceKind.Voice).State is ServiceRunState.Running or ServiceRunState.External;
    public bool IsBotActive => GetSnapshot(ServiceKind.Bot).State is ServiceRunState.Running or ServiceRunState.Starting or ServiceRunState.Building;

    public void AttachSwarm(SwarmCoordinator swarm) => _swarm = swarm;

    public async Task<BotIdleStatus?> GetBotIdleStatusAsync()
    {
        if (_botControlPort <= 0 || string.IsNullOrEmpty(_botControlToken) || !IsBotActive) return null;
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, $"http://127.0.0.1:{_botControlPort}/internal/swarm-idle");
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _botControlToken);
            using var resp = await _http.SendAsync(req).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode) return null;
            return await resp.Content.ReadFromJsonAsync<BotIdleStatus>().ConfigureAwait(false);
        }
        catch
        {
            return null;
        }
    }

    public async Task<string?> RequestBotDbSnapshotAsync()
    {
        if (_botControlPort <= 0 || string.IsNullOrEmpty(_botControlToken) || !IsBotActive) return null;
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, $"http://127.0.0.1:{_botControlPort}/internal/db-snapshot");
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _botControlToken);
            using var resp = await _http.SendAsync(req).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode) return null;
            await using var stream = await resp.Content.ReadAsStreamAsync().ConfigureAwait(false);
            using var doc = await JsonDocument.ParseAsync(stream).ConfigureAwait(false);
            if (doc.RootElement.TryGetProperty("path", out var p)) return p.GetString();
        }
        catch
        {
            // Fall back to direct file copy when hook is unavailable.
        }
        return null;
    }

    private static int FindFreeLocalPort()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        return ((IPEndPoint)listener.LocalEndpoint).Port;
    }

    public async Task StartAllAsync()
    {
        _logs.Info(LogChannel.Launcher, "กำลังเริ่มทำงานทั้งหมด (Start All)...");
        await StartOllamaAsync().ConfigureAwait(false);

        if (_settings.IncludeVoiceInStartAll)
        {
            await StartVoiceAsync().ConfigureAwait(false);
        }
        else
        {
            _logs.Info(LogChannel.Launcher, "ข้าม Voice-Service ตามตัวเลือกประหยัด VRAM (ปิด 'รวมใน Start All')");
        }

        if (_settings.Swarm.Enabled && _swarm is not null)
        {
            _logs.Info(LogChannel.Swarm, "โหมด Swarm เปิดอยู่ — ให้ Swarm Coordinator เป็นผู้เลือกว่าเครื่องนี้จะเปิด Discord Bot หรือเป็น Worker");
            await _swarm.StartAsync().ConfigureAwait(false);
        }
        else
        {
            await StartBotAsync().ConfigureAwait(false);
        }
    }

    public async Task StopAllAsync()
    {
        _logs.Info(LogChannel.Launcher, "กำลังหยุดบริการทั้งหมด...");
        if (_swarm is not null && _swarm.IsRunning)
        {
            await _swarm.StopAsync().ConfigureAwait(false);
        }
        await StopBotAsync().ConfigureAwait(false);
        await StopVoiceAsync().ConfigureAwait(false);
        await StopOllamaAsync().ConfigureAwait(false);
        _logs.Info(LogChannel.Launcher, "หยุดบริการทั้งหมดเรียบร้อยแล้ว");
    }

    public async Task RestartAllAsync()
    {
        _logs.Info(LogChannel.Launcher, "กำลังรีสตาร์ตระบบทั้งหมด...");
        await StopAllAsync().ConfigureAwait(false);
        await Task.Delay(500).ConfigureAwait(false);
        await StartAllAsync().ConfigureAwait(false);
    }

    public async Task StartServiceAsync(ServiceKind kind) =>
        await (kind switch
        {
            ServiceKind.Ollama => StartOllamaAsync(),
            ServiceKind.Voice => StartVoiceAsync(),
            ServiceKind.Bot => StartBotAsync(),
            _ => Task.CompletedTask
        }).ConfigureAwait(false);

    public async Task StopServiceAsync(ServiceKind kind) =>
        await (kind switch
        {
            ServiceKind.Ollama => StopOllamaAsync(),
            ServiceKind.Voice => StopVoiceAsync(),
            ServiceKind.Bot => StopBotAsync(),
            _ => Task.CompletedTask
        }).ConfigureAwait(false);

    public async Task RestartServiceAsync(ServiceKind kind)
    {
        await StopServiceAsync(kind).ConfigureAwait(false);
        await Task.Delay(400).ConfigureAwait(false);
        await StartServiceAsync(kind).ConfigureAwait(false);
    }

    public async Task<(bool Success, string Summary)> RunBuildBotAsync()
    {
        return await RunBotNpmScriptAsync("build", "Build Bot").ConfigureAwait(false);
    }

    public async Task<(bool Success, string Summary)> RunDeployCommandsAsync()
    {
        return await RunBotNpmScriptAsync("deploy-commands", "Deploy Slash Commands").ConfigureAwait(false);
    }

    // ------------------------------------------------------------------
    // OLLAMA
    // ------------------------------------------------------------------
    public async Task StartOllamaAsync()
    {
        await _ollamaLock.WaitAsync().ConfigureAwait(false);
        try
        {
            CancelPendingRestart(ServiceKind.Ollama);
            SetUserStopped(ServiceKind.Ollama, false);

            if (await ProbeOllamaVersionAsync().ConfigureAwait(false))
            {
                var owned = GetOwnedProcess(ServiceKind.Ollama);
                if (owned is null || owned.HasExited)
                {
                    _logs.Info(LogChannel.Ollama, $"ตรวจพบ Ollama รันอยู่แล้วที่ {_env.OllamaHost} (External)");
                    var psInfo = await ProbeOllamaPsAsync().ConfigureAwait(false);
                    SetSnapshot(new ServiceSnapshot(
                        ServiceKind.Ollama, ServiceRunState.External, psInfo, "รันจากภายนอก (ไม่ปิดอัตโนมัติ)", false, null, null, null));
                }
                else
                {
                    var psInfo = await ProbeOllamaPsAsync().ConfigureAwait(false);
                    SetSnapshot(GetSnapshot(ServiceKind.Ollama) with
                    {
                        State = ServiceRunState.Running,
                        DetailText = psInfo,
                        SecondaryText = $"PID {owned.Id} · {_env.OllamaHost}",
                        LastError = null
                    });
                }
                return;
            }

            var ollamaExe = ResolveOllamaExecutable();
            if (ollamaExe is null)
            {
                const string err = "ไม่พบ ollama.exe ใน PATH หรือ %LOCALAPPDATA%\\Programs\\Ollama";
                _logs.Error(LogChannel.Ollama, err);
                SetSnapshot(new ServiceSnapshot(
                    ServiceKind.Ollama, ServiceRunState.Error, $"โมเดล: {_env.OllamaModel}", err, false, null, null, err));
                return;
            }

            SetSnapshot(new ServiceSnapshot(
                ServiceKind.Ollama, ServiceRunState.Starting, "กำลังเริ่ม ollama serve...", _env.OllamaHost, true, null, null, null));
            _logs.Info(LogChannel.Ollama, $"กำลังรัน: {ollamaExe} serve");

            var psi = new ProcessStartInfo(ollamaExe, "serve")
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            };

            var (proc, token) = SpawnManagedProcess(ServiceKind.Ollama, psi, LogChannel.Ollama);
            if (proc is null)
            {
                return;
            }

            for (int i = 0; i < 30; i++)
            {
                if (_isShuttingDown || IsUserStopped(ServiceKind.Ollama) || proc.HasExited) break;
                if (await ProbeOllamaVersionAsync().ConfigureAwait(false))
                {
                    var psInfo = await ProbeOllamaPsAsync().ConfigureAwait(false);
                    _logs.Info(LogChannel.Ollama, "Ollama พร้อมใช้งานแล้ว");
                    SetSnapshot(new ServiceSnapshot(
                        ServiceKind.Ollama, ServiceRunState.Running, psInfo, $"PID {proc.Id} · {_env.OllamaHost}", true, DateTimeOffset.UtcNow, proc.Id, null));
                    return;
                }
                await Task.Delay(500).ConfigureAwait(false);
            }

            if (IsCurrentToken(ServiceKind.Ollama, token) && !proc.HasExited)
            {
                SetSnapshot(GetSnapshot(ServiceKind.Ollama) with
                {
                    State = ServiceRunState.Error,
                    SecondaryText = "รอการตอบกลับ /api/version เกินเวลา 15 วินาที",
                    LastError = "Startup timeout"
                });
                _logs.Warn(LogChannel.Ollama, "Ollama ยังไม่ตอบ /api/version ภายใน 15 วินาที");
            }
        }
        finally
        {
            _ollamaLock.Release();
        }
    }

    public async Task StopOllamaAsync()
    {
        await _ollamaLock.WaitAsync().ConfigureAwait(false);
        try
        {
            CancelPendingRestart(ServiceKind.Ollama);
            SetUserStopped(ServiceKind.Ollama, true);
            _ollamaBackoff.Reset();

            var proc = DetachOwnedProcess(ServiceKind.Ollama);
            if (proc is null)
            {
                if (await ProbeOllamaVersionAsync().ConfigureAwait(false))
                {
                    _logs.Info(LogChannel.Ollama, "Ollama ถูกรันจากภายนอก จะไม่ปิดอัตโนมัติ");
                    var psInfo = await ProbeOllamaPsAsync().ConfigureAwait(false);
                    SetSnapshot(new ServiceSnapshot(
                        ServiceKind.Ollama, ServiceRunState.External, psInfo, "รันจากภายนอก (ไม่ปิดอัตโนมัติ)", false, null, null, null));
                }
                else
                {
                    SetSnapshot(new ServiceSnapshot(
                        ServiceKind.Ollama, ServiceRunState.Stopped, $"โมเดล: {_env.OllamaModel}", _env.OllamaHost, false, null, null, null));
                }
                return;
            }

            SetSnapshot(GetSnapshot(ServiceKind.Ollama) with { State = ServiceRunState.Stopping, SecondaryText = "กำลังปิด..." });
            _logs.Info(LogChannel.Ollama, $"กำลังหยุด Ollama (PID {proc.Id})...");
            await JobObjectManager.KillProcessTreeAsync(proc).ConfigureAwait(false);
            proc.Dispose();
            SetSnapshot(new ServiceSnapshot(
                ServiceKind.Ollama, ServiceRunState.Stopped, $"โมเดล: {_env.OllamaModel}", _env.OllamaHost, false, null, null, null));
            _logs.Info(LogChannel.Ollama, "หยุด Ollama เรียบร้อยแล้ว");
        }
        finally
        {
            _ollamaLock.Release();
        }
    }

    // ------------------------------------------------------------------
    // VOICE-SERVICE
    // ------------------------------------------------------------------
    public async Task StartVoiceAsync()
    {
        await _voiceLock.WaitAsync().ConfigureAwait(false);
        try
        {
            CancelPendingRestart(ServiceKind.Voice);
            SetUserStopped(ServiceKind.Voice, false);

            var existingHealth = await ProbeVoiceHealthAsync().ConfigureAwait(false);
            if (existingHealth is not null)
            {
                var owned = GetOwnedProcess(ServiceKind.Voice);
                if (owned is null || owned.HasExited)
                {
                    _logs.Info(LogChannel.Voice, $"ตรวจพบ Voice-Service รันอยู่แล้วที่ {_env.VoiceServiceUrl} (External)");
                    SetSnapshot(new ServiceSnapshot(
                        ServiceKind.Voice, ServiceRunState.External, existingHealth.Value.Detail, existingHealth.Value.Vram, false, null, null, null));
                }
                else
                {
                    SetSnapshot(GetSnapshot(ServiceKind.Voice) with
                    {
                        State = ServiceRunState.Running,
                        DetailText = existingHealth.Value.Detail,
                        SecondaryText = existingHealth.Value.Vram,
                        LastError = null
                    });
                }
                return;
            }

            var voiceDir = Path.Combine(_env.ProjectRoot, "voice-service");
            if (!Directory.Exists(voiceDir))
            {
                const string err = "ไม่พบโฟลเดอร์ voice-service";
                _logs.Error(LogChannel.Voice, err);
                SetSnapshot(new ServiceSnapshot(ServiceKind.Voice, ServiceRunState.Error, err, _env.VoiceServiceUrl, false, null, null, err));
                return;
            }

            var venvPython = Path.Combine(voiceDir, ".venv", "Scripts", "python.exe");
            var pythonExe = File.Exists(venvPython) ? venvPython : "python";
            var args = $"-m uvicorn app.main:app --host {_env.VoiceHost} --port {_env.VoicePort}";

            SetSnapshot(new ServiceSnapshot(
                ServiceKind.Voice, ServiceRunState.Starting, "กำลังเริ่ม FastAPI...", _env.VoiceServiceUrl, true, null, null, null));
            _logs.Info(LogChannel.Voice, $"กำลังรัน: {pythonExe} {args}");

            var psi = new ProcessStartInfo(pythonExe, args)
            {
                WorkingDirectory = voiceDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            };
            psi.Environment["PYTHONIOENCODING"] = "utf-8";
            psi.Environment["PYTHONUNBUFFERED"] = "1";
            psi.Environment["NO_COLOR"] = "1";

            var (proc, token) = SpawnManagedProcess(ServiceKind.Voice, psi, LogChannel.Voice);
            if (proc is null)
            {
                return;
            }

            for (int i = 0; i < 30; i++)
            {
                if (_isShuttingDown || IsUserStopped(ServiceKind.Voice) || proc.HasExited) break;
                var health = await ProbeVoiceHealthAsync().ConfigureAwait(false);
                if (health is not null)
                {
                    _logs.Info(LogChannel.Voice, "Voice-Service พร้อมรับคำขอแล้ว");
                    SetSnapshot(new ServiceSnapshot(
                        ServiceKind.Voice, ServiceRunState.Running, health.Value.Detail, health.Value.Vram, true, DateTimeOffset.UtcNow, proc.Id, null));
                    return;
                }
                await Task.Delay(500).ConfigureAwait(false);
            }

            if (IsCurrentToken(ServiceKind.Voice, token) && !proc.HasExited)
            {
                _logs.Warn(LogChannel.Voice, "Voice-Service ยังกำลังโหลดอยู่ (จะตรวจซ้ำอัตโนมัติ)");
                SetSnapshot(GetSnapshot(ServiceKind.Voice) with
                {
                    DetailText = "กำลังเริ่มต้น/โหลดโมเดล...",
                    SecondaryText = $"PID {proc.Id} · {_env.VoiceServiceUrl}"
                });
            }
        }
        finally
        {
            _voiceLock.Release();
        }
    }

    public async Task StopVoiceAsync()
    {
        await _voiceLock.WaitAsync().ConfigureAwait(false);
        try
        {
            CancelPendingRestart(ServiceKind.Voice);
            SetUserStopped(ServiceKind.Voice, true);
            _voiceBackoff.Reset();

            var proc = DetachOwnedProcess(ServiceKind.Voice);
            if (proc is null)
            {
                var health = await ProbeVoiceHealthAsync().ConfigureAwait(false);
                if (health is not null)
                {
                    _logs.Info(LogChannel.Voice, "Voice-Service ถูกรันจากภายนอก (เช่น Web Dashboard) จะไม่ปิดอัตโนมัติ");
                    SetSnapshot(new ServiceSnapshot(
                        ServiceKind.Voice, ServiceRunState.External, health.Value.Detail, health.Value.Vram, false, null, null, null));
                }
                else
                {
                    SetSnapshot(new ServiceSnapshot(
                        ServiceKind.Voice, ServiceRunState.Stopped, "STT: - | TTS: -", _env.VoiceServiceUrl, false, null, null, null));
                }
                return;
            }

            SetSnapshot(GetSnapshot(ServiceKind.Voice) with { State = ServiceRunState.Stopping, SecondaryText = "กำลังปิด..." });
            _logs.Info(LogChannel.Voice, $"กำลังหยุด Voice-Service (PID {proc.Id})...");
            await JobObjectManager.KillProcessTreeAsync(proc).ConfigureAwait(false);
            proc.Dispose();
            SetSnapshot(new ServiceSnapshot(
                ServiceKind.Voice, ServiceRunState.Stopped, "STT: - | TTS: -", _env.VoiceServiceUrl, false, null, null, null));
            _logs.Info(LogChannel.Voice, "หยุด Voice-Service เรียบร้อยแล้ว");
        }
        finally
        {
            _voiceLock.Release();
        }
    }

    // ------------------------------------------------------------------
    // DISCORD BOT
    // ------------------------------------------------------------------
    public async Task StartBotAsync()
    {
        await _botLock.WaitAsync().ConfigureAwait(false);
        try
        {
            CancelPendingRestart(ServiceKind.Bot);
            SetUserStopped(ServiceKind.Bot, false);

            var existing = GetOwnedProcess(ServiceKind.Bot);
            if (existing is not null && !existing.HasExited)
            {
                _logs.Info(LogChannel.Bot, "Discord Bot กำลังทำงานอยู่แล้ว");
                return;
            }

            var botDir = Path.Combine(_env.ProjectRoot, "bot");
            if (!Directory.Exists(botDir))
            {
                const string err = "ไม่พบโฟลเดอร์ bot";
                _logs.Error(LogChannel.Bot, err);
                SetSnapshot(new ServiceSnapshot(ServiceKind.Bot, ServiceRunState.Error, FormatBotMode(), err, false, null, null, err));
                return;
            }

            var mode = _settings.BotMode == "dev" ? "dev" : "prod";
            if (mode == "prod" && _settings.AutoBuildBeforeProd)
            {
                var (needsBuild, reason) = BuildFreshnessChecker.Check(botDir);
                if (needsBuild)
                {
                    _logs.Info(LogChannel.Bot, $"ต้อง Build ก่อนรัน Prod: {reason}");
                    SetSnapshot(new ServiceSnapshot(
                        ServiceKind.Bot, ServiceRunState.Building, "โหมด Prod (กำลัง Build...)", reason, false, null, null, null));
                    var buildOk = await RunBuildInternalAsync(botDir, LogChannel.Bot).ConfigureAwait(false);
                    if (!buildOk)
                    {
                        const string buildErr = "Build Bot ไม่สำเร็จ กรุณาตรวจแท็บ Log";
                        SetSnapshot(new ServiceSnapshot(
                            ServiceKind.Bot, ServiceRunState.Error, FormatBotMode(), buildErr, false, null, null, buildErr));
                        NotificationRequested?.Invoke("NaoBot Build ล้มเหลว", buildErr, true);
                        return;
                    }
                    if (_isShuttingDown || IsUserStopped(ServiceKind.Bot))
                    {
                        SetSnapshot(new ServiceSnapshot(
                            ServiceKind.Bot, ServiceRunState.Stopped, FormatBotMode(), "ยกเลิกการเริ่มทำงาน", false, null, null, null));
                        return;
                    }
                }
            }

            ProcessStartInfo psi;
            if (mode == "prod")
            {
                psi = new ProcessStartInfo("node", "dist/index.js")
                {
                    WorkingDirectory = botDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    StandardOutputEncoding = Encoding.UTF8,
                    StandardErrorEncoding = Encoding.UTF8
                };
                _logs.Info(LogChannel.Bot, "กำลังเริ่ม Discord Bot (Prod: node dist/index.js)");
            }
            else
            {
                psi = new ProcessStartInfo("cmd.exe", "/c npm.cmd run dev")
                {
                    WorkingDirectory = botDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    StandardOutputEncoding = Encoding.UTF8,
                    StandardErrorEncoding = Encoding.UTF8
                };
                _logs.Info(LogChannel.Bot, "กำลังเริ่ม Discord Bot (Dev: npm run dev)");
            }

            psi.Environment["FORCE_COLOR"] = "0";
            psi.Environment["NO_COLOR"] = "1";

            if (_swarm is not null && _swarm.IsRunning && _swarm.ActualRouterPort > 0)
            {
                _botControlPort = FindFreeLocalPort();
                _botControlToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
                psi.Environment["SWARM_ROUTER_URL"] = $"http://127.0.0.1:{_swarm.ActualRouterPort}";
                psi.Environment["SWARM_CONTROL_PORT"] = _botControlPort.ToString();
                psi.Environment["SWARM_CONTROL_TOKEN"] = _botControlToken;
                _logs.Info(LogChannel.Bot, $"เชื่อมต่อ Bot เข้ากับ Swarm Compute Router (127.0.0.1:{_swarm.ActualRouterPort})");
            }
            else
            {
                _botControlPort = 0;
                _botControlToken = string.Empty;
            }

            SetSnapshot(new ServiceSnapshot(
                ServiceKind.Bot, ServiceRunState.Starting, FormatBotMode(), "กำลังเชื่อมต่อ Discord...", true, null, null, null));

            var (proc, token) = SpawnManagedProcess(
                ServiceKind.Bot,
                psi,
                LogChannel.Bot,
                onOutputLine: HandleBotOutputLine);

            if (proc is null)
            {
                return;
            }

            // Transition to Running after staying alive 5s if ready line hasn't fired yet
            _ = Task.Run(async () =>
            {
                await Task.Delay(5000).ConfigureAwait(false);
                if (!IsCurrentToken(ServiceKind.Bot, token)) return;
                if (proc.HasExited) return;
                var snap = GetSnapshot(ServiceKind.Bot);
                if (snap.State == ServiceRunState.Starting)
                {
                    SetSnapshot(snap with
                    {
                        State = ServiceRunState.Running,
                        StartedAtUtc = snap.StartedAtUtc ?? DateTimeOffset.UtcNow,
                        SecondaryText = $"PID {proc.Id} · กำลังออนไลน์",
                        LastError = null
                    });
                }
            });
        }
        finally
        {
            _botLock.Release();
        }
    }

    private void HandleBotOutputLine(string line, long token)
    {
        if (!IsCurrentToken(ServiceKind.Bot, token)) return;

        if (line.Contains("บอทเชื่อมต่อ Discord สำเร็จแล้ว", StringComparison.Ordinal)
            || line.Contains("[Dashboard] Listening on", StringComparison.OrdinalIgnoreCase))
        {
            var snap = GetSnapshot(ServiceKind.Bot);
            var secondary = line.Contains("บอทเชื่อมต่อ Discord สำเร็จแล้ว", StringComparison.Ordinal)
                ? $"PID {snap.Pid} · Discord ออนไลน์"
                : snap.SecondaryText;

            SetSnapshot(snap with
            {
                State = ServiceRunState.Running,
                StartedAtUtc = snap.StartedAtUtc ?? DateTimeOffset.UtcNow,
                SecondaryText = secondary,
                LastError = null
            });
        }
    }

    public async Task StopBotAsync()
    {
        await _botLock.WaitAsync().ConfigureAwait(false);
        try
        {
            CancelPendingRestart(ServiceKind.Bot);
            SetUserStopped(ServiceKind.Bot, true);
            _botBackoff.Reset();

            var proc = DetachOwnedProcess(ServiceKind.Bot);
            if (proc is null)
            {
                SetSnapshot(new ServiceSnapshot(
                    ServiceKind.Bot, ServiceRunState.Stopped, FormatBotMode(), "ยังไม่เริ่มทำงาน", false, null, null, null));
                return;
            }

            SetSnapshot(GetSnapshot(ServiceKind.Bot) with { State = ServiceRunState.Stopping, SecondaryText = "กำลังปิด..." });
            _logs.Info(LogChannel.Bot, $"กำลังหยุด Discord Bot (PID {proc.Id})...");
            await JobObjectManager.KillProcessTreeAsync(proc).ConfigureAwait(false);
            proc.Dispose();
            SetSnapshot(new ServiceSnapshot(
                ServiceKind.Bot, ServiceRunState.Stopped, FormatBotMode(), "หยุดทำงานแล้ว", false, null, null, null));
            _logs.Info(LogChannel.Bot, "หยุด Discord Bot เรียบร้อยแล้ว");
        }
        finally
        {
            _botLock.Release();
        }
    }

    // ------------------------------------------------------------------
    // TOOLS (BUILD / DEPLOY COMMANDS)
    // ------------------------------------------------------------------
    private async Task<(bool Success, string Summary)> RunBotNpmScriptAsync(string scriptName, string displayName)
    {
        await _toolsLock.WaitAsync().ConfigureAwait(false);
        try
        {
            var botDir = Path.Combine(_env.ProjectRoot, "bot");
            _logs.Info(LogChannel.Tools, $"เริ่ม {displayName} (npm run {scriptName})...");
            bool ok = await RunCommandStreamAsync("cmd.exe", $"/c npm.cmd run {scriptName}", botDir, LogChannel.Tools).ConfigureAwait(false);
            var summary = ok ? $"{displayName} สำเร็จแล้ว" : $"{displayName} ล้มเหลว กรุณาตรวจแท็บ Log";
            if (ok) _logs.Info(LogChannel.Tools, summary);
            else _logs.Error(LogChannel.Tools, summary);
            return (ok, summary);
        }
        finally
        {
            _toolsLock.Release();
        }
    }

    private Task<bool> RunBuildInternalAsync(string botDir, LogChannel channel) =>
        RunCommandStreamAsync("cmd.exe", "/c npm.cmd run build", botDir, channel);

    private async Task<bool> RunCommandStreamAsync(string fileName, string args, string workingDir, LogChannel channel)
    {
        try
        {
            var psi = new ProcessStartInfo(fileName, args)
            {
                WorkingDirectory = workingDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            };
            psi.Environment["FORCE_COLOR"] = "0";
            psi.Environment["NO_COLOR"] = "1";

            if (_swarm is not null && _swarm.IsRunning && _swarm.ActualRouterPort > 0)
            {
                _botControlPort = FindFreeLocalPort();
                _botControlToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
                psi.Environment["SWARM_ROUTER_URL"] = $"http://127.0.0.1:{_swarm.ActualRouterPort}";
                psi.Environment["SWARM_CONTROL_PORT"] = _botControlPort.ToString();
                psi.Environment["SWARM_CONTROL_TOKEN"] = _botControlToken;
                _logs.Info(LogChannel.Bot, $"เชื่อมต่อ Bot เข้ากับ Swarm Compute Router (127.0.0.1:{_swarm.ActualRouterPort})");
            }
            else
            {
                _botControlPort = 0;
                _botControlToken = string.Empty;
            }

            using var proc = new Process { StartInfo = psi };
            proc.OutputDataReceived += (_, e) =>
            {
                if (!string.IsNullOrEmpty(e.Data)) _logs.Info(channel, e.Data);
            };
            proc.ErrorDataReceived += (_, e) =>
            {
                if (!string.IsNullOrEmpty(e.Data)) _logs.Warn(channel, e.Data);
            };

            if (!proc.Start())
            {
                _logs.Error(channel, $"ไม่สามารถรันคำสั่งได้: {fileName} {args}");
                return false;
            }

            _jobObject?.AssignProcess(proc);
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();
            await proc.WaitForExitAsync(_lifetimeCts.Token).ConfigureAwait(false);
            return proc.ExitCode == 0;
        }
        catch (OperationCanceledException)
        {
            return false;
        }
        catch (Exception ex)
        {
            _logs.Error(channel, $"เกิดข้อผิดพลาดขณะรันคำสั่ง: {ex.Message}");
            return false;
        }
    }

    // ------------------------------------------------------------------
    // PROCESS SPAWN & AUTO-RESTART
    // ------------------------------------------------------------------
    private (Process? Process, long Token) SpawnManagedProcess(
        ServiceKind kind,
        ProcessStartInfo psi,
        LogChannel channel,
        Action<string, long>? onOutputLine = null)
    {
        try
        {
            var proc = new Process { StartInfo = psi, EnableRaisingEvents = true };
            long token;

            lock (_stateLock)
            {
                token = _nextToken++;
                _procs[kind] = proc;
                _procTokens[kind] = token;
            }

            proc.OutputDataReceived += (_, e) =>
            {
                if (string.IsNullOrEmpty(e.Data)) return;
                _logs.Info(channel, e.Data);
                onOutputLine?.Invoke(e.Data, token);
            };
            proc.ErrorDataReceived += (_, e) =>
            {
                if (string.IsNullOrEmpty(e.Data)) return;
                var level = e.Data.Contains("error", StringComparison.OrdinalIgnoreCase)
                            || e.Data.Contains("traceback", StringComparison.OrdinalIgnoreCase)
                    ? LogLevel.Error
                    : LogLevel.Warn;
                _logs.Write(channel, level, e.Data);
            };
            proc.Exited += (_, _) => _ = HandleProcessExitedAsync(kind, proc, token, channel);

            if (!proc.Start())
            {
                DetachIfTokenMatches(kind, token);
                const string err = "ไม่สามารถเริ่มต้นโปรเซสได้";
                _logs.Error(channel, err);
                SetSnapshot(GetSnapshot(kind) with { State = ServiceRunState.Error, SecondaryText = err, LastError = err, IsOwnedByLauncher = false });
                return (null, 0);
            }

            _jobObject?.AssignProcess(proc);
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();

            SetSnapshot(GetSnapshot(kind) with { Pid = proc.Id, IsOwnedByLauncher = true });
            return (proc, token);
        }
        catch (Exception ex)
        {
            _logs.Error(channel, $"เริ่มโปรเซสไม่สำเร็จ: {ex.Message}");
            SetSnapshot(GetSnapshot(kind) with { State = ServiceRunState.Error, SecondaryText = ex.Message, LastError = ex.Message, IsOwnedByLauncher = false });
            return (null, 0);
        }
    }

    private async Task HandleProcessExitedAsync(ServiceKind kind, Process proc, long token, LogChannel channel)
    {
        int exitCode = -1;
        try { exitCode = proc.ExitCode; } catch { }

        if (!DetachIfTokenMatches(kind, token))
        {
            proc.Dispose();
            return;
        }
        proc.Dispose();

        if (_isShuttingDown || IsUserStopped(kind))
        {
            return;
        }

        _logs.Error(channel, $"{kind} ปิดตัวลงโดยไม่คาดคิด (Exit code: {exitCode})");

        if (!_settings.AutoRestartOnCrash)
        {
            SetSnapshot(GetSnapshot(kind) with
            {
                State = ServiceRunState.Error,
                SecondaryText = $"ปิดตัวผิดปกติ (code {exitCode})",
                IsOwnedByLauncher = false,
                Pid = null,
                StartedAtUtc = null,
                LastError = $"Exit code {exitCode}"
            });
            return;
        }

        var backoff = kind switch
        {
            ServiceKind.Ollama => _ollamaBackoff,
            ServiceKind.Voice => _voiceBackoff,
            _ => _botBackoff
        };

        var decision = backoff.RecordCrash(DateTimeOffset.Now);
        if (!decision.ShouldRestart)
        {
            var msg = $"{kind} แครชซ้ำเกิน {backoff.MaxCrashesInWindow} ครั้งใน {backoff.Window.TotalMinutes:0} นาที — หยุดรีสตาร์ตอัตโนมัติแล้ว";
            _logs.Error(channel, msg);
            SetSnapshot(GetSnapshot(kind) with
            {
                State = ServiceRunState.Error,
                SecondaryText = "แครชซ้ำเกินลิมิต (หยุด Auto-Restart)",
                IsOwnedByLauncher = false,
                Pid = null,
                StartedAtUtc = null,
                LastError = msg
            });
            NotificationRequested?.Invoke($"NaoBot: {kind} หยุดทำงาน", msg, true);
            return;
        }

        _logs.Warn(channel, $"จะลองรีสตาร์ต {kind} อัตโนมัติใน {decision.Delay.TotalSeconds:0} วินาที (ครั้งที่ {decision.CrashCountInWindow}/{backoff.MaxCrashesInWindow})");
        SetSnapshot(GetSnapshot(kind) with
        {
            State = ServiceRunState.Starting,
            SecondaryText = $"กำลังรีสตาร์ตใน {decision.Delay.TotalSeconds:0} วินาที...",
            IsOwnedByLauncher = false,
            Pid = null,
            StartedAtUtc = null
        });

        var cts = CancellationTokenSource.CreateLinkedTokenSource(_lifetimeCts.Token);
        lock (_stateLock)
        {
            _restartCts[kind]?.Cancel();
            _restartCts[kind]?.Dispose();
            _restartCts[kind] = cts;
        }

        try
        {
            await Task.Delay(decision.Delay, cts.Token).ConfigureAwait(false);
            if (_isShuttingDown || IsUserStopped(kind)) return;
            await StartServiceAsync(kind).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            // Cancelled by user stop or shutdown.
        }
    }

    // ------------------------------------------------------------------
    // HEALTH POLLING
    // ------------------------------------------------------------------
    private async Task PollLoopAsync(CancellationToken ct)
    {
        int tick = 0;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await PollVoiceOnceAsync().ConfigureAwait(false);
                if (tick % 2 == 0)
                {
                    await PollOllamaOnceAsync().ConfigureAwait(false);
                }
                tick++;
            }
            catch
            {
                // Ignore transient poll exceptions.
            }

            try
            {
                await Task.Delay(2500, ct).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    private async Task PollOllamaOnceAsync()
    {
        var snap = GetSnapshot(ServiceKind.Ollama);
        if (snap.State is ServiceRunState.Starting or ServiceRunState.Stopping) return;

        bool alive = await ProbeOllamaVersionAsync().ConfigureAwait(false);
        if (alive)
        {
            var psInfo = await ProbeOllamaPsAsync().ConfigureAwait(false);
            var owned = GetOwnedProcess(ServiceKind.Ollama);
            if (owned is not null && !owned.HasExited)
            {
                SetSnapshot(snap with
                {
                    State = ServiceRunState.Running,
                    DetailText = psInfo,
                    SecondaryText = $"PID {owned.Id} · {_env.OllamaHost}",
                    IsOwnedByLauncher = true,
                    LastError = null
                });
            }
            else
            {
                SetSnapshot(snap with
                {
                    State = ServiceRunState.External,
                    DetailText = psInfo,
                    SecondaryText = "รันจากภายนอก (ไม่ปิดอัตโนมัติ)",
                    IsOwnedByLauncher = false,
                    Pid = null,
                    LastError = null
                });
            }
        }
        else if (snap.State == ServiceRunState.External)
        {
            SetSnapshot(new ServiceSnapshot(
                ServiceKind.Ollama, ServiceRunState.Stopped, $"โมเดล: {_env.OllamaModel}", _env.OllamaHost, false, null, null, null));
        }
    }

    private async Task PollVoiceOnceAsync()
    {
        var snap = GetSnapshot(ServiceKind.Voice);
        if (snap.State is ServiceRunState.Stopping) return;

        var health = await ProbeVoiceHealthAsync().ConfigureAwait(false);
        if (health is not null)
        {
            var owned = GetOwnedProcess(ServiceKind.Voice);
            if (owned is not null && !owned.HasExited)
            {
                SetSnapshot(snap with
                {
                    State = ServiceRunState.Running,
                    DetailText = health.Value.Detail,
                    SecondaryText = health.Value.Vram,
                    IsOwnedByLauncher = true,
                    StartedAtUtc = snap.StartedAtUtc ?? DateTimeOffset.UtcNow,
                    LastError = null
                });
            }
            else
            {
                SetSnapshot(snap with
                {
                    State = ServiceRunState.External,
                    DetailText = health.Value.Detail,
                    SecondaryText = health.Value.Vram,
                    IsOwnedByLauncher = false,
                    Pid = null,
                    LastError = null
                });
            }
        }
        else if (snap.State == ServiceRunState.External)
        {
            SetSnapshot(new ServiceSnapshot(
                ServiceKind.Voice, ServiceRunState.Stopped, "STT: - | TTS: -", _env.VoiceServiceUrl, false, null, null, null));
        }
    }

    private async Task<bool> ProbeOllamaVersionAsync()
    {
        try
        {
            using var resp = await _http.GetAsync($"{_env.OllamaHost}/api/version").ConfigureAwait(false);
            return resp.IsSuccessStatusCode;
        }
        catch
        {
            return false;
        }
    }

    private async Task<string> ProbeOllamaPsAsync()
    {
        try
        {
            using var resp = await _http.GetAsync($"{_env.OllamaHost}/api/ps").ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode) return $"โมเดล: {_env.OllamaModel}";
            await using var stream = await resp.Content.ReadAsStreamAsync().ConfigureAwait(false);
            using var doc = await JsonDocument.ParseAsync(stream).ConfigureAwait(false);
            if (doc.RootElement.TryGetProperty("models", out var models) && models.ValueKind == JsonValueKind.Array && models.GetArrayLength() > 0)
            {
                var names = new List<string>();
                foreach (var item in models.EnumerateArray())
                {
                    if (item.TryGetProperty("name", out var nameProp))
                    {
                        var name = nameProp.GetString();
                        if (!string.IsNullOrWhiteSpace(name)) names.Add(ShortenModelName(name));
                    }
                }
                if (names.Count > 0)
                {
                    return "โหลดอยู่: " + string.Join(", ", names);
                }
            }
            return $"พร้อม (ค่าเริ่มต้น: {ShortenModelName(_env.OllamaModel)})";
        }
        catch
        {
            return $"โมเดล: {ShortenModelName(_env.OllamaModel)}";
        }
    }

    private async Task<(string Detail, string Vram)?> ProbeVoiceHealthAsync()
    {
        try
        {
            using var resp = await _http.GetAsync($"{_env.VoiceServiceUrl}/health").ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode) return null;
            await using var stream = await resp.Content.ReadAsStreamAsync().ConfigureAwait(false);
            using var doc = await JsonDocument.ParseAsync(stream).ConfigureAwait(false);
            var root = doc.RootElement;
            if (root.TryGetProperty("status", out var statusProp) && statusProp.GetString() != "ok")
            {
                return null;
            }

            var stt = root.TryGetProperty("stt_status", out var sttProp) ? sttProp.GetString() ?? "-" : "-";
            var tts = root.TryGetProperty("tts_ready", out var ttsProp) && ttsProp.ValueKind == JsonValueKind.True ? "ready" : "idle";
            var detail = $"STT: {stt} | TTS: {tts}";

            var vramText = _env.VoiceServiceUrl;
            if (root.TryGetProperty("vram", out var vramProp) && vramProp.ValueKind == JsonValueKind.Object)
            {
                if (vramProp.TryGetProperty("free_gb", out var freeEl) && vramProp.TryGetProperty("total_gb", out var totalEl)
                    && freeEl.TryGetDouble(out var freeGb) && totalEl.TryGetDouble(out var totalGb))
                {
                    vramText = $"VRAM ว่าง {freeGb:0.0} / {totalGb:0.0} GB";
                }
            }
            return (detail, vramText);
        }
        catch
        {
            return null;
        }
    }

    private static string ShortenModelName(string name)
    {
        var slash = name.LastIndexOf('/');
        return slash >= 0 && slash < name.Length - 1 ? name[(slash + 1)..] : name;
    }

    private static string? ResolveOllamaExecutable()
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
            catch
            {
                // Ignore invalid PATH entries.
            }
        }
        return null;
    }

    private string FormatBotMode() =>
        _settings.BotMode == "dev" ? "โหมด: Dev (tsx watch)" : "โหมด: Production";

    // ------------------------------------------------------------------
    // LOCKED STATE HELPERS
    // ------------------------------------------------------------------
    private void SetSnapshot(ServiceSnapshot snapshot)
    {
        bool changed;
        lock (_stateLock)
        {
            var prev = _snapshots[snapshot.Kind];
            changed = prev != snapshot;
            _snapshots[snapshot.Kind] = snapshot;
        }
        if (changed)
        {
            SnapshotChanged?.Invoke(snapshot);
        }
    }

    private Process? GetOwnedProcess(ServiceKind kind)
    {
        lock (_stateLock)
        {
            return _procs[kind];
        }
    }

    private Process? DetachOwnedProcess(ServiceKind kind)
    {
        lock (_stateLock)
        {
            var p = _procs[kind];
            _procs[kind] = null;
            _procTokens[kind] = 0;
            return p;
        }
    }

    private bool DetachIfTokenMatches(ServiceKind kind, long token)
    {
        lock (_stateLock)
        {
            if (_procTokens[kind] != token) return false;
            _procs[kind] = null;
            _procTokens[kind] = 0;
            return true;
        }
    }

    private bool IsCurrentToken(ServiceKind kind, long token)
    {
        lock (_stateLock)
        {
            return _procTokens[kind] == token;
        }
    }

    private bool IsUserStopped(ServiceKind kind)
    {
        lock (_stateLock)
        {
            return _userStopped[kind];
        }
    }

    private void SetUserStopped(ServiceKind kind, bool stopped)
    {
        lock (_stateLock)
        {
            _userStopped[kind] = stopped;
        }
    }

    private void CancelPendingRestart(ServiceKind kind)
    {
        lock (_stateLock)
        {
            var cts = _restartCts[kind];
            _restartCts[kind] = null;
            if (cts is not null)
            {
                try { cts.Cancel(); } catch { }
                cts.Dispose();
            }
        }
    }

    public async Task ShutdownAsync()
    {
        if (_isShuttingDown) return;
        _isShuttingDown = true;

        foreach (var k in Enum.GetValues<ServiceKind>())
        {
            CancelPendingRestart(k);
        }

        _lifetimeCts.Cancel();
        try { await _pollTask.ConfigureAwait(false); } catch { }

        await StopAllAsync().ConfigureAwait(false);
        _jobObject?.Dispose();
    }

    public async ValueTask DisposeAsync()
    {
        await ShutdownAsync().ConfigureAwait(false);
        _http.Dispose();
        _lifetimeCts.Dispose();
        _ollamaLock.Dispose();
        _voiceLock.Dispose();
        _botLock.Dispose();
        _toolsLock.Dispose();
    }
}
