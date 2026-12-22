using System.IO;
using System.IO.Compression;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using NaoBotLauncher.Infrastructure;
using NaoBotLauncher.Services;
using NaoBotLauncher.Swarm;
using NaoBotLauncher.Updater;
using NaoBotSetup.Core;
using NaoBotUpdater.Core;

int passed = 0;
int failed = 0;

void RunTest(string name, Action body)
{
    try
    {
        body();
        Console.WriteLine($"[PASS] {name}");
        passed++;
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[FAIL] {name}: {ex}");
        failed++;
    }
}

async Task RunTestAsync(string name, Func<Task> body)
{
    try
    {
        await body();
        Console.WriteLine($"[PASS] {name}");
        passed++;
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[FAIL] {name}: {ex}");
        failed++;
    }
}

void Assert(bool condition, string message)
{
    if (!condition) throw new Exception(message);
}

void AssertEqual<T>(T expected, T actual, string message)
{
    if (!EqualityComparer<T>.Default.Equals(expected, actual))
    {
        throw new Exception($"{message} (expected: '{expected}', actual: '{actual}')");
    }
}

void WithTempDir(Action<string> action)
{
    var dir = Path.Combine(Path.GetTempPath(), "naobot-launcher-tests-" + Guid.NewGuid().ToString("N"));
    Directory.CreateDirectory(dir);
    try { action(dir); }
    finally { try { Directory.Delete(dir, recursive: true); } catch { } }
}

async Task WithTempDirAsync(Func<string, Task> action)
{
    var dir = Path.Combine(Path.GetTempPath(), "naobot-launcher-tests-" + Guid.NewGuid().ToString("N"));
    Directory.CreateDirectory(dir);
    try { await action(dir); }
    finally { try { Directory.Delete(dir, recursive: true); } catch { } }
}

async Task<bool> WaitUntilAsync(Func<bool> predicate, int timeoutMs = 8000, int stepMs = 100)
{
    var deadline = DateTimeOffset.UtcNow.AddMilliseconds(timeoutMs);
    while (DateTimeOffset.UtcNow < deadline)
    {
        if (predicate()) return true;
        await Task.Delay(stepMs);
    }
    return predicate();
}

// =====================================================================
// EXISTING LAUNCHER UNIT TESTS
// =====================================================================
RunTest("EnvConfigReader parses UTF-8 Thai values, quotes, comments, and ignores secrets", () =>
{
    var sample = """
        # Comment line
        BOT_NAME="นาโอะจัง"
        OLLAMA_HOST='http://127.0.0.1:11434/'
        OLLAMA_MODEL=qwen3.5:9b
        VOICE_SERVICE_URL=http://127.0.0.1:9999/
        DASHBOARD_ENABLED=true
        DASHBOARD_PORT=3456
        DASHBOARD_PUBLIC_URL=https://nao.nisapakul.com
        DISCORD_TOKEN=super-secret-token-should-not-load
        DISCORD_CLIENT_SECRET=another-secret
        DASHBOARD_BRIDGE_KEY=bridge-secret
        DASHBOARD_SESSION_SECRET=session-secret
        """;

    var parsed = EnvConfigReader.ParseContent(sample);
    AssertEqual("นาโอะจัง", parsed["BOT_NAME"], "BOT_NAME");
    Assert(!parsed.ContainsKey("DISCORD_TOKEN"), "DISCORD_TOKEN ignored");
    Assert(!parsed.ContainsKey("DISCORD_CLIENT_SECRET"), "DISCORD_CLIENT_SECRET ignored");

    WithTempDir(dir =>
    {
        File.WriteAllText(Path.Combine(dir, ".env"), sample, Encoding.UTF8);
        var cfg = EnvConfigReader.Load(dir);
        AssertEqual("นาโอะจัง", cfg.BotName, "BotName");
        AssertEqual("http://127.0.0.1:11434", cfg.OllamaHost, "OllamaHost trimmed");
        AssertEqual(9999, cfg.VoicePort, "VoicePort");
        AssertEqual(3456, cfg.DashboardPort, "DashboardPort");
    });
});

RunTest("EnvConfigReader falls back to defaults when .env is missing", () =>
{
    WithTempDir(dir =>
    {
        var cfg = EnvConfigReader.Load(dir);
        AssertEqual("นาโอะ", cfg.BotName, "Default BotName");
        AssertEqual("http://127.0.0.1:11434", cfg.OllamaHost, "Default OllamaHost");
        AssertEqual(8765, cfg.VoicePort, "Default VoicePort");
    });
});

RunTest("LauncherSettings round-trips JSON including Swarm defaults and validates BotMode", () =>
{
    WithTempDir(dir =>
    {
        var path = Path.Combine(dir, "runtime", "launcher-settings.json");
        var defaults = LauncherSettings.Load(path);
        Assert(defaults.AutoStartOnLaunch, "Default AutoStartOnLaunch");
        Assert(!defaults.Swarm.Enabled, "Default Swarm disabled");
        Assert(!string.IsNullOrEmpty(defaults.Swarm.NodeId), "Auto-generated NodeId");
        AssertEqual(18765, defaults.Swarm.ListenPort, "Default ListenPort");

        defaults.IncludeVoiceInStartAll = false;
        defaults.BotMode = "dev";
        defaults.Swarm.Enabled = true;
        defaults.Swarm.RolePreference = "PreferPrimary";
        defaults.Save(path);

        var loaded = LauncherSettings.Load(path);
        Assert(!loaded.IncludeVoiceInStartAll, "Saved IncludeVoiceInStartAll");
        AssertEqual("dev", loaded.BotMode, "Saved BotMode");
        Assert(loaded.Swarm.Enabled, "Saved Swarm.Enabled");
        AssertEqual("PreferPrimary", loaded.Swarm.RolePreference, "Saved RolePreference");

        File.WriteAllText(path, """{"BotMode":"invalid","Swarm":{"RolePreference":"bogus","PriorityBonus":9999}}""");
        var sanitized = LauncherSettings.Load(path);
        AssertEqual("prod", sanitized.BotMode, "Invalid BotMode -> prod");
        AssertEqual("Auto", sanitized.Swarm.RolePreference, "Invalid RolePreference -> Auto");
        AssertEqual(2000, sanitized.Swarm.PriorityBonus, "PriorityBonus clamped");
    });
});

RunTest("BuildFreshnessChecker detects missing, stale, and fresh dist", () =>
{
    WithTempDir(botDir =>
    {
        var srcDir = Path.Combine(botDir, "src");
        var distDir = Path.Combine(botDir, "dist");
        Directory.CreateDirectory(srcDir);
        Directory.CreateDirectory(distDir);
        Assert(BuildFreshnessChecker.Check(botDir).NeedsBuild, "Missing dist");

        var srcFile = Path.Combine(srcDir, "index.ts");
        var distFile = Path.Combine(distDir, "index.js");
        File.WriteAllText(srcFile, "export {};");
        File.WriteAllText(distFile, "export {};");
        var t0 = DateTime.UtcNow.AddMinutes(-10);
        File.SetLastWriteTimeUtc(srcFile, t0);
        File.SetLastWriteTimeUtc(distFile, t0.AddMinutes(5));
        Assert(!BuildFreshnessChecker.Check(botDir).NeedsBuild, "Fresh dist");

        File.SetLastWriteTimeUtc(srcFile, t0.AddMinutes(8));
        Assert(BuildFreshnessChecker.Check(botDir).NeedsBuild, "Stale dist");
    });
});

