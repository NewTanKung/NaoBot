namespace NaoBotLauncher.Swarm;

public enum SwarmRole
{
    Standalone,
    Primary,
    Worker,
    Candidate,
    HandingOff
}

public sealed record HardwareProfile(
    string GpuName,
    double GpuVramTotalGb,
    double GpuVramFreeGb,
    int GpuUtilizationPct,
    bool HasNvidiaGpu,
    double SystemRamTotalGb,
    double SystemRamFreeGb,
    int CpuCores,
    List<string> InstalledOllamaModels);

public sealed record SwarmNodeInfo(
    string NodeId,
    string NodeName,
    string Address,
    int HttpPort,
    SwarmRole Role,
    long Term,
    int EffectiveScore,
    int RawHardwareScore,
    string RolePreference,
    bool OllamaOnline,
    bool VoiceOnline,
    bool BotRunning,
    int InFlightOllama,
    int InFlightVoice,
    HardwareProfile Hardware,
    string StateVersion,
    DateTimeOffset LastSeenUtc,
    bool IsLocal = false,
    string AppVersion = "2.0.0");

public sealed record HeartbeatPayload(
    SwarmNodeInfo Sender,
    string ClusterFingerprint,
    long SentAtUnixMs);

public sealed record HandoffRequest(
    string Action, // "RequestHandoff" | "GrantLeadership"
    string FromNodeId,
    string TargetNodeId,
    long NewTerm,
    string StateVersion);

public sealed record HandoffResponse(
    bool Accepted,
    string Message,
    long Term);

public sealed record ComputeRoutingStats(
    long LocalChatCount,
    long WorkerChatCount,
    long LocalMemoryCount,
    long WorkerMemoryCount,
    long LocalVisionCount,
    long WorkerVisionCount,
    long LocalVoiceCount,
    long WorkerVoiceCount,
    long FailoverCount);

public sealed record SwarmClusterSnapshot(
    bool Enabled,
    SwarmRole LocalRole,
    long Term,
    SwarmNodeInfo? LocalNode,
    IReadOnlyList<SwarmNodeInfo> Peers,
    ComputeRoutingStats RoutingStats,
    string StatusText,
    DateTimeOffset? LastSyncUtc,
    string StateVersion,
    PairingSessionInfo? ActivePairing,
    int LocalRouterPort);

public sealed record PairingSessionInfo(
    string Code,
    DateTimeOffset ExpiresAtUtc,
    int RemainingAttempts,
    IReadOnlyList<string> LocalEndpoints);

public sealed record PairingRequest(
    string ClientNodeId,
    string ClientNodeName,
    int ClientListenPort);

public sealed record PairingResponse(
    bool Ok,
    string? Error,
    string? SaltBase64,
    string? NonceBase64,
    string? CiphertextBase64,
    string? TagBase64,
    string? PrimaryNodeId,
    string? PrimaryNodeName);

public sealed record DecryptedPairingBundle(
    string ClusterKey,
    string EnvContent,
    string PrimaryAddress,
    string PrimaryNodeName,
    string? InitialSyncZipBase64);

public sealed record DiscoveredPairHost(
    string NodeId,
    string NodeName,
    string Host,
    int HttpPort)
{
    public string Endpoint => $"{Host}:{HttpPort}";
    public override string ToString() => $"{NodeName} ({Endpoint})";
}

public sealed record BeaconMessage(
    int V,
    string Fp,
    string NodeId,
    string NodeName,
    int HttpPort,
    int Score,
    string Role,
    long Term,
    bool PairingActive);

public sealed record BotIdleStatus(
    bool Ready,
    int ActiveTurns,
    int ActiveVoiceSessions,
    long IdleSinceMs);
