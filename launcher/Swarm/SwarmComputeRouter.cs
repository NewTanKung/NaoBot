using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.Logging;

namespace NaoBotLauncher.Swarm;

public sealed record ComputeTarget(bool IsLocal, string BaseUrl, string NodeId, string NodeName);

public sealed class SwarmComputeRouter : IAsyncDisposable
{
    public const double LowVramOffloadThresholdGb = 2.5;

    private static readonly HashSet<string> HopByHopHeaders = new(StringComparer.OrdinalIgnoreCase)
    {
        "Host", "Connection", "Transfer-Encoding", "Keep-Alive", "Upgrade",
        "Proxy-Authenticate", "Proxy-Authorization", "TE", "Trailer", "Content-Length"
    };

    private readonly string _localOllamaHost;
    private readonly string _localVoiceUrl;
    private readonly Func<string> _clusterKeyProvider;
    private readonly Func<string> _localNodeIdProvider;
    private readonly Func<SwarmNodeInfo?> _localNodeProvider;
    private readonly Func<IReadOnlyList<SwarmNodeInfo>> _peersProvider;
    private readonly Action<string>? _logInfo;
    private readonly Action<string>? _logWarn;
    private HttpClient? _http;

    private WebApplication? _app;
    private int _localInFlightOllama;
    private int _localInFlightVoice;

    private long _localChatCount;
    private long _workerChatCount;
    private long _localMemoryCount;
    private long _workerMemoryCount;
    private long _localVisionCount;
    private long _workerVisionCount;
    private long _localVoiceCount;
    private long _workerVoiceCount;
    private long _failoverCount;

    public int ActualPort { get; private set; }
    public int LocalInFlightOllama => Volatile.Read(ref _localInFlightOllama);
    public int LocalInFlightVoice => Volatile.Read(ref _localInFlightVoice);

    public SwarmComputeRouter(
        string localOllamaHost,
        string localVoiceUrl,
        Func<string> clusterKeyProvider,
        Func<string> localNodeIdProvider,
        Func<SwarmNodeInfo?> localNodeProvider,
        Func<IReadOnlyList<SwarmNodeInfo>> peersProvider,
        Action<string>? logInfo = null,
        Action<string>? logWarn = null)
    {
        _localOllamaHost = localOllamaHost.TrimEnd('/');
        _localVoiceUrl = localVoiceUrl.TrimEnd('/');
        _clusterKeyProvider = clusterKeyProvider;
        _localNodeIdProvider = localNodeIdProvider;
        _localNodeProvider = localNodeProvider;
        _peersProvider = peersProvider;
        _logInfo = logInfo;
        _logWarn = logWarn;
        _http = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
    }

    public ComputeRoutingStats GetStats() => new(
        LocalChatCount: Interlocked.Read(ref _localChatCount),
        WorkerChatCount: Interlocked.Read(ref _workerChatCount),
        LocalMemoryCount: Interlocked.Read(ref _localMemoryCount),
        WorkerMemoryCount: Interlocked.Read(ref _workerMemoryCount),
        LocalVisionCount: Interlocked.Read(ref _localVisionCount),
        WorkerVisionCount: Interlocked.Read(ref _workerVisionCount),
        LocalVoiceCount: Interlocked.Read(ref _localVoiceCount),
        WorkerVoiceCount: Interlocked.Read(ref _workerVoiceCount),
        FailoverCount: Interlocked.Read(ref _failoverCount));

    public async Task StartAsync(int listenPort, CancellationToken ct = default)
    {
        if (_app is not null) return;
        _http ??= new HttpClient { Timeout = Timeout.InfiniteTimeSpan };

        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(kestrel =>
        {
            kestrel.Limits.MaxRequestBodySize = 100L * 1024 * 1024;
            kestrel.Listen(IPAddress.Loopback, listenPort, o => o.Protocols = HttpProtocols.Http1);
        });

        var app = builder.Build();
        app.Map("/ollama/{**path}", ctx => HandleOllamaProxyAsync(ctx, ctx.Request.RouteValues["path"]?.ToString() ?? string.Empty));
        app.Map("/voice/{**path}", ctx => HandleVoiceProxyAsync(ctx, ctx.Request.RouteValues["path"]?.ToString() ?? string.Empty));
        app.MapGet("/health", () => Results.Ok(new { ok = true, stats = GetStats() }));

        await app.StartAsync(ct).ConfigureAwait(false);
        _app = app;

        var firstUrl = app.Urls.FirstOrDefault();
        if (firstUrl is not null && Uri.TryCreate(firstUrl, UriKind.Absolute, out var uri))
        {
            ActualPort = uri.Port;
        }
        else
        {
            ActualPort = listenPort;
        }

        _logInfo?.Invoke($"Local Compute Router listening on 127.0.0.1:{ActualPort}");
    }

