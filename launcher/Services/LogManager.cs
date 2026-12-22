using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace NaoBotLauncher.Services;

public enum LogChannel
{
    Launcher,
    Ollama,
    Voice,
    Bot,
    Swarm,
    Tools
}

public enum LogLevel
{
    Info,
    Warn,
    Error
}

public sealed record LogEntry(
    DateTimeOffset Timestamp,
    LogChannel Channel,
    LogLevel Level,
    string Message)
{
    public string FormatLine()
    {
        var levelTag = Level switch
        {
            LogLevel.Warn => "WARN",
            LogLevel.Error => "ERR ",
            _ => "INFO"
        };
        return $"[{Timestamp.ToLocalTime():HH:mm:ss}] [{Channel,-8}] [{levelTag}] {Message}";
    }
}

public sealed partial class LogManager
{
    public const int PerChannelCapacity = 1500;
    public const int MergedCapacity = 4000;
    private const int RetentionDays = 14;

    private readonly object _lock = new();
    private readonly Dictionary<LogChannel, LinkedList<LogEntry>> _channelBuffers = new();
    private readonly LinkedList<LogEntry> _mergedBuffer = new();
    private readonly string _logDir;

    public string LogDirectory => _logDir;
    public event Action<LogEntry>? EntryAdded;

    public LogManager(string logDir)
    {
        _logDir = logDir;
        foreach (var ch in Enum.GetValues<LogChannel>())
        {
            _channelBuffers[ch] = new LinkedList<LogEntry>();
        }

        try
        {
            Directory.CreateDirectory(_logDir);
            PruneOldLogs();
        }
        catch
        {
            // Keep running in memory even if log dir cannot be created.
        }
    }

    public static string StripAnsi(string input)
    {
        if (string.IsNullOrEmpty(input)) return string.Empty;
        return AnsiRegex().Replace(input, string.Empty);
    }

    public void Write(LogChannel channel, LogLevel level, string rawMessage)
    {
        var message = StripAnsi(rawMessage).TrimEnd('\r', '\n');
        if (string.IsNullOrWhiteSpace(message)) return;

        var entry = new LogEntry(DateTimeOffset.Now, channel, level, message);

        lock (_lock)
        {
            var chList = _channelBuffers[channel];
            chList.AddLast(entry);
            while (chList.Count > PerChannelCapacity)
            {
                chList.RemoveFirst();
            }

            _mergedBuffer.AddLast(entry);
            while (_mergedBuffer.Count > MergedCapacity)
            {
                _mergedBuffer.RemoveFirst();
            }

            AppendToDisk(entry);
        }

        EntryAdded?.Invoke(entry);
    }

    public void Info(LogChannel channel, string message) => Write(channel, LogLevel.Info, message);
    public void Warn(LogChannel channel, string message) => Write(channel, LogLevel.Warn, message);
    public void Error(LogChannel channel, string message) => Write(channel, LogLevel.Error, message);

    public IReadOnlyList<LogEntry> GetEntries(LogChannel? channel = null)
    {
        lock (_lock)
        {
            return channel is null
                ? _mergedBuffer.ToList()
                : _channelBuffers[channel.Value].ToList();
        }
    }

    public IReadOnlyList<LogEntry> GetEntries(IReadOnlyCollection<LogChannel> channels)
    {
        var set = channels.ToHashSet();
        lock (_lock)
        {
            return _mergedBuffer.Where(e => set.Contains(e.Channel)).ToList();
        }
    }

    public void ClearMemory(LogChannel? channel = null)
    {
        lock (_lock)
        {
            if (channel is null)
            {
                foreach (var list in _channelBuffers.Values)
                {
                    list.Clear();
                }
                _mergedBuffer.Clear();
            }
            else
            {
                _channelBuffers[channel.Value].Clear();
                var node = _mergedBuffer.First;
                while (node is not null)
                {
                    var next = node.Next;
                    if (node.Value.Channel == channel.Value)
                    {
                        _mergedBuffer.Remove(node);
                    }
                    node = next;
                }
            }
        }
    }

    private void AppendToDisk(LogEntry entry)
    {
        try
        {
            var fileName = $"{entry.Channel.ToString().ToLowerInvariant()}-{entry.Timestamp.ToLocalTime():yyyy-MM-dd}.log";
            var fullPath = Path.Combine(_logDir, fileName);
            File.AppendAllText(fullPath, entry.FormatLine() + Environment.NewLine, Encoding.UTF8);
        }
        catch
        {
            // Swallow disk logging errors so they never disrupt bot services.
        }
    }

    private void PruneOldLogs()
    {
        var cutoff = DateTime.UtcNow.AddDays(-RetentionDays);
        foreach (var file in Directory.EnumerateFiles(_logDir, "*.log"))
        {
            try
            {
                if (File.GetLastWriteTimeUtc(file) < cutoff)
                {
                    File.Delete(file);
                }
            }
            catch
            {
                // Ignore locked files.
            }
        }
    }

    [GeneratedRegex(@"\x1B\[[0-9;?]*[ -/]*[@-~]")]
    private static partial Regex AnsiRegex();
}
