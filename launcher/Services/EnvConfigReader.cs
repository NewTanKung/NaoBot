using System.IO;
using System.Text;

namespace NaoBotLauncher.Services;

public sealed record EnvConfig(
    string ProjectRoot,
    string BotName,
    string OllamaHost,
    string OllamaModel,
    string VoiceServiceUrl,
    string VoiceHost,
    int VoicePort,
    bool DashboardEnabled,
    int DashboardPort,
    string DashboardPublicUrl);

public static class EnvConfigReader
{
    private static readonly HashSet<string> AllowedKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        "BOT_NAME",
        "OLLAMA_HOST",
        "OLLAMA_MODEL",
        "VOICE_SERVICE_URL",
        "DASHBOARD_ENABLED",
        "DASHBOARD_PORT",
        "DASHBOARD_PUBLIC_URL"
    };

    public static string FindProjectRoot(string? explicitRoot = null)
    {
        if (!string.IsNullOrWhiteSpace(explicitRoot))
        {
            var full = Path.GetFullPath(explicitRoot);
            if (IsProjectRoot(full))
            {
                return full;
            }
        }

        foreach (var start in new[] { AppContext.BaseDirectory, Environment.CurrentDirectory })
        {
            if (string.IsNullOrWhiteSpace(start)) continue;
            var dir = new DirectoryInfo(Path.GetFullPath(start));
            while (dir is not null)
            {
                if (IsProjectRoot(dir.FullName))
                {
                    return dir.FullName;
                }
                dir = dir.Parent;
            }
        }

        return Path.GetFullPath(Environment.CurrentDirectory);
    }

    public static bool IsProjectRoot(string directory)
    {
        if (string.IsNullOrWhiteSpace(directory) || !Directory.Exists(directory))
        {
            return false;
        }
        return File.Exists(Path.Combine(directory, "bot", "package.json"))
               && File.Exists(Path.Combine(directory, "voice-service", "pyproject.toml"));
    }

    public static EnvConfig Load(string projectRoot)
    {
        var envPath = Path.Combine(projectRoot, ".env");
        var values = File.Exists(envPath)
            ? ParseContent(File.ReadAllText(envPath, Encoding.UTF8))
            : new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        string Get(string key, string fallback) =>
            values.TryGetValue(key, out var v) && !string.IsNullOrWhiteSpace(v) ? v : fallback;

        var botName = Get("BOT_NAME", "นาโอะ");
        var ollamaHost = Get("OLLAMA_HOST", "http://127.0.0.1:11434").TrimEnd('/');
        var ollamaModel = Get("OLLAMA_MODEL", "qwen3.5:9b");
        var voiceUrl = Get("VOICE_SERVICE_URL", "http://127.0.0.1:8765").TrimEnd('/');
        var (voiceHost, voicePort) = ExtractHostAndPort(voiceUrl, "127.0.0.1", 8765);

        var dashEnabled = string.Equals(Get("DASHBOARD_ENABLED", "false"), "true", StringComparison.OrdinalIgnoreCase);
        var dashPort = int.TryParse(Get("DASHBOARD_PORT", "3000"), out var parsedPort) && parsedPort is >= 1 and <= 65535
            ? parsedPort
            : 3000;
        var dashPublicUrl = Get("DASHBOARD_PUBLIC_URL", "https://nao.nisapakul.com");

        return new EnvConfig(
            ProjectRoot: projectRoot,
            BotName: botName,
            OllamaHost: ollamaHost,
            OllamaModel: ollamaModel,
            VoiceServiceUrl: voiceUrl,
            VoiceHost: voiceHost,
            VoicePort: voicePort,
            DashboardEnabled: dashEnabled,
            DashboardPort: dashPort,
            DashboardPublicUrl: dashPublicUrl);
    }

    public static Dictionary<string, string> ParseContent(string content)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var rawLine in content.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries))
        {
            var line = rawLine.Trim();
            if (line.Length == 0 || line.StartsWith('#')) continue;
            if (line.StartsWith("export ", StringComparison.OrdinalIgnoreCase))
            {
                line = line[7..].Trim();
            }

            int eq = line.IndexOf('=');
            if (eq <= 0) continue;

            var key = line[..eq].Trim();
            if (!AllowedKeys.Contains(key))
            {
                // Intentionally ignore secrets and unrelated variables.
                continue;
            }

            var value = line[(eq + 1)..].Trim();
            if (value.Length >= 2)
            {
                if ((value.StartsWith('"') && value.EndsWith('"'))
                    || (value.StartsWith('\'') && value.EndsWith('\'')))
                {
                    value = value[1..^1];
                }
            }

            result[key] = value;
        }
        return result;
    }

    public static (string Host, int Port) ExtractHostAndPort(string url, string defaultHost, int defaultPort)
    {
        if (Uri.TryCreate(url, UriKind.Absolute, out var uri))
        {
            var host = string.IsNullOrWhiteSpace(uri.Host) ? defaultHost : uri.Host;
            var port = uri.IsDefaultPort ? (uri.Scheme.Equals("https", StringComparison.OrdinalIgnoreCase) ? 443 : 80) : uri.Port;
            if (uri.Port <= 0) port = defaultPort;
            return (host, port);
        }
        return (defaultHost, defaultPort);
    }
}