    public static IReadOnlyList<ComputeTarget> SelectOllamaTargets(
        string workload,
        string? requestedModel,
        SwarmNodeInfo local,
        int localInFlight,
        IReadOnlyList<SwarmNodeInfo> peers,
        string localOllamaHost)
    {
        var targets = new List<ComputeTarget>();
        var localTarget = new ComputeTarget(true, localOllamaHost.TrimEnd('/'), local.NodeId, local.NodeName);

        bool HasModel(SwarmNodeInfo node)
        {
            if (string.IsNullOrWhiteSpace(requestedModel)) return true;
            return node.Hardware.InstalledOllamaModels.Any(m =>
                string.Equals(m.Trim(), requestedModel.Trim(), StringComparison.OrdinalIgnoreCase));
        }

        var matchingPeers = peers
            .Where(p => !p.IsLocal && p.OllamaOnline && HasModel(p))
            .OrderBy(p => p.InFlightOllama)
            .ThenByDescending(p => p.EffectiveScore)
            .ToList();

        var idleMatchingPeers = matchingPeers.Where(p => p.InFlightOllama == 0).ToList();
        var busyMatchingPeers = matchingPeers.Where(p => p.InFlightOllama > 0).ToList();

        ComputeTarget ToRemote(SwarmNodeInfo p) =>
            new(false, $"http://{p.Address}:{p.HttpPort}/swarm/proxy/ollama", p.NodeId, p.NodeName);

        var wl = (workload ?? "chat").ToLowerInvariant();
        if (wl is "memory_extract" or "vision")
        {
            // Offload background memory extraction & vision to idle Workers first to protect Primary VRAM.
            targets.AddRange(idleMatchingPeers.Select(ToRemote));
            if (local.OllamaOnline) targets.Add(localTarget);
            targets.AddRange(busyMatchingPeers.Select(ToRemote));
        }
        else
        {
            // Main chat: prefer idle Primary; overflow to idle matching Worker if Primary is busy.
            if (local.OllamaOnline && localInFlight == 0)
            {
                targets.Add(localTarget);
                targets.AddRange(idleMatchingPeers.Select(ToRemote));
                targets.AddRange(busyMatchingPeers.Select(ToRemote));
            }
            else
            {
                targets.AddRange(idleMatchingPeers.Select(ToRemote));
                if (local.OllamaOnline) targets.Add(localTarget);
                targets.AddRange(busyMatchingPeers.Select(ToRemote));
            }
        }

        if (targets.Count == 0 && !local.OllamaOnline && peers.Any(p => !p.IsLocal && p.OllamaOnline))
        {
            // Last resort fallback if model metadata wasn't reported yet.
            targets.AddRange(peers.Where(p => !p.IsLocal && p.OllamaOnline)
                .OrderBy(p => p.InFlightOllama)
                .ThenByDescending(p => p.EffectiveScore)
                .Select(ToRemote));
        }

        if (targets.Count == 0)
        {
            targets.Add(localTarget);
        }

        return targets;
    }

    public static IReadOnlyList<ComputeTarget> SelectVoiceTargets(
        SwarmNodeInfo local,
        int localInFlight,
        IReadOnlyList<SwarmNodeInfo> peers,
        string localVoiceUrl)
    {
        var targets = new List<ComputeTarget>();
        var localTarget = new ComputeTarget(true, localVoiceUrl.TrimEnd('/'), local.NodeId, local.NodeName);

        var onlinePeers = peers
            .Where(p => !p.IsLocal && p.VoiceOnline)
            .OrderBy(p => p.InFlightVoice)
            .ThenByDescending(p => p.EffectiveScore)
            .ToList();

        var idlePeers = onlinePeers.Where(p => p.InFlightVoice == 0).ToList();
        var busyPeers = onlinePeers.Where(p => p.InFlightVoice > 0).ToList();

        ComputeTarget ToRemote(SwarmNodeInfo p) =>
            new(false, $"http://{p.Address}:{p.HttpPort}/swarm/proxy/voice", p.NodeId, p.NodeName);

        bool localVramTight = local.Hardware.HasNvidiaGpu && local.Hardware.GpuVramFreeGb > 0 && local.Hardware.GpuVramFreeGb < LowVramOffloadThresholdGb;
        bool preferWorker = (!local.VoiceOnline) || (localVramTight && onlinePeers.Count > 0) || (localInFlight > 0 && idlePeers.Count > 0);

        if (preferWorker)
        {
            targets.AddRange(idlePeers.Select(ToRemote));
            targets.AddRange(busyPeers.Select(ToRemote));
            if (local.VoiceOnline) targets.Add(localTarget);
        }
        else
        {
            if (local.VoiceOnline) targets.Add(localTarget);
            targets.AddRange(idlePeers.Select(ToRemote));
            targets.AddRange(busyPeers.Select(ToRemote));
        }

        if (targets.Count == 0)
        {
            targets.Add(localTarget);
        }

        return targets;
    }

