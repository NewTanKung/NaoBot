using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;

namespace NaoBotLauncher.Swarm;

public sealed class SwarmDiscovery : IDisposable
{
    private readonly int _discoveryPort;
    private readonly string _nodeId;
    private readonly Func<BeaconMessage> _beaconFactory;
    private readonly Func<string> _fingerprintProvider;
    private readonly CancellationTokenSource _cts = new();

    private UdpClient? _listener;
    private Task? _listenTask;
    private Task? _broadcastTask;
    private bool _disposed;

    public event Action<IPEndPoint, BeaconMessage>? PeerBeaconReceived;
    public event Action<DiscoveredPairHost>? PairingHostDiscovered;

    public SwarmDiscovery(
        int discoveryPort,
        string nodeId,
        Func<string> fingerprintProvider,
        Func<BeaconMessage> beaconFactory)
    {
        _discoveryPort = discoveryPort;
        _nodeId = nodeId;
        _fingerprintProvider = fingerprintProvider;
        _beaconFactory = beaconFactory;
    }

    public void Start()
    {
        if (_listenTask is not null) return;
        try
        {
            var udp = new UdpClient();
            udp.Client.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
            udp.EnableBroadcast = true;
            udp.Client.Bind(new IPEndPoint(IPAddress.Any, _discoveryPort));
            _listener = udp;
        }
        catch
        {
            // Port may be unavailable; manual peers will still work.
            return;
        }

        _listenTask = Task.Run(() => ListenLoopAsync(_cts.Token));
        _broadcastTask = Task.Run(() => BroadcastLoopAsync(_cts.Token));
    }

    private async Task ListenLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested && _listener is not null)
        {
            try
            {
                var result = await _listener.ReceiveAsync(ct).ConfigureAwait(false);
                var json = Encoding.UTF8.GetString(result.Buffer);
                var msg = JsonSerializer.Deserialize<BeaconMessage>(json);
                if (msg is null || msg.V != 1 || msg.NodeId == _nodeId) continue;

                var hostIp = result.RemoteEndPoint.Address.ToString();
                if (msg.PairingActive)
                {
                    PairingHostDiscovered?.Invoke(new DiscoveredPairHost(msg.NodeId, msg.NodeName, hostIp, msg.HttpPort));
                }

                var myFp = _fingerprintProvider();
                if (!string.IsNullOrEmpty(myFp) && string.Equals(msg.Fp, myFp, StringComparison.OrdinalIgnoreCase))
                {
                    PeerBeaconReceived?.Invoke(result.RemoteEndPoint, msg);
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch
            {
                await Task.Delay(200, ct).ContinueWith(_ => { }, TaskScheduler.Default);
            }
        }
    }

    private async Task BroadcastLoopAsync(CancellationToken ct)
    {
        using var sender = new UdpClient { EnableBroadcast = true };
        var endpoint = new IPEndPoint(IPAddress.Broadcast, _discoveryPort);

        while (!ct.IsCancellationRequested)
        {
            try
            {
                var msg = _beaconFactory();
                var payload = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(msg));
                await sender.SendAsync(payload, payload.Length, endpoint).ConfigureAwait(false);
            }
            catch
            {
                // Ignore transient broadcast errors (e.g., disconnected Wi-Fi).
            }

            try
            {
                await Task.Delay(TimeSpan.FromSeconds(3), ct).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    public static async Task<IReadOnlyList<DiscoveredPairHost>> ScanForPairingHostsAsync(
        int discoveryPort = 18764,
        int timeoutMs = 3500)
    {
        var found = new Dictionary<string, DiscoveredPairHost>(StringComparer.OrdinalIgnoreCase);
        UdpClient? udp = null;
        try
        {
            udp = new UdpClient();
            udp.Client.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
            udp.EnableBroadcast = true;
            udp.Client.Bind(new IPEndPoint(IPAddress.Any, discoveryPort));

            using var cts = new CancellationTokenSource(timeoutMs);
            while (!cts.IsCancellationRequested)
            {
                try
                {
                    var result = await udp.ReceiveAsync(cts.Token).ConfigureAwait(false);
                    var json = Encoding.UTF8.GetString(result.Buffer);
                    var msg = JsonSerializer.Deserialize<BeaconMessage>(json);
                    if (msg is null || msg.V != 1 || !msg.PairingActive) continue;
                    var host = new DiscoveredPairHost(msg.NodeId, msg.NodeName, result.RemoteEndPoint.Address.ToString(), msg.HttpPort);
                    found[host.NodeId] = host;
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                catch
                {
                    // Continue scanning.
                }
            }
        }
        catch
        {
            // Return whatever was discovered.
        }
        finally
        {
            udp?.Dispose();
        }
        return found.Values.ToList();
    }

    public static IReadOnlyList<string> GetLocalLanAddresses()
    {
        var ips = new List<string>();
        try
        {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                foreach (var ua in ni.GetIPProperties().UnicastAddresses)
                {
                    if (ua.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                    var str = ua.Address.ToString();
                    if (!str.StartsWith("169.254.", StringComparison.Ordinal))
                    {
                        ips.Add(str);
                    }
                }
            }
        }
        catch
        {
            // Ignore.
        }
        if (ips.Count == 0) ips.Add("127.0.0.1");
        return ips;
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        _cts.Cancel();
        try { _listener?.Close(); } catch { }
        _listener?.Dispose();
        _cts.Dispose();
    }
}
