using System.IO;
using System.Text.Json;

namespace NaoBotLauncher.Services;

public sealed class SwarmSettings
{
    public bool Enabled { get; set; } = false;
    public string NodeId { get; set; } = string.Empty;
    public string NodeName { get; set; } = Environment.MachineName;
    public string ClusterKey { get; set; } = string.Empty;
    public int ListenPort { get; set; } = 18765;
    public int DiscoveryPort { get; set; } = 18764;
    public int LocalRouterPort { get; set; } = 18766;
    public string RolePreference { get; set; } = "Auto"; // Auto | PreferPrimary | WorkerOnly
    public int PriorityBonus { get; set; } = 0;
    public List<string> ManualPeers { get; set; } = [];
    public bool AutoFailback { get; set; } = true;
    public int FailbackIdleSeconds { get; set; } = 30;
    public int SyncIntervalSeconds { get; set; } = 60;

    public void EnsureDefaults()
    {
        if (string.IsNullOrWhiteSpace(NodeId))
        {
            NodeId = Guid.NewGuid().ToString("N");
        }
        if (string.IsNullOrWhiteSpace(NodeName))
        {
            NodeName = Environment.MachineName;
        }
        if (ListenPort is < 1024 or > 65535) ListenPort = 18765;
        if (DiscoveryPort is < 1024 or > 65535) DiscoveryPort = 18764;
        if (LocalRouterPort is < 1024 or > 65535) LocalRouterPort = 18766;
        if (RolePreference is not ("Auto" or "PreferPrimary" or "WorkerOnly")) RolePreference = "Auto";
        PriorityBonus = Math.Clamp(PriorityBonus, -500, 2000);
        if (FailbackIdleSeconds < 5) FailbackIdleSeconds = 5;
        if (SyncIntervalSeconds < 15) SyncIntervalSeconds = 15;
        ManualPeers ??= [];
    }
}

public sealed class UpdateSettings
{
    public string GitHubRepo { get; set; } = "NewTanKung/NaoBot";
    public string EncryptedGitHubToken { get; set; } = string.Empty;
    public bool AutoCheckEnabled { get; set; } = true;
    public int CheckIntervalHours { get; set; } = 6;
    public bool AutoUpdateWhenIdle { get; set; } = false;
    public bool IncludePrereleases { get; set; } = false;

    public void EnsureDefaults()
    {
        if (string.IsNullOrWhiteSpace(GitHubRepo)) GitHubRepo = "NewTanKung/NaoBot";
        EncryptedGitHubToken ??= string.Empty;
        CheckIntervalHours = Math.Clamp(CheckIntervalHours, 1, 168);
    }
}

public sealed class LauncherSettings
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = true
    };

    public bool AutoStartOnLaunch { get; set; } = true;
    public bool IncludeVoiceInStartAll { get; set; } = true;
    public string BotMode { get; set; } = "prod";
    public bool AutoBuildBeforeProd { get; set; } = true;
    public bool AutoRestartOnCrash { get; set; } = true;
    public bool MinimizeToTrayOnClose { get; set; } = true;
    public SwarmSettings Swarm { get; set; } = new();
    public UpdateSettings Update { get; set; } = new();

    public static string GetDefaultPath(string projectRoot) =>
        Path.Combine(projectRoot, "data", "runtime", "launcher-settings.json");

    public static LauncherSettings Load(string filePath)
    {
        try
        {
            if (!File.Exists(filePath))
            {
                var fresh = new LauncherSettings();
                fresh.Swarm.EnsureDefaults();
                fresh.Update.EnsureDefaults();
                return fresh;
            }

            var json = File.ReadAllText(filePath);
            var loaded = JsonSerializer.Deserialize<LauncherSettings>(json, JsonOptions);
            if (loaded is null)
            {
                var fallback = new LauncherSettings();
                fallback.Swarm.EnsureDefaults();
                fallback.Update.EnsureDefaults();
                return fallback;
            }

            if (loaded.BotMode != "prod" && loaded.BotMode != "dev")
            {
                loaded.BotMode = "prod";
            }
            loaded.Swarm ??= new SwarmSettings();
            loaded.Swarm.EnsureDefaults();
            loaded.Update ??= new UpdateSettings();
            loaded.Update.EnsureDefaults();
            return loaded;
        }
        catch
        {
            var fallback = new LauncherSettings();
            fallback.Swarm.EnsureDefaults();
            fallback.Update.EnsureDefaults();
            return fallback;
        }
    }

    public void Save(string filePath)
    {
        var dir = Path.GetDirectoryName(filePath);
        if (!string.IsNullOrEmpty(dir))
        {
            Directory.CreateDirectory(dir);
        }

        var json = JsonSerializer.Serialize(this, JsonOptions);
        var tempPath = filePath + ".tmp";
        File.WriteAllText(tempPath, json);
        File.Move(tempPath, filePath, overwrite: true);
    }
}