    private async Task HandleOllamaProxyAsync(HttpContext ctx, string subPath)
    {
        var bodyBytes = await ReadBodyBytesAsync(ctx.Request, ctx.RequestAborted).ConfigureAwait(false);
        var workload = ctx.Request.Headers["x-nao-workload"].FirstOrDefault() ?? "chat";
        var requestedModel = TryExtractModelFromJson(bodyBytes);

        var local = _localNodeProvider() ?? BuildDummyLocal();
        var targets = SelectOllamaTargets(workload, requestedModel, local, LocalInFlightOllama, _peersProvider(), _localOllamaHost);

        await ForwardWithFallbackAsync(ctx, subPath, bodyBytes, targets, isVoice: false, workload).ConfigureAwait(false);
    }

    private async Task HandleVoiceProxyAsync(HttpContext ctx, string subPath)
    {
        var bodyBytes = await ReadBodyBytesAsync(ctx.Request, ctx.RequestAborted).ConfigureAwait(false);
        var local = _localNodeProvider() ?? BuildDummyLocal();
        var targets = SelectVoiceTargets(local, LocalInFlightVoice, _peersProvider(), _localVoiceUrl);

        await ForwardWithFallbackAsync(ctx, subPath, bodyBytes, targets, isVoice: true, "voice").ConfigureAwait(false);
    }

    private async Task ForwardWithFallbackAsync(
        HttpContext ctx,
        string subPath,
        byte[] bodyBytes,
        IReadOnlyList<ComputeTarget> targets,
        bool isVoice,
        string workload)
    {
        var query = ctx.Request.QueryString.HasValue ? ctx.Request.QueryString.Value : string.Empty;
        var relative = "/" + subPath.TrimStart('/') + query;
        var method = new HttpMethod(ctx.Request.Method);
        Exception? lastErr = null;

        var http = Volatile.Read(ref _http);
        if (http is null)
        {
            ctx.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
            await ctx.Response.WriteAsJsonAsync(new { error = "Compute router is stopped" }).ConfigureAwait(false);
            return;
        }

        for (int i = 0; i < targets.Count; i++)
        {
            var target = targets[i];
            var targetUrl = target.BaseUrl + relative;
            if (!Uri.TryCreate(targetUrl, UriKind.Absolute, out var targetUri)) continue;

            using var req = new HttpRequestMessage(method, targetUri);
            if (bodyBytes.Length > 0 || method == HttpMethod.Post || method == HttpMethod.Put || method == HttpMethod.Patch)
            {
                req.Content = new ByteArrayContent(bodyBytes);
                if (!string.IsNullOrWhiteSpace(ctx.Request.ContentType))
                {
                    req.Content.Headers.TryAddWithoutValidation("Content-Type", ctx.Request.ContentType);
                }
            }

            foreach (var header in ctx.Request.Headers)
            {
                if (HopByHopHeaders.Contains(header.Key)) continue;
                if (header.Key.StartsWith("Content-", StringComparison.OrdinalIgnoreCase)) continue;
                req.Headers.TryAddWithoutValidation(header.Key, header.Value.ToArray());
            }

            if (!target.IsLocal)
            {
                var key = _clusterKeyProvider();
                var ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                var signPath = targetUri.PathAndQuery;
                var sig = SwarmCrypto.SignRequest(key, method.Method, signPath, ts, bodyBytes);
                req.Headers.TryAddWithoutValidation(SwarmCrypto.TimestampHeader, ts.ToString());
                req.Headers.TryAddWithoutValidation(SwarmCrypto.SignatureHeader, sig);
                req.Headers.TryAddWithoutValidation(SwarmCrypto.NodeIdHeader, _localNodeIdProvider());
            }

            if (target.IsLocal)
            {
                if (isVoice) Interlocked.Increment(ref _localInFlightVoice);
                else Interlocked.Increment(ref _localInFlightOllama);
            }

            try
            {
                using var resp = await http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ctx.RequestAborted).ConfigureAwait(false);
                // If remote proxy returned 502/503/504 and another target exists, fall back transparently.
                if (!resp.IsSuccessStatusCode && (int)resp.StatusCode is 502 or 503 or 504 && i < targets.Count - 1)
                {
                    Interlocked.Increment(ref _failoverCount);
                    _logWarn?.Invoke($"[Router] {target.NodeName} returned {(int)resp.StatusCode} for {workload}, falling back...");
                    continue;
                }

                RecordStats(isVoice, workload, target.IsLocal);
                if (i > 0) Interlocked.Increment(ref _failoverCount);

                ctx.Response.StatusCode = (int)resp.StatusCode;
                foreach (var h in resp.Headers)
                {
                    if (HopByHopHeaders.Contains(h.Key)) continue;
                    ctx.Response.Headers[h.Key] = h.Value.ToArray();
                }
                foreach (var h in resp.Content.Headers)
                {
                    if (HopByHopHeaders.Contains(h.Key)) continue;
                    ctx.Response.Headers[h.Key] = h.Value.ToArray();
                }

                ctx.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();
                await using var respStream = await resp.Content.ReadAsStreamAsync(ctx.RequestAborted).ConfigureAwait(false);
                await respStream.CopyToAsync(ctx.Response.Body, ctx.RequestAborted).ConfigureAwait(false);
                return;
            }
            catch (OperationCanceledException) when (ctx.RequestAborted.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex)
            {
                lastErr = ex;
                if (i < targets.Count - 1)
                {
                    Interlocked.Increment(ref _failoverCount);
                    _logWarn?.Invoke($"[Router] Target {target.NodeName} failed for {workload} ({ex.Message}), trying next node...");
                }
            }
            finally
            {
                if (target.IsLocal)
                {
                    if (isVoice) Interlocked.Decrement(ref _localInFlightVoice);
                    else Interlocked.Decrement(ref _localInFlightOllama);
                }
            }
        }

