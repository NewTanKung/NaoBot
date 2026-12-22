namespace NaoBotLauncher.Services;

public sealed record RestartDecision(bool ShouldRestart, TimeSpan Delay, int CrashCountInWindow);

public sealed class RestartBackoffPolicy
{
    public static readonly TimeSpan[] DefaultDelays =
    [
        TimeSpan.FromSeconds(3),
        TimeSpan.FromSeconds(6),
        TimeSpan.FromSeconds(15),
        TimeSpan.FromSeconds(30)
    ];

    public TimeSpan Window { get; }
    public int MaxCrashesInWindow { get; }

    private readonly object _lock = new();
    private readonly Queue<DateTimeOffset> _crashTimes = new();

    public RestartBackoffPolicy(TimeSpan? window = null, int maxCrashesInWindow = 5)
    {
        Window = window ?? TimeSpan.FromMinutes(5);
        MaxCrashesInWindow = maxCrashesInWindow;
    }

    public RestartDecision RecordCrash(DateTimeOffset now)
    {
        lock (_lock)
        {
            var cutoff = now - Window;
            while (_crashTimes.Count > 0 && _crashTimes.Peek() < cutoff)
            {
                _crashTimes.Dequeue();
            }

            _crashTimes.Enqueue(now);
            int count = _crashTimes.Count;

            if (count > MaxCrashesInWindow)
            {
                return new RestartDecision(ShouldRestart: false, Delay: TimeSpan.Zero, CrashCountInWindow: count);
            }

            int delayIndex = Math.Min(count - 1, DefaultDelays.Length - 1);
            return new RestartDecision(ShouldRestart: true, Delay: DefaultDelays[delayIndex], CrashCountInWindow: count);
        }
    }

    public void Reset()
    {
        lock (_lock)
        {
            _crashTimes.Clear();
        }
    }
}