RunTest("RestartBackoffPolicy progresses delay, trips circuit breaker, and resets", () =>
{
    var policy = new RestartBackoffPolicy(TimeSpan.FromMinutes(5), maxCrashesInWindow: 5);
    var t0 = DateTimeOffset.UtcNow;
    Assert(policy.RecordCrash(t0).Delay == TimeSpan.FromSeconds(3), "Crash 1 -> 3s");
    Assert(policy.RecordCrash(t0.AddSeconds(10)).Delay == TimeSpan.FromSeconds(6), "Crash 2 -> 6s");
    Assert(policy.RecordCrash(t0.AddSeconds(20)).Delay == TimeSpan.FromSeconds(15), "Crash 3 -> 15s");
    Assert(policy.RecordCrash(t0.AddSeconds(30)).Delay == TimeSpan.FromSeconds(30), "Crash 4 -> 30s");
    Assert(policy.RecordCrash(t0.AddSeconds(40)).Delay == TimeSpan.FromSeconds(30), "Crash 5 -> 30s");
    Assert(!policy.RecordCrash(t0.AddSeconds(50)).ShouldRestart, "Crash 6 trips breaker");
    Assert(policy.RecordCrash(t0.AddMinutes(6)).ShouldRestart, "Window expiry resets");
    policy.Reset();
    AssertEqual(1, policy.RecordCrash(t0.AddMinutes(6).AddSeconds(1)).CrashCountInWindow, "Reset clears");
});

RunTest("LogManager strips ANSI, filters channels, caps buffer, and writes UTF-8 daily logs", () =>
{
    WithTempDir(logDir =>
    {
        var logs = new LogManager(logDir);
        logs.Info(LogChannel.Bot, "\x1B[32mสวัสดี Discord\x1B[0m");
        logs.Info(LogChannel.Swarm, "Primary elected");
        AssertEqual("สวัสดี Discord", logs.GetEntries(LogChannel.Bot)[0].Message, "ANSI stripped");
        AssertEqual(1, logs.GetEntries(LogChannel.Swarm).Count, "Swarm channel");
        for (int i = 0; i < LogManager.PerChannelCapacity + 25; i++) logs.Info(LogChannel.Ollama, $"l{i}");
        AssertEqual(LogManager.PerChannelCapacity, logs.GetEntries(LogChannel.Ollama).Count, "Capped");
    });
});

RunTest("JobObjectManager initializes cleanly on Windows", () =>
{
    using var job = new JobObjectManager();
    Assert(job.IsActive, "JobObject active");
});

// =====================================================================
// SWARM UNIT TESTS
// =====================================================================
RunTest("HardwareProfiler parses nvidia-smi and ranks stronger GPU higher with tie-breaker", () =>
{
    var parsed = HardwareProfiler.ParseNvidiaSmiOutput("NVIDIA GeForce RTX 5060 Ti, 16311, 13250, 12\nNVIDIA GeForce RTX 3060, 12288, 10000, 0");
    Assert(parsed is not null, "Should parse");
    AssertEqual("NVIDIA GeForce RTX 5060 Ti", parsed!.Name, "Pick largest VRAM");
    Assert(parsed.TotalGb > 15.8 && parsed.TotalGb < 16.1, "VRAM ~15.9 GB");

    var hwA = new HardwareProfile("NVIDIA GeForce RTX 5060 Ti", 16, 13, 0, true, 32, 20, 16, ["qwen3.5:9b"]);
    var hwB = new HardwareProfile("NVIDIA GeForce RTX 3060", 12, 10, 0, true, 16, 10, 8, ["qwen3.5:9b"]);
    var hwCpu = new HardwareProfile("CPU Only", 0, 0, 0, false, 16, 10, 8, []);

    int scoreA = HardwareProfiler.CalculatePowerScore(hwA, true, true, "Auto", 0);
    int scoreB = HardwareProfiler.CalculatePowerScore(hwB, true, true, "Auto", 0);
    int scoreCpu = HardwareProfiler.CalculatePowerScore(hwCpu, true, false, "Auto", 0);
    int scoreWorkerOnly = HardwareProfiler.CalculatePowerScore(hwA, true, true, "WorkerOnly", 0);
    int scorePrefer = HardwareProfiler.CalculatePowerScore(hwB, true, true, "PreferPrimary", 100);

    Assert(scoreA > scoreB && scoreB > scoreCpu, $"Expected A ({scoreA}) > B ({scoreB}) > CPU ({scoreCpu})");
    AssertEqual(-1, scoreWorkerOnly, "WorkerOnly returns -1");
    Assert(scorePrefer > scoreA, "PreferPrimary + bonus beats default A");

    var node1 = new SwarmNodeInfo("aaa", "N1", "127.0.0.1", 1, SwarmRole.Worker, 0, 1000, 1000, "Auto", true, true, false, 0, 0, hwA, "", DateTimeOffset.UtcNow);
    var node2 = node1 with { NodeId = "bbb", NodeName = "N2" };
    Assert(HardwareProfiler.CompareLeaderPriority(node1, node2) < 0, "Tie-breaker prefers smaller NodeId");
});

RunTest("SwarmCrypto signs/verifies HMAC, blocks replay/tamper, and encrypts pairing payload", () =>
{
    var key = SwarmCrypto.GenerateClusterKey();
    var body = Encoding.UTF8.GetBytes("{\"hello\":\"thai-สวัสดี\"}");
    var now = DateTimeOffset.UtcNow;
    var ts = now.ToUnixTimeSeconds();

    var sig = SwarmCrypto.SignRequest(key, "POST", "/swarm/heartbeat", ts, body);
    Assert(SwarmCrypto.VerifyRequest(key, "POST", "/swarm/heartbeat", ts.ToString(), sig, body, now), "Valid HMAC");
    Assert(!SwarmCrypto.VerifyRequest(key, "POST", "/swarm/heartbeat", ts.ToString(), sig, Encoding.UTF8.GetBytes("tampered"), now), "Tampered body rejected");
    Assert(!SwarmCrypto.VerifyRequest(key, "POST", "/swarm/heartbeat", ts.ToString(), sig, body, now.AddSeconds(120)), "Expired timestamp rejected");
    Assert(!SwarmCrypto.VerifyRequest("wrong-key", "POST", "/swarm/heartbeat", ts.ToString(), sig, body, now), "Wrong key rejected");

    var blob = SwarmCrypto.EncryptPairingPayload("482910", body);
    var decrypted = SwarmCrypto.DecryptPairingPayload("482910", blob);
    AssertEqual(Encoding.UTF8.GetString(body), Encoding.UTF8.GetString(decrypted), "Pairing round-trip");

    bool threw = false;
    try { SwarmCrypto.DecryptPairingPayload("000000", blob); }
    catch (CryptographicException) { threw = true; }
    Assert(threw, "Wrong pairing code must throw CryptographicException");
});