        ctx.Response.StatusCode = StatusCodes.Status502BadGateway;
        await ctx.Response.WriteAsJsonAsync(new { error = lastErr?.Message ?? "No healthy compute target available" }).ConfigureAwait(false);
    }

    private void RecordStats(bool isVoice, string workload, bool isLocal)
    {
        if (isVoice)
        {
            if (isLocal) Interlocked.Increment(ref _localVoiceCount);
            else Interlocked.Increment(ref _workerVoiceCount);
            return;
        }

        switch (workload.ToLowerInvariant())
        {
            case "memory_extract":
                if (isLocal) Interlocked.Increment(ref _localMemoryCount);
                else Interlocked.Increment(ref _workerMemoryCount);
                break;
            case "vision":
                if (isLocal) Interlocked.Increment(ref _localVisionCount);
                else Interlocked.Increment(ref _workerVisionCount);
                break;
            default:
                if (isLocal) Interlocked.Increment(ref _localChatCount);
                else Interlocked.Increment(ref _workerChatCount);
                break;
        }
    }

    private SwarmNodeInfo BuildDummyLocal() => new(
        NodeId: _localNodeIdProvider(),
        NodeName: Environment.MachineName,
        Address: "127.0.0.1",
        HttpPort: 0,
        Role: SwarmRole.Primary,
        Term: 0,
        EffectiveScore: 0,
        RawHardwareScore: 0,
        RolePreference: "Auto",
        OllamaOnline: true,
        VoiceOnline: true,
        BotRunning: true,
        InFlightOllama: LocalInFlightOllama,
        InFlightVoice: LocalInFlightVoice,
        Hardware: new HardwareProfile("Unknown", 0, 0, 0, false, 16, 8, Environment.ProcessorCount, []),
        StateVersion: "",
        LastSeenUtc: DateTimeOffset.UtcNow,
        IsLocal: true);

    private static async Task<byte[]> ReadBodyBytesAsync(HttpRequest request, CancellationToken ct)
    {
        if (request.ContentLength == 0 && !request.Headers.ContainsKey("Transfer-Encoding"))
        {
            return [];
        }
        using var ms = new MemoryStream();
        await request.Body.CopyToAsync(ms, ct).ConfigureAwait(false);
        return ms.ToArray();
    }

    private static string? TryExtractModelFromJson(byte[] bodyBytes)
    {
        if (bodyBytes.Length == 0 || bodyBytes[0] != (byte)'{') return null;
        try
        {
            using var doc = JsonDocument.Parse(bodyBytes);
            if (doc.RootElement.TryGetProperty("model", out var prop) && prop.ValueKind == JsonValueKind.String)
            {
                return prop.GetString();
            }
        }
        catch
        {
            // Ignore non-JSON bodies.
        }
        return null;
    }

    public async Task StopAsync()
    {
        if (_app is not null)
        {
            try { await _app.StopAsync().ConfigureAwait(false); } catch { }
            await _app.DisposeAsync().ConfigureAwait(false);
            _app = null;
        }
    }

    public async ValueTask DisposeAsync()
    {
        await StopAsync().ConfigureAwait(false);
        var http = Interlocked.Exchange(ref _http, null);
        http?.Dispose();
    }
}
