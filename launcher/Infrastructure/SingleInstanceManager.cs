using System.IO;
using System.IO.Pipes;
using System.Text;

namespace NaoBotLauncher.Infrastructure;

public sealed class SingleInstanceManager : IDisposable
{
    private const string MutexName = @"Local\NaoBotLauncher_SingleInstance";
    private const string PipeName = "NaoBotLauncher_ActivatePipe";

    private readonly Mutex? _mutex;
    private readonly CancellationTokenSource _cts = new();
    private readonly Task? _listenerTask;
    private bool _disposed;

    public bool IsPrimaryInstance { get; }
    public event Action? ActivateRequested;

    public SingleInstanceManager()
    {
        _mutex = new Mutex(initiallyOwned: true, MutexName, out bool createdNew);
        IsPrimaryInstance = createdNew;

        if (IsPrimaryInstance)
        {
            _listenerTask = Task.Run(() => ListenLoopAsync(_cts.Token));
        }
        else
        {
            SignalExistingInstance();
        }
    }

    private static void SignalExistingInstance()
    {
        try
        {
            using var client = new NamedPipeClientStream(".", PipeName, PipeDirection.Out);
            client.Connect(1500);
            var bytes = Encoding.UTF8.GetBytes("SHOW");
            client.Write(bytes, 0, bytes.Length);
            client.Flush();
        }
        catch
        {
            // Existing instance might be starting up or shutting down.
        }
    }

    private async Task ListenLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await using var server = new NamedPipeServerStream(
                    PipeName,
                    PipeDirection.In,
                    maxNumberOfServerInstances: 1,
                    PipeTransmissionMode.Byte,
                    PipeOptions.Asynchronous);

                await server.WaitForConnectionAsync(ct).ConfigureAwait(false);
                var buffer = new byte[64];
                int read = await server.ReadAsync(buffer, ct).ConfigureAwait(false);
                if (read > 0)
                {
                    var command = Encoding.UTF8.GetString(buffer, 0, read).Trim();
                    if (string.Equals(command, "SHOW", StringComparison.OrdinalIgnoreCase))
                    {
                        ActivateRequested?.Invoke();
                    }
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch
            {
                await Task.Delay(250, ct).ContinueWith(_ => { }, TaskScheduler.Default);
            }
        }
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        _cts.Cancel();
        try
        {
            _listenerTask?.Wait(500);
        }
        catch
        {
            // Ignore shutdown timeout.
        }
        _cts.Dispose();
        if (IsPrimaryInstance && _mutex is not null)
        {
            try
            {
                _mutex.ReleaseMutex();
            }
            catch
            {
                // Ignore if already released on another thread.
            }
        }
        _mutex?.Dispose();
    }
}