RunTest("SwarmPairingManager enforces 6-digit proof, 5-attempt lockout, single-use, and TTL", () =>
{
    WithTempDir(dir =>
    {
        var envPath = Path.Combine(dir, ".env");
        File.WriteAllText(envPath, "BOT_NAME=นาโอะ\n", Encoding.UTF8);
        var mgr = new SwarmPairingManager();
        var t0 = DateTimeOffset.UtcNow;
        var session = mgr.StartSession(["127.0.0.1:18765"], TimeSpan.FromMinutes(5), t0);
        Assert(session.Code.Length == 6 && session.Code.All(char.IsDigit), "6-digit code");

        // 4 wrong attempts keep session alive
        for (int i = 0; i < 4; i++)
        {
            var bad = new AuthenticatedPairingRequest("client1", "PC2", 18765, SwarmPairingManager.ComputeCodeProof("999999" == session.Code ? "888888" : "999999", "client1"));
            var badResp = mgr.HandlePairRequest(bad, "k", envPath, "127.0.0.1:18765", "p1", "PC1", null, t0);
            Assert(!badResp.Ok, "Wrong code rejected");
        }
        Assert(mgr.IsPairingActive(t0), "Still active after 4 failures");

        // 5th wrong attempt locks out
        var bad5 = new AuthenticatedPairingRequest("client1", "PC2", 18765, SwarmPairingManager.ComputeCodeProof("999999" == session.Code ? "888888" : "999999", "client1"));
        Assert(!mgr.HandlePairRequest(bad5, "k", envPath, "127.0.0.1:18765", "p1", "PC1", null, t0).Ok, "5th wrong rejected");
        Assert(!mgr.IsPairingActive(t0), "Locked out after 5 failures");

        // New session -> valid single-use
        var s2 = mgr.StartSession(["127.0.0.1:18765"], TimeSpan.FromMinutes(5), t0);
        var good = new AuthenticatedPairingRequest("client2", "PC2", 18765, SwarmPairingManager.ComputeCodeProof(s2.Code, "client2"));
        var okResp = mgr.HandlePairRequest(good, "cluster-key-1", envPath, "127.0.0.1:18765", "p1", "PC1", null, t0);
        Assert(okResp.Ok, "Valid code accepted");
        Assert(!mgr.IsPairingActive(t0), "Single-use consumed");
        Assert(!mgr.HandlePairRequest(good, "cluster-key-1", envPath, "127.0.0.1:18765", "p1", "PC1", null, t0).Ok, "Second use rejected");

        // TTL expiry
        mgr.StartSession(["127.0.0.1:18765"], TimeSpan.FromSeconds(30), t0);
        Assert(!mgr.IsPairingActive(t0.AddSeconds(31)), "Expired after TTL");
    });
});

await RunTestAsync("SwarmStateSync builds manifest ZIP, applies cleanly, removes stale WAL, blocks Zip Slip", async () =>
{
    await WithTempDirAsync(async root =>
    {
        var srcDir = Path.Combine(root, "src");
        var dstDir = Path.Combine(root, "dst");
        Directory.CreateDirectory(Path.Combine(srcDir, "data", "voices"));
        Directory.CreateDirectory(Path.Combine(srcDir, "config"));
        Directory.CreateDirectory(Path.Combine(dstDir, "data"));

        File.WriteAllText(Path.Combine(srcDir, "data", "naobot.db"), "sqlite-content-v1");
        File.WriteAllText(Path.Combine(srcDir, "config", "persona.md"), "บุคลิกนาโอะ");
        File.WriteAllText(Path.Combine(srcDir, "data", "voices", "nao.txt"), "เสียงไทย");

        // Stale WAL sidecars on destination should be removed on DB replace
        File.WriteAllText(Path.Combine(dstDir, "data", "naobot.db-wal"), "stale-wal");
        File.WriteAllText(Path.Combine(dstDir, "data", "naobot.db-shm"), "stale-shm");

        var bundle = await SwarmStateSync.BuildBundleAsync(srcDir);
        AssertEqual(3, bundle.FileCount, "3 files bundled");

        var version = await SwarmStateSync.ApplySyncBundleAsync(dstDir, bundle.ZipBytes);
        AssertEqual(bundle.StateVersion, version, "StateVersion matches");
        AssertEqual("บุคลิกนาโอะ", File.ReadAllText(Path.Combine(dstDir, "config", "persona.md")), "persona synced");
        Assert(!File.Exists(Path.Combine(dstDir, "data", "naobot.db-wal")), "stale WAL deleted");
        Assert(!File.Exists(Path.Combine(dstDir, "data", "naobot.db-shm")), "stale SHM deleted");

        // Verify Zip Slip rejection
        using var ms = new MemoryStream();
        using (var arch = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            var e = arch.CreateEntry("manifest.json");
            await using (var s = e.Open()) await s.WriteAsync(Encoding.UTF8.GetBytes("""{"StateVersion":"x","CreatedAtUtc":"2026-01-01T00:00:00Z","Files":[]}"""));
            var bad = arch.CreateEntry("../evil.txt");
            await using (var s = bad.Open()) await s.WriteAsync(Encoding.UTF8.GetBytes("nope"));
        }
        bool blocked = false;
        try { await SwarmStateSync.ApplySyncBundleAsync(dstDir, ms.ToArray()); }
        catch (InvalidDataException) { blocked = true; }
        Assert(blocked, "Zip Slip must throw InvalidDataException");
    });
});

RunTest("SwarmComputeRouter selects optimal targets for memory, vision, chat overflow, and voice", () =>
{
    var hwA = new HardwareProfile("RTX 5060 Ti", 16, 12, 0, true, 32, 20, 16, ["m1", "vis"]);
    var hwTight = hwA with { GpuVramFreeGb = 1.5 };
    var hwB = new HardwareProfile("RTX 3060", 12, 9, 0, true, 16, 10, 8, ["m1", "vis"]);

    var local = new SwarmNodeInfo("A", "Primary", "127.0.0.1", 1001, SwarmRole.Primary, 1, 1400, 1400, "Auto", true, true, true, 0, 0, hwA, "", DateTimeOffset.UtcNow, IsLocal: true);
    var worker = new SwarmNodeInfo("B", "Worker", "127.0.0.1", 1002, SwarmRole.Worker, 1, 900, 900, "Auto", true, true, false, 0, 0, hwB, "", DateTimeOffset.UtcNow, IsLocal: false);

    // memory_extract & vision -> prefer idle Worker
    AssertEqual("B", SwarmComputeRouter.SelectOllamaTargets("memory_extract", "m1", local, 0, [worker], "http://local:11434")[0].NodeId, "memory_extract offloads to worker");
    AssertEqual("B", SwarmComputeRouter.SelectOllamaTargets("vision", "vis", local, 0, [worker], "http://local:11434")[0].NodeId, "vision offloads to worker");

    // chat -> idle local first; overflow to Worker when local busy
    AssertEqual("A", SwarmComputeRouter.SelectOllamaTargets("chat", "m1", local, 0, [worker], "http://local:11434")[0].NodeId, "chat prefers idle local");
    AssertEqual("B", SwarmComputeRouter.SelectOllamaTargets("chat", "m1", local, 1, [worker], "http://local:11434")[0].NodeId, "chat overflows to idle worker");

    // voice -> local when healthy + VRAM ok; offloads to worker when local offline or VRAM tight
    AssertEqual("A", SwarmComputeRouter.SelectVoiceTargets(local, 0, [worker], "http://local:8765")[0].NodeId, "voice local when healthy");
    AssertEqual("B", SwarmComputeRouter.SelectVoiceTargets(local with { VoiceOnline = false }, 0, [worker], "http://local:8765")[0].NodeId, "voice offloads when local offline");
    AssertEqual("B", SwarmComputeRouter.SelectVoiceTargets(local with { Hardware = hwTight }, 0, [worker], "http://local:8765")[0].NodeId, "voice offloads when VRAM < 2.5GB");
});

