using System.Collections.Concurrent;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.Logging;
using NaoBotLauncher.Services;
using NaoBotLauncher.Updater;

namespace NaoBotLauncher.Swarm;

public sealed record SwarmTimings(
    TimeSpan HeartbeatInterval,
    TimeSpan ElectionInterval,
    TimeSpan FailoverTimeout,
    TimeSpan StabilityDuration,
    TimeSpan HardwareProbeInterval)
{
    public static SwarmTimings Default { get; } = new(
        HeartbeatInterval: TimeSpan.FromSeconds(3),
        ElectionInterval: TimeSpan.FromSeconds(2),
        FailoverTimeout: TimeSpan.FromSeconds(12),
        StabilityDuration: TimeSpan.FromSeconds(10),
        HardwareProbeInterval: TimeSpan.FromSeconds(10));
}

public sealed class SwarmCoordinator : IAsyncDisposable
{
    private static readonly HashSet<string> ProxySkipHeaders = new(StringComparer.OrdinalIgnoreCase)
    {
        "Host", "Connection", "Transfer-Encoding", "Keep-Alive", "Upgrade",
        "Proxy-Authenticate", "Proxy-Authorization", "TE", "Trailer", "Content-Length",
        SwarmCrypto.SignatureHeader, SwarmCrypto.TimestampHeader, SwarmCrypto.NodeIdHeader
    };

    private readonly EnvConfig _env;
    private readonly SwarmSettings _settings;
    private readonly LogManager _logs;
    private readonly SwarmTimings _timings;
    private readonly bool _bindLoopbackOnly;
    private readonly bool _enableUdpDiscovery;
    private readonly int? _listenPortOverride;
    private readonly int? _routerPortOverride;
    private readonly Func<string> _appVersionProvider;
    private ReleaseManifest? _stagedUpdateManifest;
    private string? _stagedUpdateZipPath;

    public Func<SwarmUpdateTriggerRequest, SwarmNodeInfo, Task<SwarmUpdateTriggerResponse>>? OnUpdateTriggerReceived { get; set; }

    private readonly Func<bool> _isOllamaOnline;
    private readonly Func<bool> _isVoiceOnline;
    private readonly Func<bool> _isBotRunning;
    private readonly Func<Task> _startBotCallback;
    private readonly Func<Task> _stopBotCallback;
    private readonly Func<Task<BotIdleStatus?>>? _getBotIdleCallback;
    private readonly Func<Task<string?>>? _requestBotDbSnapshotCallback;
    private readonly Func<CancellationToken, Task<HardwareProfile>>? _hardwareProbeOverride;

    private readonly HttpClient _http;
    private readonly HttpClient _proxyHttp;
    private readonly SwarmPairingManager _pairing = new();
    private readonly ConcurrentDictionary<string, SwarmNodeInfo> _peers = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, string> _knownPeerEndpoints = new(StringComparer.OrdinalIgnoreCase);
    private readonly SwarmComputeRouter _router;

    private SwarmDiscovery? _discovery;
    private WebApplication? _server;
    private CancellationTokenSource? _cts;
    private Task? _loopTask;

    private readonly object _roleLock = new();
    private SwarmRole _role = SwarmRole.Standalone;
    private long _term;
    private SwarmNodeInfo? _localNode;
    private string _stateVersion = string.Empty;
    private string _statusText = "ปิดใช้งาน Swarm";
    private DateTimeOffset? _lastSyncUtc;
    private DateTimeOffset? _startedAtUtc;
    private string? _challengerNodeId;
    private DateTimeOffset? _challengerSinceUtc;
    private DateTimeOffset _lastHwProbeUtc = DateTimeOffset.MinValue;
    private DateTimeOffset _lastHeartbeatSentUtc = DateTimeOffset.MinValue;
    private DateTimeOffset _lastSyncPushUtc = DateTimeOffset.MinValue;
    private HardwareProfile _cachedHardware = new("Checking...", 0, 0, 0, false, 16, 8, Environment.ProcessorCount, []);
    private int _handoffInProgress;
    private int _electionCycleRunning;

    public int ActualListenPort { get; private set; }
    public int ActualRouterPort => _router.ActualPort;
    public bool IsRunning => _server is not null;
    public SwarmPairingManager Pairing => _pairing;

    public event Action<SwarmClusterSnapshot>? ClusterChanged;
    public event Action<string, string, bool>? NotificationRequested;

    public SwarmCoordinator(
        EnvConfig env,
        SwarmSettings settings,
        LogManager logs,
        Func<bool> isOllamaOnline,
        Func<bool> isVoiceOnline,
        Func<bool> isBotRunning,
        Func<Task> startBotCallback,
        Func<Task> stopBotCallback,
        Func<Task<BotIdleStatus?>>? getBotIdleCallback = null,
        Func<Task<string?>>? requestBotDbSnapshotCallback = null,
        SwarmTimings? timings = null,
        bool bindLoopbackOnly = false,
        bool enableUdpDiscovery = true,
        Func<CancellationToken, Task<HardwareProfile>>? hardwareProbeOverride = null,
        int? listenPortOverride = null,
        int? routerPortOverride = null,
        Func<string>? appVersionProvider = null)
    {
        _env = env;
        _settings = settings;
        _settings.EnsureDefaults();
        _logs = logs;
        _timings = timings ?? SwarmTimings.Default;
        _bindLoopbackOnly = bindLoopbackOnly;
        _enableUdpDiscovery = enableUdpDiscovery;
        _listenPortOverride = listenPortOverride;
        _routerPortOverride = routerPortOverride;
        _appVersionProvider = appVersionProvider ?? (() => VersionReader.ReadInstalledVersion(_env.ProjectRoot));
        _isOllamaOnline = isOllamaOnline;
        _isVoiceOnline = isVoiceOnline;
        _isBotRunning = isBotRunning;
        _startBotCallback = startBotCallback;
        _stopBotCallback = stopBotCallback;
        _getBotIdleCallback = getBotIdleCallback;
        _requestBotDbSnapshotCallback = requestBotDbSnapshotCallback;
        _hardwareProbeOverride = hardwareProbeOverride;

        _http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
        _proxyHttp = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };

