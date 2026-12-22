using System.IO;
using System.Text;
using System.Text.Json;
using NaoBotLauncher.Swarm;

namespace NaoBotSetup.Core;

public static class EnvAndConfigWriter
{
    public static void WriteOrUpdateEnv(
        string installDir,
        string discordToken,
        string discordClientId,
        string botName,
        string ollamaModel,
        bool keepExistingIfPresent)
    {
        var envPath = Path.Combine(installDir, ".env");
        if (keepExistingIfPresent && File.Exists(envPath))
        {
            return;
        }

        var templatePath = Path.Combine(installDir, ".env.example");
        var lines = File.Exists(templatePath)
            ? File.ReadAllLines(templatePath, Encoding.UTF8).ToList()
            :
            [
                "DISCORD_TOKEN=",
                "DISCORD_CLIENT_ID=",
                "BOT_NAME=นาโอะ",
                "OLLAMA_HOST=http://127.0.0.1:11434",
                "OLLAMA_MODEL=qwen3.5:9b",
                "VOICE_SERVICE_URL=http://127.0.0.1:8765",
                "DATABASE_PATH=./data/naobot.db"
            ];

        var updates = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            ["DISCORD_TOKEN"] = discordToken.Trim(),
            ["DISCORD_CLIENT_ID"] = discordClientId.Trim(),
            ["BOT_NAME"] = string.IsNullOrWhiteSpace(botName) ? "นาโอะ" : botName.Trim(),
            ["OLLAMA_MODEL"] = string.IsNullOrWhiteSpace(ollamaModel) ? "qwen3.5:9b" : ollamaModel.Trim()
        };

        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        for (int i = 0; i < lines.Count; i++)
        {
            var trimmed = lines[i].Trim();
            if (trimmed.StartsWith('#') || !trimmed.Contains('=')) continue;
            var eq = trimmed.IndexOf('=');
            var key = trimmed[..eq].Trim();
            if (updates.TryGetValue(key, out var val))
            {
                lines[i] = $"{key}={val}";
                seen.Add(key);
            }
        }

        foreach (var kv in updates)
        {
            if (!seen.Contains(kv.Key))
            {
                lines.Add($"{kv.Key}={kv.Value}");
            }
        }

        File.WriteAllLines(envPath, lines, Encoding.UTF8);
    }

    public static void WriteLauncherSettings(
        string installDir,
        bool swarmEnabled,
        string? nodeId = null,
        string? nodeName = null,
        string? clusterKey = null,
        string? manualPeer = null,
        string rolePreference = "Auto",
        bool autoStartOnLaunch = true,
        bool includeVoice = true)
    {
        var path = Path.Combine(installDir, "data", "runtime", "launcher-settings.json");
        var dir = Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);

        var manualPeers = new List<string>();
        if (!string.IsNullOrWhiteSpace(manualPeer))
        {
            manualPeers.Add(manualPeer.Trim());
        }

        var settingsObj = new
        {
            AutoStartOnLaunch = autoStartOnLaunch,
            IncludeVoiceInStartAll = includeVoice,
            BotMode = "prod",
            AutoBuildBeforeProd = true,
            AutoRestartOnCrash = true,
            MinimizeToTrayOnClose = true,
            Swarm = new
            {
                Enabled = swarmEnabled,
                NodeId = string.IsNullOrWhiteSpace(nodeId) ? Guid.NewGuid().ToString("N") : nodeId,
                NodeName = string.IsNullOrWhiteSpace(nodeName) ? Environment.MachineName : nodeName.Trim(),
                ClusterKey = swarmEnabled
                    ? (string.IsNullOrWhiteSpace(clusterKey) ? SwarmCrypto.GenerateClusterKey() : clusterKey)
                    : string.Empty,
                ListenPort = 18765,
                DiscoveryPort = 18764,
                LocalRouterPort = 18766,
                RolePreference = rolePreference,
                PriorityBonus = 0,
                ManualPeers = manualPeers,
                AutoFailback = true,
                FailbackIdleSeconds = 30,
                SyncIntervalSeconds = 60
            },
            Update = new
            {
                GitHubRepo = "NewTanKung/NaoBot",
                EncryptedGitHubToken = string.Empty,
                AutoCheckEnabled = true,
                CheckIntervalHours = 6,
                AutoUpdateWhenIdle = false,
                IncludePrereleases = false
            }
        };

        var json = JsonSerializer.Serialize(settingsObj, new JsonSerializerOptions { WriteIndented = true });
        File.WriteAllText(path, json, Encoding.UTF8);
    }
}