await RunTestAsync("SwarmComputeRouter remains functional after StopAsync and restart", async () =>
{
    await using var mockVoice = await StartMockServerAsync(app =>
    {
        app.MapPost("/stt", () => Results.Ok(new { text = "ok", language = "th", duration_sec = 0.5 }));
    });

    var router = new SwarmComputeRouter(
        localOllamaHost: "http://127.0.0.1:11434",
        localVoiceUrl: mockVoice.Url,
        clusterKeyProvider: () => "test-cluster-key",
        localNodeIdProvider: () => "local-node",
        localNodeProvider: () => null,
        peersProvider: () => []);

    using var client = new HttpClient();
    try
    {
        await router.StartAsync(0);
        var resp1 = await client.PostAsync($"http://127.0.0.1:{router.ActualPort}/voice/stt", new ByteArrayContent([1, 2, 3, 4]));
        AssertEqual(200, (int)resp1.StatusCode, "initial /voice/stt should return 200");

        await router.StopAsync();
        await router.StartAsync(0);
        var resp2 = await client.PostAsync($"http://127.0.0.1:{router.ActualPort}/voice/stt", new ByteArrayContent([1, 2, 3, 4]));
        AssertEqual(200, (int)resp2.StatusCode, "/voice/stt after StopAsync+StartAsync should return 200");
        var body2 = await resp2.Content.ReadAsStringAsync();
        Assert(body2.Contains("\"ok\""), $"expected mock body after StopAsync+StartAsync, got: {body2}");

        await router.DisposeAsync();
        await router.StartAsync(0);
        var resp3 = await client.PostAsync($"http://127.0.0.1:{router.ActualPort}/voice/stt", new ByteArrayContent([1, 2, 3, 4]));
        AssertEqual(200, (int)resp3.StatusCode, "/voice/stt after DisposeAsync+StartAsync should return 200");
    }
    finally
    {
        await router.DisposeAsync();
    }
});