        _router = new SwarmComputeRouter(
            localOllamaHost: _env.OllamaHost,
            localVoiceUrl: _env.VoiceServiceUrl,
            clusterKeyProvider: () => _settings.ClusterKey,
            localNodeIdProvider: () => _settings.NodeId,
            localNodeProvider: () => GetSnapshot().LocalNode,
            peersProvider: () => GetAlivePeers(),
            logInfo: msg => _logs.Info(LogChannel.Swarm, msg),
            logWarn: msg => _logs.Warn(LogChannel.Swarm, msg));
    }

    public async Task StartAsync(CancellationToken ct = default)
    {
        if (_server is not null) return;
        _settings.EnsureDefaults();
        if (string.IsNullOrWhiteSpace(_settings.ClusterKey))
        {
            _settings.ClusterKey = SwarmCrypto.GenerateClusterKey();
        }

        _cts = new CancellationTokenSource();
        _startedAtUtc = DateTimeOffset.UtcNow;

        // 1. Probe initial hardware
        await RefreshHardwareAndLocalNodeAsync(_cts.Token).ConfigureAwait(false);

        // 2. Start Local Compute Router (127.0.0.1:<LocalRouterPort>)
        var targetRouterPort = _routerPortOverride ?? _settings.LocalRouterPort;
        await _router.StartAsync(targetRouterPort, ct).ConfigureAwait(false);

        // 3. Start Swarm HTTP Server (Kestrel)
        var targetListenPort = _listenPortOverride ?? _settings.ListenPort;
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(kestrel =>
        {
            kestrel.Limits.MaxRequestBodySize = 60L * 1024 * 1024;
            if (_bindLoopbackOnly)
            {
                kestrel.Listen(IPAddress.Loopback, targetListenPort, o => o.Protocols = HttpProtocols.Http1);
            }
            else
            {
                kestrel.ListenAnyIP(targetListenPort, o => o.Protocols = HttpProtocols.Http1);
            }
        });

        var app = builder.Build();
        MapSwarmEndpoints(app);
        await app.StartAsync(ct).ConfigureAwait(false);
        _server = app;

        var firstUrl = app.Urls.FirstOrDefault();
        if (firstUrl is not null && Uri.TryCreate(firstUrl, UriKind.Absolute, out var uri))
        {
            ActualListenPort = uri.Port;
        }
        else
        {
            ActualListenPort = _settings.ListenPort;
        }

        // 4. Seed manual peers
        foreach (var peer in _settings.ManualPeers)
        {
            if (!string.IsNullOrWhiteSpace(peer))
            {
                _knownPeerEndpoints[peer.Trim()] = peer.Trim();
            }
        }

        // 5. Start LAN UDP Discovery
        if (_enableUdpDiscovery)
        {
            _discovery = new SwarmDiscovery(
                _settings.DiscoveryPort,
                _settings.NodeId,
                () => SwarmCrypto.ComputeClusterFingerprint(_settings.ClusterKey),
                BuildBeacon);
            _discovery.PeerBeaconReceived += (remote, beacon) =>
            {
                var endpoint = $"{remote.Address}:{beacon.HttpPort}";
                _knownPeerEndpoints[endpoint] = endpoint;
            };
            _discovery.Start();
        }

        lock (_roleLock)
        {
            _role = SwarmRole.Candidate;
            _statusText = "กำลังค้นหาและคัดเลือกเครื่องหลัก...";
        }
        _logs.Info(LogChannel.Swarm, $"เปิดระบบ Swarm สำเร็จ (Port {ActualListenPort}, Router 127.0.0.1:{ActualRouterPort}, Score {_localNode?.EffectiveScore ?? 0})");
        EmitClusterChanged();

        _loopTask = Task.Run(() => CoordinatorLoopAsync(_cts.Token));
    }

    public async Task StopAsync()
    {
        if (_server is null && _cts is null) return;
        _pairing.CancelSession();
        _cts?.Cancel();
        _discovery?.Dispose();
        _discovery = null;

        if (_loopTask is not null)
        {
            try { await _loopTask.ConfigureAwait(false); } catch { }
            _loopTask = null;
        }

        if (_server is not null)
        {
            try { await _server.StopAsync().ConfigureAwait(false); } catch { }
            await _server.DisposeAsync().ConfigureAwait(false);
            _server = null;
        }

        await _router.StopAsync().ConfigureAwait(false);
        _cts?.Dispose();
        _cts = null;

        _peers.Clear();
        lock (_roleLock)
        {
            _role = SwarmRole.Standalone;
            _statusText = "ปิดใช้งาน Swarm";
        }
        EmitClusterChanged();
    }

    public SwarmClusterSnapshot GetSnapshot()
    {
        lock (_roleLock)
        {
            return new SwarmClusterSnapshot(
                Enabled: IsRunning,
                LocalRole: _role,
                Term: _term,
                LocalNode: _localNode,
                Peers: _peers.Values.OrderByDescending(p => p.EffectiveScore).ThenBy(p => p.NodeId, StringComparer.Ordinal).ToList(),
                RoutingStats: _router.GetStats(),
                StatusText: _statusText,
                LastSyncUtc: _lastSyncUtc,
                StateVersion: _stateVersion,
                ActivePairing: _pairing.GetActiveSession(),
                LocalRouterPort: ActualRouterPort);
        }
    }

    public PairingSessionInfo StartPairingCode()
    {
        var endpoints = SwarmDiscovery.GetLocalLanAddresses()
            .Select(ip => $"{ip}:{ActualListenPort}")
            .ToList();
        var info = _pairing.StartSession(endpoints);
        _logs.Info(LogChannel.Swarm, $"สร้าง Pairing Code สำเร็จ (หมดอายุ {info.ExpiresAtUtc.ToLocalTime():HH:mm:ss})");
        EmitClusterChanged();
        return info;
    }

    public void CancelPairingCode()
    {
        _pairing.CancelSession();
        EmitClusterChanged();
    }

    public void AddManualPeer(string hostAndPort)
    {
        var normalized = hostAndPort.Trim().TrimEnd('/');
        normalized = normalized.Replace("http://", "", StringComparison.OrdinalIgnoreCase)
                               .Replace("https://", "", StringComparison.OrdinalIgnoreCase);
        if (string.IsNullOrWhiteSpace(normalized)) return;
        if (!normalized.Contains(':')) normalized += $":{_settings.ListenPort}";
        if (!_settings.ManualPeers.Contains(normalized, StringComparer.OrdinalIgnoreCase))
        {
            _settings.ManualPeers.Add(normalized);
        }
        _knownPeerEndpoints[normalized] = normalized;
        _logs.Info(LogChannel.Swarm, $"เพิ่ม Peer แบบระบุเอง: {normalized}");
    }

    public void RemoveManualPeer(string hostAndPort)
    {
        _settings.ManualPeers.RemoveAll(p => string.Equals(p, hostAndPort, StringComparison.OrdinalIgnoreCase));
        _knownPeerEndpoints.TryRemove(hostAndPort, out _);
    }

    public async Task<bool> SyncNowAsync(CancellationToken ct = default)
    {
        if (GetSnapshot().LocalRole != SwarmRole.Primary)
        {
            _logs.Warn(LogChannel.Swarm, "เฉพาะเครื่องหลัก (Primary) เท่านั้นที่เป็นผู้ส่งซิงก์ข้อมูล");
            return false;
        }
        return await PushSyncToAllPeersAsync(ct).ConfigureAwait(false);
    }

    public async Task<(bool Ok, string Message)> ForceBecomePrimaryAsync(CancellationToken ct = default)
    {
        SwarmRole currentRole;
        lock (_roleLock) currentRole = _role;
        if (currentRole == SwarmRole.Primary)
        {
            return (true, "เครื่องนี้เป็นเครื่องหลักอยู่แล้ว");
        }

        var primary = GetAlivePeers().FirstOrDefault(p => p.Role == SwarmRole.Primary);
        if (primary is null)
        {
            await PromoteToPrimaryAsync("บังคับสลับเป็นเครื่องหลัก (ไม่มี Primary ออนไลน์)").ConfigureAwait(false);
            return (true, "เลื่อนเครื่องนี้เป็นเครื่องหลักแล้ว");
        }

        try
        {
            var req = new HandoffRequest("RequestHandoff", _settings.NodeId, _settings.NodeId, _term + 1, _stateVersion);
            var resp = await SendSignedJsonAsync<HandoffRequest, HandoffResponse>(
                primary, "/swarm/handoff", req, ct).ConfigureAwait(false);
            if (resp?.Accepted == true)
            {
                _logs.Info(LogChannel.Swarm, $"ส่งคำขอสลับเครื่องหลักไปยัง {primary.NodeName} สำเร็จ");
                return (true, $"กำลังรับไม้ต่อจาก {primary.NodeName}...");
            }
            return (false, resp?.Message ?? "เครื่องหลักปฏิเสธคำขอสลับ");
        }
        catch (Exception ex)
        {
            return (false, $"ติดต่อเครื่องหลักไม่สำเร็จ: {ex.Message}");
        }
    }

    public async Task ForceHandoffToPeerAsync(string targetNodeId, CancellationToken ct = default)
    {
        if (!_peers.TryGetValue(targetNodeId, out var target)) return;
        await ExecuteHandoffToTargetAsync(target, waitForIdle: false, ct).ConfigureAwait(false);
    }

    // ------------------------------------------------------------------
    // KESTREL ENDPOINTS
    // ------------------------------------------------------------------
    private void MapSwarmEndpoints(WebApplication app)
    {
        app.MapGet("/swarm/discover-info", () => Results.Ok(new
        {
            nodeId = _settings.NodeId,
            nodeName = _settings.NodeName,
            httpPort = ActualListenPort,
            pairingActive = _pairing.IsPairingActive()
        }));

        app.MapPost("/swarm/pair", async (HttpContext ctx) =>
        {
            AuthenticatedPairingRequest? req;
            try
            {
                req = await ctx.Request.ReadFromJsonAsync<AuthenticatedPairingRequest>(ctx.RequestAborted).ConfigureAwait(false);
            }
            catch
            {
                return Results.BadRequest(new PairingResponse(false, "Invalid JSON", null, null, null, null, null, null));
            }
            if (req is null)
            {
                return Results.BadRequest(new PairingResponse(false, "Empty request", null, null, null, null, null, null));
            }

            byte[]? syncZip = null;
            if (_pairing.IsPairingActive())
            {
                try
                {
                    var bundle = await SwarmStateSync.BuildBundleAsync(_env.ProjectRoot, _requestBotDbSnapshotCallback, ctx.RequestAborted).ConfigureAwait(false);
                    syncZip = bundle.ZipBytes;
                    lock (_roleLock) _stateVersion = bundle.StateVersion;
                }
                catch (Exception ex)
                {
                    _logs.Warn(LogChannel.Swarm, $"สร้าง Sync bundle ระหว่างจับคู่ไม่สำเร็จ: {ex.Message}");
                }
            }

            var envPath = Path.Combine(_env.ProjectRoot, ".env");
            var hostHeader = ctx.Request.Host.HasValue ? ctx.Request.Host.Value : $"{SwarmDiscovery.GetLocalLanAddresses()[0]}:{ActualListenPort}";
            var resp = _pairing.HandlePairRequest(
                req,
                _settings.ClusterKey,
                envPath,
                hostHeader,
                _settings.NodeId,
                _settings.NodeName,
                syncZip);

            EmitClusterChanged();
            return resp.Ok ? Results.Ok(resp) : Results.Json(resp, statusCode: StatusCodes.Status403Forbidden);
        });

        app.MapPost("/swarm/heartbeat", async (HttpContext ctx) =>
        {
            var body = await VerifyAndReadBodyAsync(ctx).ConfigureAwait(false);
            if (body is null) return Results.Unauthorized();

            var payload = JsonSerializer.Deserialize<HeartbeatPayload>(body);
            if (payload?.Sender is null || payload.Sender.NodeId == _settings.NodeId)
            {
                return Results.BadRequest();
            }

            var remoteIp = ctx.Connection.RemoteIpAddress?.MapToIPv4().ToString();
            var senderAddress = !string.IsNullOrWhiteSpace(payload.Sender.Address) && payload.Sender.Address != "0.0.0.0"
                ? payload.Sender.Address
                : (remoteIp ?? "127.0.0.1");

            var updated = payload.Sender with
            {
                Address = senderAddress,
                LastSeenUtc = DateTimeOffset.UtcNow,
                IsLocal = false
            };

            _peers[updated.NodeId] = updated;
            _knownPeerEndpoints[$"{updated.Address}:{updated.HttpPort}"] = $"{updated.Address}:{updated.HttpPort}";

            // Split-brain resolution: if both claim Primary, weaker one yields immediately!
            if (updated.Role == SwarmRole.Primary)
            {
                await HandleSplitBrainIfNeededAsync(updated).ConfigureAwait(false);
            }

            var local = GetSnapshot().LocalNode;
            return Results.Ok(new HeartbeatPayload(
                Sender: local ?? BuildLocalNodeSnapshot(),
                ClusterFingerprint: SwarmCrypto.ComputeClusterFingerprint(_settings.ClusterKey),
                SentAtUnixMs: DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
        });

        app.MapPost("/swarm/handoff", async (HttpContext ctx) =>
        {
            var body = await VerifyAndReadBodyAsync(ctx).ConfigureAwait(false);
            if (body is null) return Results.Unauthorized();

            var req = JsonSerializer.Deserialize<HandoffRequest>(body);
            if (req is null) return Results.BadRequest();

            if (string.Equals(req.Action, "GrantLeadership", StringComparison.OrdinalIgnoreCase))
            {
                lock (_roleLock)
                {
                    if (req.NewTerm > _term) _term = req.NewTerm;
                }
                _logs.Info(LogChannel.Swarm, $"ได้รับสิทธิ์เครื่องหลัก (GrantLeadership Term {_term}) จาก {req.FromNodeId}");
                await PromoteToPrimaryAsync($"รับไม้ต่อจากเครื่องหลักเดิม (Term {_term})").ConfigureAwait(false);
                return Results.Ok(new HandoffResponse(true, "Accepted leadership", _term));
            }

            if (string.Equals(req.Action, "RequestHandoff", StringComparison.OrdinalIgnoreCase))
            {
                if (GetSnapshot().LocalRole != SwarmRole.Primary)
                {
                    return Results.Ok(new HandoffResponse(false, "เครื่องนี้ไม่ได้เป็น Primary", _term));
                }
                if (!_peers.TryGetValue(req.FromNodeId, out var requester))
                {
                    return Results.Ok(new HandoffResponse(false, "ไม่พบข้อมูลเครื่องผู้ขอ", _term));
                }
                _ = Task.Run(() => ExecuteHandoffToTargetAsync(requester, waitForIdle: false, _cts?.Token ?? CancellationToken.None));
                return Results.Ok(new HandoffResponse(true, "กำลังซิงก์ข้อมูลและส่งไม้ต่อ", _term));
            }

            return Results.BadRequest();
        });

        app.MapPost("/swarm/sync/import", async (HttpContext ctx) =>
        {
            var body = await VerifyAndReadBodyAsync(ctx).ConfigureAwait(false);
            if (body is null) return Results.Unauthorized();

            if (GetSnapshot().LocalRole == SwarmRole.Primary)
            {
                return Results.Conflict(new { ok = false, error = "Refusing to overwrite Primary state" });
            }

            try
            {
                var version = await SwarmStateSync.ApplySyncBundleAsync(_env.ProjectRoot, body, ctx.RequestAborted).ConfigureAwait(false);
                lock (_roleLock)
                {
                    _stateVersion = version;
                    _lastSyncUtc = DateTimeOffset.UtcNow;
                }
                _logs.Info(LogChannel.Swarm, $"ซิงก์ข้อมูลสำเร็จ (StateVersion: {version}, {body.Length / 1024.0:0.0} KB)");
                EmitClusterChanged();
                return Results.Ok(new { ok = true, stateVersion = version });
            }
            catch (Exception ex)
            {
                _logs.Error(LogChannel.Swarm, $"รับข้อมูลซิงก์ไม่สำเร็จ: {ex.Message}");
                return Results.BadRequest(new { ok = false, error = ex.Message });
            }
        });

        app.Map("/swarm/proxy/ollama/{**path}", ctx => HandleIncomingProxyAsync(ctx, _env.OllamaHost, ctx.Request.RouteValues["path"]?.ToString() ?? string.Empty));
        app.Map("/swarm/proxy/voice/{**path}", ctx => HandleIncomingProxyAsync(ctx, _env.VoiceServiceUrl, ctx.Request.RouteValues["path"]?.ToString() ?? string.Empty));

        app.MapGet("/swarm/update/package", async (HttpContext ctx) =>
        {
            var body = await VerifyAndReadBodyAsync(ctx).ConfigureAwait(false);
            if (body is null)
            {
                ctx.Response.StatusCode = StatusCodes.Status401Unauthorized;
                return;
            }

            var path = _stagedUpdateZipPath;
            if (string.IsNullOrWhiteSpace(path) || !File.Exists(path))
            {
                ctx.Response.StatusCode = StatusCodes.Status404NotFound;
                return;
            }

            ctx.Response.ContentType = "application/zip";
            ctx.Response.ContentLength = new FileInfo(path).Length;
            await using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            await fs.CopyToAsync(ctx.Response.Body, ctx.RequestAborted).ConfigureAwait(false);
        });

        app.MapPost("/swarm/update/trigger", async (HttpContext ctx) =>
        {
            var body = await VerifyAndReadBodyAsync(ctx).ConfigureAwait(false);
            if (body is null) return Results.Unauthorized();

            var req = JsonSerializer.Deserialize<SwarmUpdateTriggerRequest>(body);
            if (req is null) return Results.BadRequest();

            var senderId = ctx.Request.Headers[SwarmCrypto.NodeIdHeader].FirstOrDefault() ?? string.Empty;
            var primary = _peers.TryGetValue(senderId, out var known)
                ? known
                : GetAlivePeers().FirstOrDefault(p => p.Role == SwarmRole.Primary);

            if (primary is null)
            {
                return Results.BadRequest(new SwarmUpdateTriggerResponse(false, "ไม่พบข้อมูลเครื่องหลัก"));
            }

            if (OnUpdateTriggerReceived is null)
            {
                return Results.Ok(new SwarmUpdateTriggerResponse(false, "เครื่องนี้ยังไม่เปิดรับคำสั่งอัปเดต"));
            }

            var resp = await OnUpdateTriggerReceived(req, primary).ConfigureAwait(false);
            return Results.Ok(resp);
        });
    }

    public void SetStagedUpdatePackage(ReleaseManifest manifest, string zipPath)
    {
        _stagedUpdateManifest = manifest;
        _stagedUpdateZipPath = zipPath;
    }

    public async Task<SwarmUpdateTriggerResponse?> SendUpdateTriggerToPeerAsync(
        SwarmNodeInfo peer,
        SwarmUpdateTriggerRequest req,
        CancellationToken ct = default)
    {
        return await SendSignedJsonAsync<SwarmUpdateTriggerRequest, SwarmUpdateTriggerResponse>(
            peer, "/swarm/update/trigger", req, ct).ConfigureAwait(false);
    }

    public async Task DownloadPackageFromPeerAsync(
        SwarmNodeInfo peer,
        string destinationPath,
        CancellationToken ct = default)
    {
        const string path = "/swarm/update/package";
        var url = $"http://{peer.Address}:{peer.HttpPort}{path}";
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        ApplySignatureHeaders(req, "GET", path, []);

        using var resp = await _proxyHttp.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false);
        resp.EnsureSuccessStatusCode();

        var part = destinationPath + ".part";
        await using (var src = await resp.Content.ReadAsStreamAsync(ct).ConfigureAwait(false))
        await using (var dst = new FileStream(part, FileMode.Create, FileAccess.Write, FileShare.None))
        {
            await src.CopyToAsync(dst, ct).ConfigureAwait(false);
        }
        File.Move(part, destinationPath, overwrite: true);
    }

    private async Task<byte[]?> VerifyAndReadBodyAsync(HttpContext ctx)
    {
        using var ms = new MemoryStream();
        await ctx.Request.Body.CopyToAsync(ms, ctx.RequestAborted).ConfigureAwait(false);
        var body = ms.ToArray();

        var ts = ctx.Request.Headers[SwarmCrypto.TimestampHeader].FirstOrDefault();
        var sig = ctx.Request.Headers[SwarmCrypto.SignatureHeader].FirstOrDefault();
        var pathAndQuery = ctx.Request.Path + ctx.Request.QueryString;

        if (!SwarmCrypto.VerifyRequest(_settings.ClusterKey, ctx.Request.Method, pathAndQuery, ts, sig, body))
        {
            return null;
        }
        return body;
    }

    private async Task HandleIncomingProxyAsync(HttpContext ctx, string localBaseUrl, string subPath)
    {
        var body = await VerifyAndReadBodyAsync(ctx).ConfigureAwait(false);
        if (body is null)
        {
            ctx.Response.StatusCode = StatusCodes.Status401Unauthorized;
            return;
        }

        var query = ctx.Request.QueryString.HasValue ? ctx.Request.QueryString.Value : string.Empty;
        var targetUrl = $"{localBaseUrl.TrimEnd('/')}/{subPath.TrimStart('/')}{query}";
        if (!Uri.TryCreate(targetUrl, UriKind.Absolute, out var uri))
        {
            ctx.Response.StatusCode = StatusCodes.Status400BadRequest;
            return;
        }

        var method = new HttpMethod(ctx.Request.Method);
        using var req = new HttpRequestMessage(method, uri);
        if (body.Length > 0 || method == HttpMethod.Post || method == HttpMethod.Put || method == HttpMethod.Patch)
        {
            req.Content = new ByteArrayContent(body);
            if (!string.IsNullOrWhiteSpace(ctx.Request.ContentType))
            {
                req.Content.Headers.TryAddWithoutValidation("Content-Type", ctx.Request.ContentType);
            }
        }

        foreach (var h in ctx.Request.Headers)
        {
            if (ProxySkipHeaders.Contains(h.Key)) continue;
            if (h.Key.StartsWith("Content-", StringComparison.OrdinalIgnoreCase)) continue;
            req.Headers.TryAddWithoutValidation(h.Key, h.Value.ToArray());
        }

        try
        {
            using var resp = await _proxyHttp.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ctx.RequestAborted).ConfigureAwait(false);
            ctx.Response.StatusCode = (int)resp.StatusCode;
            foreach (var h in resp.Headers)
            {
                if (ProxySkipHeaders.Contains(h.Key)) continue;
                ctx.Response.Headers[h.Key] = h.Value.ToArray();
            }
            foreach (var h in resp.Content.Headers)
            {
                if (ProxySkipHeaders.Contains(h.Key)) continue;
                ctx.Response.Headers[h.Key] = h.Value.ToArray();
            }
            ctx.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();
            await using var stream = await resp.Content.ReadAsStreamAsync(ctx.RequestAborted).ConfigureAwait(false);
            await stream.CopyToAsync(ctx.Response.Body, ctx.RequestAborted).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            ctx.Response.StatusCode = StatusCodes.Status502BadGateway;
            await ctx.Response.WriteAsJsonAsync(new { error = ex.Message }).ConfigureAwait(false);
        }
    }

    // ------------------------------------------------------------------
    // COORDINATOR LOOP (HEARTBEAT, ELECTION, FAILOVER, FAILBACK, SYNC)
    // ------------------------------------------------------------------
    private async Task CoordinatorLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var now = DateTimeOffset.UtcNow;

                if (now - _lastHwProbeUtc >= _timings.HardwareProbeInterval)
                {
                    await RefreshHardwareAndLocalNodeAsync(ct).ConfigureAwait(false);
                }
                else
                {
                    UpdateLocalNodeSnapshotOnly();
                }

                if (now - _lastHeartbeatSentUtc >= _timings.HeartbeatInterval)
                {
                    _lastHeartbeatSentUtc = now;
                    await SendHeartbeatsToPeersAsync(ct).ConfigureAwait(false);
                }

                PruneDeadPeers(now);
                await RunElectionAndFailbackStepAsync(now, ct).ConfigureAwait(false);

                if (GetSnapshot().LocalRole == SwarmRole.Primary
                    && now - _lastSyncPushUtc >= TimeSpan.FromSeconds(_settings.SyncIntervalSeconds))
                {
                    _lastSyncPushUtc = now;
                    _ = Task.Run(() => PushSyncToAllPeersAsync(ct), ct);
                }

                EmitClusterChanged();
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                _logs.Warn(LogChannel.Swarm, $"Coordinator loop warning: {ex.Message}");
            }

            try
            {
                await Task.Delay(_timings.ElectionInterval, ct).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    private async Task RefreshHardwareAndLocalNodeAsync(CancellationToken ct)
    {
        try
        {
            _cachedHardware = _hardwareProbeOverride is not null
                ? await _hardwareProbeOverride(ct).ConfigureAwait(false)
                : await HardwareProfiler.ProbeAsync(_http, _env.OllamaHost, _env.VoiceServiceUrl, ct).ConfigureAwait(false);
        }
        catch
        {
            // Keep previous profile on transient failure.
        }
        _lastHwProbeUtc = DateTimeOffset.UtcNow;
        UpdateLocalNodeSnapshotOnly();
    }

    private void UpdateLocalNodeSnapshotOnly()
    {
        var node = BuildLocalNodeSnapshot();
        lock (_roleLock)
        {
            _localNode = node;
        }
    }

    private SwarmNodeInfo BuildLocalNodeSnapshot()
    {
        bool ollama = _isOllamaOnline();
        bool voice = _isVoiceOnline();
        bool bot = _isBotRunning();
        int raw = HardwareProfiler.CalculateRawHardwareScore(_cachedHardware);
        int eff = HardwareProfiler.CalculatePowerScore(_cachedHardware, ollama, voice, _settings.RolePreference, _settings.PriorityBonus);
        var address = _bindLoopbackOnly ? "127.0.0.1" : SwarmDiscovery.GetLocalLanAddresses()[0];

        lock (_roleLock)
        {
            return new SwarmNodeInfo(
                NodeId: _settings.NodeId,
                NodeName: _settings.NodeName,
                Address: address,
                HttpPort: ActualListenPort > 0 ? ActualListenPort : _settings.ListenPort,
                Role: _role,
                Term: _term,
                EffectiveScore: eff,
                RawHardwareScore: raw,
                RolePreference: _settings.RolePreference,
                OllamaOnline: ollama,
                VoiceOnline: voice,
                BotRunning: bot,
                InFlightOllama: _router.LocalInFlightOllama,
                InFlightVoice: _router.LocalInFlightVoice,
                Hardware: _cachedHardware,
                StateVersion: _stateVersion,
                LastSeenUtc: DateTimeOffset.UtcNow,
                IsLocal: true,
                AppVersion: _appVersionProvider());
        }
    }

    private async Task SendHeartbeatsToPeersAsync(CancellationToken ct)
    {
        var endpoints = _knownPeerEndpoints.Keys.ToList();
        var local = BuildLocalNodeSnapshot();
        var payload = new HeartbeatPayload(
            local,
            SwarmCrypto.ComputeClusterFingerprint(_settings.ClusterKey),
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());

        await Task.WhenAll(endpoints.Select(async ep =>
        {
            try
            {
                var resp = await SendSignedJsonToEndpointAsync<HeartbeatPayload, HeartbeatPayload>(
                    ep, "/swarm/heartbeat", payload, ct).ConfigureAwait(false);
                if (resp?.Sender is null || resp.Sender.NodeId == _settings.NodeId) return;

                var parts = ep.Split(':');
                var host = parts[0];
                var port = parts.Length > 1 && int.TryParse(parts[1], out var p) ? p : resp.Sender.HttpPort;

                var peer = resp.Sender with
                {
                    Address = host,
                    HttpPort = port,
                    LastSeenUtc = DateTimeOffset.UtcNow,
                    IsLocal = false
                };
                _peers[peer.NodeId] = peer;

                if (peer.Role == SwarmRole.Primary)
                {
                    await HandleSplitBrainIfNeededAsync(peer).ConfigureAwait(false);
                }
            }
            catch
            {
                // Timeout handled by PruneDeadPeers.
            }
        })).ConfigureAwait(false);
    }

    private void PruneDeadPeers(DateTimeOffset now)
    {
        foreach (var kv in _peers.ToArray())
        {
            if (now - kv.Value.LastSeenUtc > _timings.FailoverTimeout)
            {
                if (_peers.TryRemove(kv.Key, out var removed))
                {
                    _logs.Warn(LogChannel.Swarm, $"ขาดการติดต่อกับ {removed.NodeName} (เกิน {_timings.FailoverTimeout.TotalSeconds:0} วิ)");
                }
            }
        }
    }

    private async Task RunElectionAndFailbackStepAsync(DateTimeOffset now, CancellationToken ct)
    {
        if (Interlocked.CompareExchange(ref _electionCycleRunning, 1, 0) != 0) return;
        try
        {
            var local = BuildLocalNodeSnapshot();
            var alivePeers = GetAlivePeers();
            var currentRole = GetSnapshot().LocalRole;

            if (currentRole == SwarmRole.HandingOff) return;

            // Eligible nodes for leadership (EffectiveScore >= 0)
            var allEligible = alivePeers.Append(local)
                .Where(n => n.EffectiveScore >= 0)
                .OrderBy(n => n, Comparer<SwarmNodeInfo>.Create(HardwareProfiler.CompareLeaderPriority))
                .ToList();

            var alivePrimary = alivePeers.FirstOrDefault(p => p.Role is SwarmRole.Primary or SwarmRole.HandingOff);

            if (currentRole is SwarmRole.Candidate or SwarmRole.Worker)
            {
                if (alivePrimary is not null)
                {
                    if (currentRole == SwarmRole.Candidate)
                    {
                        lock (_roleLock)
                        {
                            _role = SwarmRole.Worker;
                            _statusText = $"เป็น Worker (เครื่องหลัก: {alivePrimary.NodeName})";
                        }
                        _logs.Info(LogChannel.Swarm, $"เข้าร่วมเป็น Worker — เครื่องหลักคือ {alivePrimary.NodeName} (Score {alivePrimary.EffectiveScore})");
                    }
                    else
                    {
                        lock (_roleLock)
                        {
                            _statusText = $"เป็น Worker (เครื่องหลัก: {alivePrimary.NodeName})";
                        }
                    }
                    return;
                }

                // Wait a short initial grace period during startup so peers can be discovered before electing self.
                var startupElapsed = now - (_startedAtUtc ?? now);
                if (currentRole == SwarmRole.Candidate && startupElapsed < TimeSpan.FromMilliseconds(Math.Min(_timings.HeartbeatInterval.TotalMilliseconds * 1.2, 4000)))
                {
                    return;
                }

                if (local.EffectiveScore < 0)
                {
                    lock (_roleLock)
                    {
                        _role = SwarmRole.Worker;
                        _statusText = "โหมด Worker Only (รอเครื่องหลักออนไลน์)";
                    }
                    return;
                }

                var best = allEligible.FirstOrDefault();
                if (best?.NodeId == local.NodeId)
                {
                    await PromoteToPrimaryAsync(alivePeers.Count == 0
                        ? "เป็นเครื่องเดียวใน Swarm — เปิดทำงานเป็นเครื่องหลัก"
                        : "เครื่องหลักเดิมหลุดการติดต่อ — สลับขึ้นเป็นเครื่องหลัก (Failover)").ConfigureAwait(false);
                }
                return;
            }

            if (currentRole == SwarmRole.Primary && _settings.AutoFailback)
            {
                var stronger = alivePeers
                    .Where(p => p.EffectiveScore >= 0 && HardwareProfiler.CompareLeaderPriority(p, local) < 0)
                    .OrderBy(p => p, Comparer<SwarmNodeInfo>.Create(HardwareProfiler.CompareLeaderPriority))
                    .FirstOrDefault();

                if (stronger is null)
                {
                    _challengerNodeId = null;
                    _challengerSinceUtc = null;
                    lock (_roleLock) _statusText = alivePeers.Count > 0 ? $"เครื่องหลัก (Worker ออนไลน์ {alivePeers.Count})" : "เครื่องหลัก (รอเครื่องรองเชื่อมต่อ)";
                    return;
                }

                if (_challengerNodeId != stronger.NodeId)
                {
                    _challengerNodeId = stronger.NodeId;
                    _challengerSinceUtc = now;
                    _logs.Info(LogChannel.Swarm, $"พบเครื่องที่แรงกว่า ({stronger.NodeName} Score {stronger.EffectiveScore} > {local.EffectiveScore}) กำลังตรวจความเสถียร...");
                    return;
                }

                if (_challengerSinceUtc.HasValue && now - _challengerSinceUtc.Value >= _timings.StabilityDuration)
                {
                    await ExecuteHandoffToTargetAsync(stronger, waitForIdle: true, ct).ConfigureAwait(false);
                }
            }
        }
        finally
        {
            Interlocked.Exchange(ref _electionCycleRunning, 0);
        }
    }

    private async Task HandleSplitBrainIfNeededAsync(SwarmNodeInfo otherPrimary)
    {
        var local = BuildLocalNodeSnapshot();
        if (local.Role != SwarmRole.Primary) return;

        if (HardwareProfiler.CompareLeaderPriority(otherPrimary, local) < 0)
        {
            _logs.Warn(LogChannel.Swarm, $"ตรวจพบ Split-Brain กับ {otherPrimary.NodeName} (Score สูงกว่า) — ลดบทบาทเป็น Worker ทันที");
            lock (_roleLock)
            {
                _role = SwarmRole.Worker;
                _statusText = $"เป็น Worker (เครื่องหลัก: {otherPrimary.NodeName})";
            }
            try { await _stopBotCallback().ConfigureAwait(false); } catch { }
            EmitClusterChanged();
        }
    }

    private async Task PromoteToPrimaryAsync(string reason)
    {
        lock (_roleLock)
        {
            if (_role == SwarmRole.Primary) return;
            _role = SwarmRole.Primary;
            _term++;
            _challengerNodeId = null;
            _challengerSinceUtc = null;
            _statusText = "เครื่องหลัก (กำลังเปิดบอท...)";
        }

        _logs.Info(LogChannel.Swarm, $"★ เลื่อนเป็น Primary (Term {_term}): {reason}");
        NotificationRequested?.Invoke("NaoBot Swarm: เครื่องหลัก", $"{_settings.NodeName} ทำหน้าที่เป็นเครื่องหลักแล้ว ({reason})", false);

        try
        {
            await _startBotCallback().ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            _logs.Error(LogChannel.Swarm, $"เปิด Discord Bot หลังเลื่อนเป็น Primary ไม่สำเร็จ: {ex.Message}");
        }

        lock (_roleLock)
        {
            if (_role == SwarmRole.Primary)
            {
                var count = GetAlivePeers().Count;
                _statusText = count > 0 ? $"เครื่องหลัก (Worker ออนไลน์ {count})" : "เครื่องหลัก";
            }
        }
        EmitClusterChanged();
    }

    private async Task ExecuteHandoffToTargetAsync(SwarmNodeInfo target, bool waitForIdle, CancellationToken ct)
    {
        if (Interlocked.CompareExchange(ref _handoffInProgress, 1, 0) != 0) return;
        try
        {
            if (waitForIdle && _getBotIdleCallback is not null)
            {
                var idle = await _getBotIdleCallback().ConfigureAwait(false);
                if (idle is not null)
                {
                    if (idle.ActiveTurns > 0 || idle.ActiveVoiceSessions > 0)
                    {
                        lock (_roleLock) _statusText = $"รอส่งไม้ต่อให้ {target.NodeName} (กำลังตอบ/อยู่ในห้องเสียง)";
                        EmitClusterChanged();
                        return;
                    }
                    var idleSec = idle.IdleSinceMs / 1000.0;
                    if (idleSec < _settings.FailbackIdleSeconds)
                    {
                        lock (_roleLock) _statusText = $"รอส่งไม้ต่อให้ {target.NodeName} (Idle {idleSec:0}/{_settings.FailbackIdleSeconds}s)";
                        EmitClusterChanged();
                        return;
                    }
                }
            }

            lock (_roleLock)
            {
                _role = SwarmRole.HandingOff;
                _statusText = $"กำลังส่งไม้ต่อให้ {target.NodeName}...";
            }
            EmitClusterChanged();
            _logs.Info(LogChannel.Swarm, $"กำลังทำ Graceful Failback ส่งไม้ต่อให้ {target.NodeName}...");

            // 1. Push latest WAL-safe snapshot before stepping down
            try
            {
                var bundle = await SwarmStateSync.BuildBundleAsync(_env.ProjectRoot, _requestBotDbSnapshotCallback, ct).ConfigureAwait(false);
                lock (_roleLock) _stateVersion = bundle.StateVersion;
                await SendSignedBytesAsync(target, "/swarm/sync/import", bundle.ZipBytes, "application/zip", ct).ConfigureAwait(false);
                _logs.Info(LogChannel.Swarm, $"ซิงก์ข้อมูลล่าสุดให้ {target.NodeName} ก่อนส่งไม้ต่อสำเร็จ ({bundle.StateVersion})");
            }
            catch (Exception ex)
            {
                _logs.Warn(LogChannel.Swarm, $"ซิงก์ข้อมูลก่อนส่งไม้ต่อไม่สำเร็จ: {ex.Message}");
            }

            // 2. Stop local Discord Bot so there is never duplicate login
            await _stopBotCallback().ConfigureAwait(false);

            // 3. Grant leadership
            var newTerm = _term + 1;
            var handoffReq = new HandoffRequest("GrantLeadership", _settings.NodeId, target.NodeId, newTerm, _stateVersion);
            var resp = await SendSignedJsonAsync<HandoffRequest, HandoffResponse>(target, "/swarm/handoff", handoffReq, ct).ConfigureAwait(false);

            lock (_roleLock)
            {
                _term = resp?.Term ?? newTerm;
                _role = SwarmRole.Worker;
                _challengerNodeId = null;
                _challengerSinceUtc = null;
                _statusText = $"เป็น Worker (ส่งไม้ต่อให้ {target.NodeName} แล้ว)";
            }

            _logs.Info(LogChannel.Swarm, $"ส่งไม้ต่อให้ {target.NodeName} เรียบร้อยแล้ว");
            NotificationRequested?.Invoke("NaoBot Swarm: ส่งไม้ต่อแล้ว", $"สลับเครื่องหลักกลับไปที่ {target.NodeName} เรียบร้อย", false);
            EmitClusterChanged();
        }
        catch (Exception ex)
        {
            _logs.Error(LogChannel.Swarm, $"ส่งไม้ต่อให้ {target.NodeName} ไม่สำเร็จ: {ex.Message} — คงสถานะเครื่องหลักเดิม");
            lock (_roleLock) _role = SwarmRole.Primary;
            try { await _startBotCallback().ConfigureAwait(false); } catch { }
            EmitClusterChanged();
        }
        finally
        {
            Interlocked.Exchange(ref _handoffInProgress, 0);
        }
    }

    private async Task<bool> PushSyncToAllPeersAsync(CancellationToken ct)
    {
        var peers = GetAlivePeers();
        if (peers.Count == 0) return false;

        try
        {
            var bundle = await SwarmStateSync.BuildBundleAsync(_env.ProjectRoot, _requestBotDbSnapshotCallback, ct).ConfigureAwait(false);
            if (bundle.FileCount == 0) return false;

            lock (_roleLock)
            {
                _stateVersion = bundle.StateVersion;
                _lastSyncUtc = DateTimeOffset.UtcNow;
            }

            int okCount = 0;
            foreach (var peer in peers)
            {
                try
                {
                    bool ok = await SendSignedBytesAsync(peer, "/swarm/sync/import", bundle.ZipBytes, "application/zip", ct).ConfigureAwait(false);
                    if (ok) okCount++;
                }
                catch (Exception ex)
                {
                    _logs.Warn(LogChannel.Swarm, $"ส่ง Sync ไปยัง {peer.NodeName} ไม่สำเร็จ: {ex.Message}");
                }
            }

            if (okCount > 0)
            {
                _logs.Info(LogChannel.Swarm, $"ซิงก์ข้อมูลไปยัง Worker {okCount}/{peers.Count} เครื่องสำเร็จ (v:{bundle.StateVersion})");
            }
            EmitClusterChanged();
            return okCount > 0;
        }
        catch (Exception ex)
        {
            _logs.Warn(LogChannel.Swarm, $"สร้าง Sync bundle ไม่สำเร็จ: {ex.Message}");
            return false;
        }
    }

    private IReadOnlyList<SwarmNodeInfo> GetAlivePeers()
    {
        var now = DateTimeOffset.UtcNow;
        return _peers.Values
            .Where(p => now - p.LastSeenUtc <= _timings.FailoverTimeout)
            .ToList();
    }

    private BeaconMessage BuildBeacon()
    {
        var local = GetSnapshot().LocalNode ?? BuildLocalNodeSnapshot();
        return new BeaconMessage(
            V: 1,
            Fp: SwarmCrypto.ComputeClusterFingerprint(_settings.ClusterKey),
            NodeId: _settings.NodeId,
            NodeName: _settings.NodeName,
            HttpPort: ActualListenPort > 0 ? ActualListenPort : _settings.ListenPort,
            Score: local.EffectiveScore,
            Role: local.Role.ToString(),
            Term: local.Term,
            PairingActive: _pairing.IsPairingActive());
    }

    private async Task<TResp?> SendSignedJsonAsync<TReq, TResp>(
        SwarmNodeInfo peer,
        string path,
        TReq body,
        CancellationToken ct)
    {
        return await SendSignedJsonToEndpointAsync<TReq, TResp>($"{peer.Address}:{peer.HttpPort}", path, body, ct).ConfigureAwait(false);
    }

    private async Task<TResp?> SendSignedJsonToEndpointAsync<TReq, TResp>(
        string hostAndPort,
        string path,
        TReq body,
        CancellationToken ct)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(body);
        var url = $"http://{hostAndPort}{path}";
        using var req = new HttpRequestMessage(HttpMethod.Post, url)
        {
            Content = new ByteArrayContent(bytes)
        };
        req.Content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/json");
        ApplySignatureHeaders(req, "POST", path, bytes);

        using var resp = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!resp.IsSuccessStatusCode) return default;
        return await resp.Content.ReadFromJsonAsync<TResp>(cancellationToken: ct).ConfigureAwait(false);
    }

    private async Task<bool> SendSignedBytesAsync(
        SwarmNodeInfo peer,
        string path,
        byte[] bytes,
        string contentType,
        CancellationToken ct)
    {
        var url = $"http://{peer.Address}:{peer.HttpPort}{path}";
        using var req = new HttpRequestMessage(HttpMethod.Post, url)
        {
            Content = new ByteArrayContent(bytes)
        };
        req.Content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue(contentType);
        ApplySignatureHeaders(req, "POST", path, bytes);

        using var resp = await _http.SendAsync(req, ct).ConfigureAwait(false);
        return resp.IsSuccessStatusCode;
    }

    private void ApplySignatureHeaders(HttpRequestMessage req, string method, string pathAndQuery, byte[] body)
    {
        var ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var sig = SwarmCrypto.SignRequest(_settings.ClusterKey, method, pathAndQuery, ts, body);
        req.Headers.TryAddWithoutValidation(SwarmCrypto.TimestampHeader, ts.ToString());
        req.Headers.TryAddWithoutValidation(SwarmCrypto.SignatureHeader, sig);
        req.Headers.TryAddWithoutValidation(SwarmCrypto.NodeIdHeader, _settings.NodeId);
    }

    private void EmitClusterChanged() => ClusterChanged?.Invoke(GetSnapshot());

    public async ValueTask DisposeAsync()
    {
        await StopAsync().ConfigureAwait(false);
        await _router.DisposeAsync().ConfigureAwait(false);
        _http.Dispose();
        _proxyHttp.Dispose();
    }
}