// =====================================================================
// LIVE 2-NODE LOCAL SWARM INTEGRATION TEST
// =====================================================================
await RunTestAsync("Live 2-node Swarm: election, distributed routing, failover, graceful failback, sync, and pairing", async () =>
{
    await WithTempDirAsync(async root =>
    {
        var dirA = Path.Combine(root, "nodeA");
        var dirB = Path.Combine(root, "nodeB");
        Directory.CreateDirectory(Path.Combine(dirA, "data"));
        Directory.CreateDirectory(Path.Combine(dirA, "config"));
        Directory.CreateDirectory(Path.Combine(dirB, "data"));
        Directory.CreateDirectory(Path.Combine(dirB, "config"));
        File.WriteAllText(Path.Combine(dirA, ".env"), "BOT_NAME=นาโอะสวอร์ม\nOLLAMA_MODEL=qwen3.5:9b\n", Encoding.UTF8);
        File.WriteAllText(Path.Combine(dirA, "data", "naobot.db"), "db-from-A");
        File.WriteAllText(Path.Combine(dirA, "config", "persona.md"), "persona-v1");

        // Spin up mock Ollama A, Ollama B, Voice B
        int ollamaAHits = 0, ollamaBHits = 0, voiceBHits = 0;

        await using var mockOllamaA = await StartMockServerAsync(app =>
        {
            app.MapPost("/api/chat", async () => { Interlocked.Increment(ref ollamaAHits); return Results.Ok(new { servedBy = "NodeA-Ollama" }); });
        });
        await using var mockOllamaB = await StartMockServerAsync(app =>
        {
            app.MapPost("/api/chat", async () => { Interlocked.Increment(ref ollamaBHits); return Results.Ok(new { servedBy = "NodeB-Ollama" }); });
        });
        await using var mockVoiceB = await StartMockServerAsync(app =>
        {
            app.MapGet("/health", () => { Interlocked.Increment(ref voiceBHits); return Results.Ok(new { status = "ok", servedBy = "NodeB-Voice" }); });
        });

        var clusterKey = SwarmCrypto.GenerateClusterKey();
        var fastTimings = new SwarmTimings(
            HeartbeatInterval: TimeSpan.FromMilliseconds(350),
            ElectionInterval: TimeSpan.FromMilliseconds(300),
            FailoverTimeout: TimeSpan.FromMilliseconds(1800),
            StabilityDuration: TimeSpan.FromMilliseconds(900),
            HardwareProbeInterval: TimeSpan.FromSeconds(10));

        var hwA = new HardwareProfile("NVIDIA GeForce RTX 5060 Ti", 16, 13, 0, true, 32, 24, 16, ["qwen3.5:9b", "qwen2.5vl:3b"]);
        var hwB = new HardwareProfile("NVIDIA GeForce RTX 3060", 12, 10, 0, true, 16, 12, 8, ["qwen3.5:9b", "qwen2.5vl:3b"]);

        bool botARunning = false, botBRunning = false;
        int botAStarts = 0, botBStarts = 0;

        var envA = new EnvConfig(dirA, "นาโอะ", mockOllamaA.Url, "qwen3.5:9b", "http://127.0.0.1:1", "127.0.0.1", 1, false, 3000, "https://nao.nisapakul.com");
        var envB = new EnvConfig(dirB, "นาโอะ", mockOllamaB.Url, "qwen3.5:9b", mockVoiceB.Url, "127.0.0.1", mockVoiceB.Port, false, 3000, "https://nao.nisapakul.com");

        var settingsA = new SwarmSettings { Enabled = true, NodeId = "node-a-strong", NodeName = "PC-Strong", ClusterKey = clusterKey, ListenPort = 0, LocalRouterPort = 0, FailbackIdleSeconds = 0, SyncIntervalSeconds = 60 };
        var settingsB = new SwarmSettings { Enabled = true, NodeId = "node-b-worker", NodeName = "PC-Worker", ClusterKey = clusterKey, ListenPort = 0, LocalRouterPort = 0, FailbackIdleSeconds = 0, SyncIntervalSeconds = 60 };

        var logsA = new LogManager(Path.Combine(dirA, "logs"));
        var logsB = new LogManager(Path.Combine(dirB, "logs"));

        var coordA = new SwarmCoordinator(envA, settingsA, logsA,
            isOllamaOnline: () => true, isVoiceOnline: () => false, isBotRunning: () => botARunning,
            startBotCallback: () => { botARunning = true; Interlocked.Increment(ref botAStarts); return Task.CompletedTask; },
            stopBotCallback: () => { botARunning = false; return Task.CompletedTask; },
            getBotIdleCallback: () => Task.FromResult<BotIdleStatus?>(new BotIdleStatus(true, 0, 0, 10_000)),
            timings: fastTimings, bindLoopbackOnly: true, enableUdpDiscovery: false,
            hardwareProbeOverride: _ => Task.FromResult(hwA),
            listenPortOverride: 0, routerPortOverride: 0);

        var coordB = new SwarmCoordinator(envB, settingsB, logsB,
            isOllamaOnline: () => true, isVoiceOnline: () => true, isBotRunning: () => botBRunning,
            startBotCallback: () => { botBRunning = true; Interlocked.Increment(ref botBStarts); return Task.CompletedTask; },
            stopBotCallback: () => { botBRunning = false; return Task.CompletedTask; },
            getBotIdleCallback: () => Task.FromResult<BotIdleStatus?>(new BotIdleStatus(true, 0, 0, 10_000)),
            timings: fastTimings, bindLoopbackOnly: true, enableUdpDiscovery: false,
            hardwareProbeOverride: _ => Task.FromResult(hwB),
            listenPortOverride: 0, routerPortOverride: 0);

        await coordA.StartAsync();
        await coordB.StartAsync();
        coordA.AddManualPeer($"127.0.0.1:{coordB.ActualListenPort}");
        coordB.AddManualPeer($"127.0.0.1:{coordA.ActualListenPort}");

        // 1. Election: A becomes Primary, B becomes Worker
        Assert(await WaitUntilAsync(() =>
            coordA.GetSnapshot().LocalRole == SwarmRole.Primary
            && coordB.GetSnapshot().LocalRole == SwarmRole.Worker
            && coordA.GetSnapshot().Peers.Count == 1
            && coordB.GetSnapshot().Peers.Count == 1, 8000),
            $"Election failed: A={coordA.GetSnapshot().LocalRole}, B={coordB.GetSnapshot().LocalRole}");
        Assert(botARunning && !botBRunning, "Only Primary (Node A) must run Discord Bot");

        // 2. Distributed Compute Routing through Node A's Router
        using var client = new HttpClient();
        var routerA = $"http://127.0.0.1:{coordA.ActualRouterPort}";

        // memory_extract -> offloaded to Node B!
        using (var req = new HttpRequestMessage(HttpMethod.Post, $"{routerA}/ollama/api/chat")
               { Content = new StringContent("""{"model":"qwen3.5:9b"}""", Encoding.UTF8, "application/json") })
        {
            req.Headers.Add("x-nao-workload", "memory_extract");
            var res = await client.SendAsync(req);
            var text = await res.Content.ReadAsStringAsync();
            Assert(res.IsSuccessStatusCode && text.Contains("NodeB-Ollama"), $"memory_extract should route to Node B, got: {text}");
        }

        // vision -> offloaded to Node B!
        using (var req = new HttpRequestMessage(HttpMethod.Post, $"{routerA}/ollama/api/chat")
               { Content = new StringContent("""{"model":"qwen2.5vl:3b"}""", Encoding.UTF8, "application/json") })
        {
            req.Headers.Add("x-nao-workload", "vision");
            var res = await client.SendAsync(req);
            var text = await res.Content.ReadAsStringAsync();
            Assert(res.IsSuccessStatusCode && text.Contains("NodeB-Ollama"), $"vision should route to Node B, got: {text}");
        }

        // voice -> Node A has voice offline, so offloaded to Node B!
        {
            var res = await client.GetAsync($"{routerA}/voice/health");
            var text = await res.Content.ReadAsStringAsync();
            Assert(res.IsSuccessStatusCode && text.Contains("NodeB-Voice"), $"voice should route to Node B, got: {text}");
        }

        // main chat while idle -> Node A (local)!
        using (var req = new HttpRequestMessage(HttpMethod.Post, $"{routerA}/ollama/api/chat")
               { Content = new StringContent("""{"model":"qwen3.5:9b"}""", Encoding.UTF8, "application/json") })
        {
            req.Headers.Add("x-nao-workload", "chat");
            var res = await client.SendAsync(req);
            var text = await res.Content.ReadAsStringAsync();
            Assert(res.IsSuccessStatusCode && text.Contains("NodeA-Ollama"), $"chat should route locally to Node A, got: {text}");
        }

        Assert(ollamaAHits >= 1 && ollamaBHits >= 2 && voiceBHits >= 1, "Compute routing hit counters mismatch");

        // 3. Encrypted Pairing Flow from Node A
        var pairSession = coordA.StartPairingCode();
        var paired = await SwarmPairingManager.JoinClusterWithCodeAsync(
            $"127.0.0.1:{coordA.ActualListenPort}", pairSession.Code, "node-c-new", "PC-New", 18765);
        AssertEqual(clusterKey, paired.ClusterKey, "Paired cluster key matches");
        Assert(paired.EnvContent.Contains("นาโอะสวอร์ม"), "Paired .env content matches UTF-8 Thai");
        Assert(!string.IsNullOrEmpty(paired.InitialSyncZipBase64), "Initial DB sync included in pairing");

        // 4. Failover: Stop Node A -> Node B becomes Primary
        await coordA.StopAsync();
        botARunning = false;
        Assert(await WaitUntilAsync(() => coordB.GetSnapshot().LocalRole == SwarmRole.Primary && botBRunning, 8000),
            $"Failover failed: B role={coordB.GetSnapshot().LocalRole}, botB={botBRunning}");

        // Update DB on Node B while it's acting Primary
        File.WriteAllText(Path.Combine(dirB, "data", "naobot.db"), "db-updated-on-B");
        File.WriteAllText(Path.Combine(dirB, "config", "persona.md"), "persona-v2-from-B");

        // 5. Graceful Failback + Sync: Restart Node A -> B pushes DB to A and hands back leadership!
        var coordA2 = new SwarmCoordinator(envA, settingsA, logsA,
            isOllamaOnline: () => true, isVoiceOnline: () => false, isBotRunning: () => botARunning,
            startBotCallback: () => { botARunning = true; Interlocked.Increment(ref botAStarts); return Task.CompletedTask; },
            stopBotCallback: () => { botARunning = false; return Task.CompletedTask; },
            getBotIdleCallback: () => Task.FromResult<BotIdleStatus?>(new BotIdleStatus(true, 0, 0, 10_000)),
            timings: fastTimings, bindLoopbackOnly: true, enableUdpDiscovery: false,
            hardwareProbeOverride: _ => Task.FromResult(hwA),
            listenPortOverride: 0, routerPortOverride: 0);
        await coordA2.StartAsync();
        coordA2.AddManualPeer($"127.0.0.1:{coordB.ActualListenPort}");
        coordB.RemoveManualPeer($"127.0.0.1:{coordA.ActualListenPort}");
        coordB.AddManualPeer($"127.0.0.1:{coordA2.ActualListenPort}");

        Assert(await WaitUntilAsync(() =>
            coordA2.GetSnapshot().LocalRole == SwarmRole.Primary
            && coordB.GetSnapshot().LocalRole == SwarmRole.Worker
            && botARunning && !botBRunning, 10000),
            $"Failback failed: A2={coordA2.GetSnapshot().LocalRole}, B={coordB.GetSnapshot().LocalRole}, botA={botARunning}, botB={botBRunning}");

        AssertEqual("db-updated-on-B", File.ReadAllText(Path.Combine(dirA, "data", "naobot.db")), "DB synced back to A on failback");
        AssertEqual("persona-v2-from-B", File.ReadAllText(Path.Combine(dirA, "config", "persona.md")), "persona synced back to A on failback");

        await coordA2.DisposeAsync();
        await coordB.DisposeAsync();
        await coordA.DisposeAsync();
    });
});

// =====================================================================
// INSTALLER CORE TESTS
// =====================================================================
await RunTestAsync("PayloadExtractor preserves existing .env/data/config on upgrade and blocks Zip Slip", async () =>
{
    await WithTempDirAsync(async dir =>
    {
        File.WriteAllText(Path.Combine(dir, ".env"), "KEEP_ME=1");
        Directory.CreateDirectory(Path.Combine(dir, "data"));
        File.WriteAllText(Path.Combine(dir, "data", "naobot.db"), "OLD_DB");
        Directory.CreateDirectory(Path.Combine(dir, "config"));
        File.WriteAllText(Path.Combine(dir, "config", "persona.md"), "OLD_PERSONA");

        using var ms = new MemoryStream();
        using (var arch = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            foreach (var (name, content) in new[]
            {
                (".env", "OVERWRITE=bad"),
                ("data/naobot.db", "OVERWRITE_DB"),
                ("config/persona.md", "OVERWRITE_PERSONA"),
                ("bot/dist/index.js", "console.log('new');")
            })
            {
                var entry = arch.CreateEntry(name);
                await using var s = entry.Open();
                await s.WriteAsync(Encoding.UTF8.GetBytes(content));
            }
        }
        ms.Position = 0;

        int extracted = await PayloadExtractor.ExtractZipToDirectoryAsync(ms, dir, preserveExistingUserData: true);
        AssertEqual(1, extracted, "Only non-user file should be overwritten");
        AssertEqual("KEEP_ME=1", File.ReadAllText(Path.Combine(dir, ".env")), ".env preserved");
        AssertEqual("OLD_DB", File.ReadAllText(Path.Combine(dir, "data", "naobot.db")), "db preserved");
        AssertEqual("OLD_PERSONA", File.ReadAllText(Path.Combine(dir, "config", "persona.md")), "persona preserved");
        Assert(File.Exists(Path.Combine(dir, "bot", "dist", "index.js")), "app file extracted");

        // Zip Slip check
        using var badMs = new MemoryStream();
        using (var arch = new ZipArchive(badMs, ZipArchiveMode.Create, leaveOpen: true))
        {
            var entry = arch.CreateEntry("../../escape.txt");
            await using var s = entry.Open();
            await s.WriteAsync(Encoding.UTF8.GetBytes("bad"));
        }
        badMs.Position = 0;
        bool blocked = false;
        try { await PayloadExtractor.ExtractZipToDirectoryAsync(badMs, dir, true); }
        catch (InvalidDataException) { blocked = true; }
        Assert(blocked, "Zip Slip blocked");
    });
});

RunTest("EnvAndConfigWriter writes UTF-8 .env, respects keepExisting, and writes Swarm settings", () =>
{
    WithTempDir(dir =>
    {
        File.WriteAllText(Path.Combine(dir, ".env.example"), "DISCORD_TOKEN=placeholder\nDISCORD_CLIENT_ID=id\nBOT_NAME=old\nOLLAMA_MODEL=old\n", Encoding.UTF8);
        EnvAndConfigWriter.WriteOrUpdateEnv(dir, "tok123", "cid456", "นาโอะ", "qwen3.5:9b", keepExistingIfPresent: false);
        var envText = File.ReadAllText(Path.Combine(dir, ".env"), Encoding.UTF8);
        Assert(envText.Contains("DISCORD_TOKEN=tok123") && envText.Contains("BOT_NAME=นาโอะ"), ".env written");

        EnvAndConfigWriter.WriteOrUpdateEnv(dir, "overwrite", "overwrite", "x", "x", keepExistingIfPresent: true);
        Assert(File.ReadAllText(Path.Combine(dir, ".env"), Encoding.UTF8).Contains("DISCORD_TOKEN=tok123"), "keepExisting respected");

        EnvAndConfigWriter.WriteLauncherSettings(dir, swarmEnabled: true, manualPeer: "192.168.1.5:18765");
        var loaded = LauncherSettings.Load(Path.Combine(dir, "data", "runtime", "launcher-settings.json"));
        Assert(loaded.Swarm.Enabled, "Swarm enabled saved");
        Assert(!string.IsNullOrEmpty(loaded.Swarm.ClusterKey), "ClusterKey generated");
        Assert(loaded.Swarm.ManualPeers.Contains("192.168.1.5:18765"), "ManualPeer saved");
    });
});

RunTest("PrerequisiteDetector parses Node major version strings", () =>
{
    AssertEqual(25, PrerequisiteDetector.ParseMajorVersion("v25.9.0"), "v25.9.0");
    AssertEqual(20, PrerequisiteDetector.ParseMajorVersion("20.11.1"), "20.11.1");
    AssertEqual(0, PrerequisiteDetector.ParseMajorVersion("not found"), "invalid");
});

// =====================================================================
// AUTO-UPDATE, DPAPI, GITHUB CLIENT, UPDATER & ROLLBACK TESTS
// =====================================================================
RunTest("SemVerComparer handles core, v-prefix, and prerelease ordering", () =>
{
    Assert(SemVerComparer.Compare("2.1.0", "2.0.0") > 0, "2.1.0 > 2.0.0");
    Assert(SemVerComparer.Compare("v2.0.1", "2.0.0") > 0, "v2.0.1 > 2.0.0");
    Assert(SemVerComparer.Compare("2.1.0-beta.1", "2.1.0") < 0, "beta < release");
    Assert(SemVerComparer.Compare("2.1.0-beta.2", "2.1.0-beta.1") > 0, "beta.2 > beta.1");
    AssertEqual(0, SemVerComparer.Compare("v2.0.0", "2.0.0"), "equal");
    Assert(SemVerComparer.Compare("1.9.9", "2.0.0") < 0, "1.9.9 < 2.0.0");
});

RunTest("DpapiSecretStore round-trips GitHub token using Windows DPAPI", () =>
{
    const string token = "github_pat_test_secret_123456";
    var cipher = DpapiSecretStore.ProtectToBase64(token);
    Assert(!string.IsNullOrWhiteSpace(cipher) && !cipher.Contains("github_pat"), "Cipher must not expose plaintext");
    var plain = DpapiSecretStore.UnprotectFromBase64(cipher);
    AssertEqual(token, plain, "DPAPI round-trip");
    AssertEqual("", DpapiSecretStore.ProtectToBase64(""), "Empty plaintext");
    AssertEqual("", DpapiSecretStore.UnprotectFromBase64("not-valid-dpapi"), "Corrupt input returns empty");
});

await RunTestAsync("GitHubReleaseClient handles Bearer auth, redirect download, and SHA-256 verification", async () =>
{
    await WithTempDirAsync(async dir =>
    {
        var pkgBytes = Encoding.UTF8.GetBytes("FAKE-UPDATE-ZIP-CONTENT-123456");
        var pkgSha = Convert.ToHexString(SHA256.HashData(pkgBytes)).ToLowerInvariant();
        bool apiSawBearer = false;
        string? cdnAuthHeader = null;

        await using var cdnMock = await StartMockServerAsync(app =>
        {
            app.MapGet("/asset.zip", (HttpContext ctx) =>
            {
                cdnAuthHeader = ctx.Request.Headers.Authorization.FirstOrDefault();
                return Results.Bytes(pkgBytes, "application/octet-stream");
            });
        });

        MockServer? apiRef = null;
        await using var apiMock = await StartMockServerAsync(app =>
        {
            app.MapGet("/repos/acme/naobot/releases/latest", (HttpContext ctx) =>
            {
                if (ctx.Request.Headers.Authorization.FirstOrDefault() == "Bearer ghp_secret") apiSawBearer = true;
                return Results.Ok(new
                {
                    tag_name = "v2.1.0",
                    assets = new[]
                    {
                        new { name = "manifest.json", url = $"{apiRef!.Url}/assets/1" },
                        new { name = "naobot-update-v2.1.0.zip", url = $"{apiRef!.Url}/assets/2" }
                    }
                });
            });
            app.MapGet("/assets/1", () => Results.Ok(new
            {
                version = "2.1.0",
                tag = "v2.1.0",
                publishedAt = "2026-12-22T00:00:00Z",
                notes = "เพิ่มคำสั่งใหม่ /test",
                packageFile = "naobot-update-v2.1.0.zip",
                packageSha256 = pkgSha,
                packageSizeBytes = pkgBytes.Length,
                botLockSha256 = "",
                voiceDepsSha256 = ""
            }));
            app.MapGet("/assets/2", () => Results.Redirect($"{cdnMock.Url}/asset.zip", permanent: false));
        });
        apiRef = apiMock;

        using var client = new GitHubReleaseClient(apiMock.Url);
        var check = await client.CheckForUpdateAsync("acme/naobot", "2.0.0", "ghp_secret", includePrereleases: false);
        Assert(check.UpdateAvailable && check.Manifest?.Version == "2.1.0", $"Expected update available, error={check.Error}");
        Assert(apiSawBearer, "API call must send Bearer token");

        var destOk = Path.Combine(dir, "ok.zip");
        await client.DownloadAndVerifyPackageAsync(check.PackageDownloadUrl!, "ghp_secret", pkgSha, destOk);
        Assert(File.Exists(destOk), "Verified package saved");
        Assert(cdnAuthHeader is null, "Bearer token MUST be stripped on cross-host redirect");

        var destBad = Path.Combine(dir, "bad.zip");
        bool mismatchThrew = false;
        try { await client.DownloadAndVerifyPackageAsync(check.PackageDownloadUrl!, "ghp_secret", new string('0', 64), destBad); }
        catch (InvalidDataException) { mismatchThrew = true; }
        Assert(mismatchThrew && !File.Exists(destBad), "Bad SHA-256 must throw and delete partial file");
    });
});

await RunTestAsync("UpdaterEngine happy path preserves .env/data/config, appends new env keys, adds new config, and verifies update-ok.json", async () =>
{
    await WithTempDirAsync(async dir =>
    {
        // Setup existing v2.0.0 install
        Directory.CreateDirectory(Path.Combine(dir, "launcher", "dist"));
        Directory.CreateDirectory(Path.Combine(dir, "bot", "dist"));
        Directory.CreateDirectory(Path.Combine(dir, "config"));
        Directory.CreateDirectory(Path.Combine(dir, "data"));
        File.WriteAllText(Path.Combine(dir, "version.json"), """{"version":"2.0.0"}""");
        File.WriteAllText(Path.Combine(dir, "bot", "dist", "index.js"), "old-bot");
        File.WriteAllText(Path.Combine(dir, "bot", "dist", "removed-cmd.js"), "old-cmd");
        File.WriteAllText(Path.Combine(dir, ".env"), "BOT_NAME=นาโอะเดิม\nCUSTOM_KEY=keep\n", Encoding.UTF8);
        File.WriteAllText(Path.Combine(dir, "config", "persona.md"), "CUSTOM-USER-PERSONA");
        File.WriteAllText(Path.Combine(dir, "data", "naobot.db"), "USER-MEMORY-DB");

        // Build v2.1.0 patch zip
        var zipPath = Path.Combine(dir, "patch-v2.1.0.zip");
        using (var arch = ZipFile.Open(zipPath, ZipArchiveMode.Create))
        {
            await WriteZipTextAsync(arch, "version.json", """{"version":"2.1.0"}""");
            await WriteZipTextAsync(arch, "bot/dist/index.js", "new-bot-v2.1.0");
            await WriteZipTextAsync(arch, "bot/dist/new-cmd.js", "new-slash-cmd");
            await WriteZipTextAsync(arch, ".env", "SHOULD_NEVER_OVERWRITE=bad\n");
            await WriteZipTextAsync(arch, ".env.example", "BOT_NAME=default\nNEW_FEATURE_FLAG=true\n");
            await WriteZipTextAsync(arch, "config/persona.md", "DEFAULT-PERSONA");
            await WriteZipTextAsync(arch, "config/extra.json", """{"enabled":true}""");
            await WriteZipTextAsync(arch, "data/naobot.db", "OVERWRITE-BAD");
        }

        var manifestPath = Path.Combine(dir, "manifest.json");
        var zipSha = UpdaterEngine.ComputeFileSha256(zipPath);
        File.WriteAllText(manifestPath, System.Text.Json.JsonSerializer.Serialize(new UpdateManifestData(
            "2.1.0", "v2.1.0", "2026-12-22T00:00:00Z", "notes", "patch-v2.1.0.zip", zipSha, new FileInfo(zipPath).Length, "", "")));

        var opts = new UpdaterOptions(
            InstallDir: dir,
            ZipPath: zipPath,
            ManifestPath: manifestPath,
            HealthTimeoutSeconds: 5,
            SkipDependencyInstall: true,
            CustomLaunchCommand: (inst, args, ct) =>
            {
                var rt = Path.Combine(inst, "data", "runtime");
                Directory.CreateDirectory(rt);
                File.WriteAllText(Path.Combine(rt, "update-ok.json"), """{"version":"2.1.0"}""");
                return Task.FromResult<System.Diagnostics.Process?>(null);
            });

        bool ok = await UpdaterEngine.ApplyUpdateAsync(opts, _ => { });
        Assert(ok, "UpdaterEngine happy path must return true");
        AssertEqual("2.1.0", UpdaterEngine.ReadInstalledVersion(dir), "version updated");
        AssertEqual("new-bot-v2.1.0", File.ReadAllText(Path.Combine(dir, "bot", "dist", "index.js")), "bot updated");
        Assert(!File.Exists(Path.Combine(dir, "bot", "dist", "removed-cmd.js")), "stale removed-cmd.js cleaned");
        Assert(File.Exists(Path.Combine(dir, "bot", "dist", "new-cmd.js")), "new slash command added");
        var envAfter = File.ReadAllText(Path.Combine(dir, ".env"), Encoding.UTF8);
        Assert(envAfter.Contains("BOT_NAME=นาโอะเดิม") && envAfter.Contains("CUSTOM_KEY=keep") && envAfter.Contains("NEW_FEATURE_FLAG=true"), $".env preserved + appended: {envAfter}");
        AssertEqual("CUSTOM-USER-PERSONA", File.ReadAllText(Path.Combine(dir, "config", "persona.md")), "existing persona preserved");
        Assert(File.Exists(Path.Combine(dir, "config", "extra.json")), "new config file added");
        AssertEqual("USER-MEMORY-DB", File.ReadAllText(Path.Combine(dir, "data", "naobot.db")), "data/naobot.db untouched");
    });
});

await RunTestAsync("UpdaterEngine auto-rolls back and writes update-rollback.json when new version fails health check", async () =>
{
    await WithTempDirAsync(async dir =>
    {
        Directory.CreateDirectory(Path.Combine(dir, "bot", "dist"));
        Directory.CreateDirectory(Path.Combine(dir, "data"));
        File.WriteAllText(Path.Combine(dir, "version.json"), """{"version":"2.0.0"}""");
        File.WriteAllText(Path.Combine(dir, "bot", "dist", "index.js"), "stable-v2.0.0");

        var zipPath = Path.Combine(dir, "broken-v2.2.0.zip");
        using (var arch = ZipFile.Open(zipPath, ZipArchiveMode.Create))
        {
            await WriteZipTextAsync(arch, "version.json", """{"version":"2.2.0"}""");
            await WriteZipTextAsync(arch, "bot/dist/index.js", "broken-v2.2.0");
            await WriteZipTextAsync(arch, "bot/dist/bad-extra.js", "should-be-removed-on-rollback");
        }

        var manifestPath = Path.Combine(dir, "manifest.json");
        var zipSha = UpdaterEngine.ComputeFileSha256(zipPath);
        File.WriteAllText(manifestPath, System.Text.Json.JsonSerializer.Serialize(new UpdateManifestData(
            "2.2.0", "v2.2.0", "2026-12-22T00:00:00Z", "broken", "broken-v2.2.0.zip", zipSha, new FileInfo(zipPath).Length, "", "")));

        var opts = new UpdaterOptions(
            InstallDir: dir,
            ZipPath: zipPath,
            ManifestPath: manifestPath,
            HealthTimeoutSeconds: 1,
            SkipDependencyInstall: true,
            CustomLaunchCommand: (_, _, _) => Task.FromResult<System.Diagnostics.Process?>(null));

        bool ok = await UpdaterEngine.ApplyUpdateAsync(opts, _ => { });
        Assert(!ok, "Broken update must return false");
        AssertEqual("2.0.0", UpdaterEngine.ReadInstalledVersion(dir), "version rolled back to 2.0.0");
        AssertEqual("stable-v2.0.0", File.ReadAllText(Path.Combine(dir, "bot", "dist", "index.js")), "bot rolled back");
        Assert(!File.Exists(Path.Combine(dir, "bot", "dist", "bad-extra.js")), "bad extra file removed on rollback");
        var rollbackFile = Path.Combine(dir, "data", "runtime", "update-rollback.json");
        Assert(File.Exists(rollbackFile), "update-rollback.json created");
        Assert(File.ReadAllText(rollbackFile).Contains("2.2.0"), "rollback notice mentions failed version");
    });
});

await RunTestAsync("Live 2-node Swarm streams staged update package via HMAC-signed endpoints", async () =>
{
    await WithTempDirAsync(async root =>
    {
        var dirA = Path.Combine(root, "p");
        var dirB = Path.Combine(root, "w");
        Directory.CreateDirectory(dirA);
        Directory.CreateDirectory(dirB);
        var pkgPath = Path.Combine(dirA, "upd.zip");
        var pkgBytes = Encoding.UTF8.GetBytes("SWARM-STREAMED-UPDATE-ZIP-PAYLOAD");
        File.WriteAllBytes(pkgPath, pkgBytes);
        var pkgSha = Convert.ToHexString(SHA256.HashData(pkgBytes)).ToLowerInvariant();
        var manifest = new ReleaseManifest("2.1.0", "v2.1.0", "2026-12-22T00:00:00Z", "swarm", "upd.zip", pkgSha, pkgBytes.Length, "", "");

        var key = SwarmCrypto.GenerateClusterKey();
        var timings = new SwarmTimings(TimeSpan.FromMilliseconds(300), TimeSpan.FromMilliseconds(300), TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(10));
        var hw = new HardwareProfile("RTX 4070", 12, 10, 0, true, 16, 10, 8, []);
        var envA = new EnvConfig(dirA, "นาโอะ", "http://127.0.0.1:1", "m", "http://127.0.0.1:1", "127.0.0.1", 1, false, 3000, "https://nao.nisapakul.com");
        var envB = new EnvConfig(dirB, "นาโอะ", "http://127.0.0.1:1", "m", "http://127.0.0.1:1", "127.0.0.1", 1, false, 3000, "https://nao.nisapakul.com");
        var logsA = new LogManager(Path.Combine(dirA, "logs"));
        var logsB = new LogManager(Path.Combine(dirB, "logs"));

        await using var nodeA = new SwarmCoordinator(envA, new SwarmSettings { Enabled = true, NodeId = "a", NodeName = "A", ClusterKey = key }, logsA,
            () => true, () => false, () => false, () => Task.CompletedTask, () => Task.CompletedTask,
            timings: timings, bindLoopbackOnly: true, enableUdpDiscovery: false, hardwareProbeOverride: _ => Task.FromResult(hw),
            listenPortOverride: 0, routerPortOverride: 0, appVersionProvider: () => "2.0.0");
        await using var nodeB = new SwarmCoordinator(envB, new SwarmSettings { Enabled = true, NodeId = "b", NodeName = "B", ClusterKey = key }, logsB,
            () => true, () => false, () => false, () => Task.CompletedTask, () => Task.CompletedTask,
            timings: timings, bindLoopbackOnly: true, enableUdpDiscovery: false, hardwareProbeOverride: _ => Task.FromResult(hw),
            listenPortOverride: 0, routerPortOverride: 0, appVersionProvider: () => "2.0.0");

        byte[]? workerReceived = null;
        nodeB.OnUpdateTriggerReceived = async (req, primary) =>
        {
            var dest = Path.Combine(dirB, req.Manifest.PackageFile);
            await nodeB.DownloadPackageFromPeerAsync(primary, dest);
            workerReceived = File.ReadAllBytes(dest);
            return new SwarmUpdateTriggerResponse(true, "downloaded");
        };

        await nodeA.StartAsync();
        await nodeB.StartAsync();
        nodeA.SetStagedUpdatePackage(manifest, pkgPath);
        nodeA.AddManualPeer($"127.0.0.1:{nodeB.ActualListenPort}");
        nodeB.AddManualPeer($"127.0.0.1:{nodeA.ActualListenPort}");

        Assert(await WaitUntilAsync(() => nodeA.GetSnapshot().Peers.Count == 1 && nodeB.GetSnapshot().Peers.Count == 1, 5000), "Peers connected");
        var workerPeer = nodeA.GetSnapshot().Peers[0];
        var trig = await nodeA.SendUpdateTriggerToPeerAsync(workerPeer, new SwarmUpdateTriggerRequest(manifest));
        Assert(trig?.Accepted == true, "Worker accepted update trigger");
        Assert(workerReceived is not null && Convert.ToHexString(SHA256.HashData(workerReceived)).ToLowerInvariant() == pkgSha, "Worker downloaded exact SHA-256 package");
    });
});

Console.WriteLine($"\nSummary: {passed} passed, {failed} failed.");
return failed == 0 ? 0 : 1;

static async Task WriteZipTextAsync(ZipArchive arch, string entryName, string content)
{
    var entry = arch.CreateEntry(entryName);
    await using var s = entry.Open();
    await s.WriteAsync(Encoding.UTF8.GetBytes(content));
}

static async Task<MockServer> StartMockServerAsync(Action<WebApplication> configure)
{
    var builder = WebApplication.CreateSlimBuilder();
    builder.Logging.ClearProviders();
    builder.WebHost.ConfigureKestrel(k => k.Listen(System.Net.IPAddress.Loopback, 0));
    var app = builder.Build();
    configure(app);
    await app.StartAsync();
    var uri = new Uri(app.Urls.First());
    return new MockServer(app, uri.Port);
}

sealed class MockServer(WebApplication app, int port) : IAsyncDisposable
{
    public int Port { get; } = port;
    public string Url => $"http://127.0.0.1:{Port}";
    public async ValueTask DisposeAsync()
    {
        try { await app.StopAsync(); } catch { }
        await app.DisposeAsync();
    }
}
