using System.IO;
using System.Net.Http;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace NaoBotLauncher.Swarm;

public sealed record AuthenticatedPairingRequest(
    string ClientNodeId,
    string ClientNodeName,
    int ClientListenPort,
    string CodeProofBase64);

public sealed class SwarmPairingManager
{
    private const int DefaultMaxAttempts = 5;
    private readonly object _lock = new();
    private string? _activeCode;
    private DateTimeOffset _expiresAtUtc;
    private int _remainingAttempts;
    private IReadOnlyList<string> _endpoints = [];

    public PairingSessionInfo? GetActiveSession(DateTimeOffset? now = null)
    {
        lock (_lock)
        {
            ExpireIfNeeded(now ?? DateTimeOffset.UtcNow);
            if (_activeCode is null) return null;
            return new PairingSessionInfo(_activeCode, _expiresAtUtc, _remainingAttempts, _endpoints);
        }
    }

    public bool IsPairingActive(DateTimeOffset? now = null)
    {
        lock (_lock)
        {
            ExpireIfNeeded(now ?? DateTimeOffset.UtcNow);
            return _activeCode is not null;
        }
    }

    public PairingSessionInfo StartSession(IReadOnlyList<string> localEndpoints, TimeSpan? ttl = null, DateTimeOffset? now = null)
    {
        var code = RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6");
        var expires = (now ?? DateTimeOffset.UtcNow) + (ttl ?? TimeSpan.FromMinutes(5));
        lock (_lock)
        {
            _activeCode = code;
            _expiresAtUtc = expires;
            _remainingAttempts = DefaultMaxAttempts;
            _endpoints = localEndpoints.ToList();
            return new PairingSessionInfo(_activeCode, _expiresAtUtc, _remainingAttempts, _endpoints);
        }
    }

    public void CancelSession()
    {
        lock (_lock)
        {
            _activeCode = null;
            _remainingAttempts = 0;
            _endpoints = [];
        }
    }

    public static string ComputeCodeProof(string code6Digits, string clientNodeId)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"naobot-pair:{code6Digits.Trim()}:{clientNodeId.Trim()}"));
        return Convert.ToBase64String(hash);
    }

    public PairingResponse HandlePairRequest(
        AuthenticatedPairingRequest req,
        string clusterKey,
        string envPath,
        string primaryAddress,
        string primaryNodeId,
        string primaryNodeName,
        byte[]? initialSyncZip,
        DateTimeOffset? now = null)
    {
        string matchedCode;
        lock (_lock)
        {
            ExpireIfNeeded(now ?? DateTimeOffset.UtcNow);
            if (_activeCode is null)
            {
                return new PairingResponse(false, "ไม่มี Pairing Code ที่เปิดใช้งานอยู่หรือหมดอายุแล้ว", null, null, null, null, null, null);
            }

            if (string.IsNullOrWhiteSpace(req.ClientNodeId) || string.IsNullOrWhiteSpace(req.CodeProofBase64))
            {
                return new PairingResponse(false, "คำขอจับคู่ไม่สมบูรณ์", null, null, null, null, null, null);
            }

            var expectedProof = Encoding.UTF8.GetBytes(ComputeCodeProof(_activeCode, req.ClientNodeId));
            var suppliedProof = Encoding.UTF8.GetBytes(req.CodeProofBase64.Trim());
            if (!CryptographicOperations.FixedTimeEquals(expectedProof, suppliedProof))
            {
                _remainingAttempts--;
                if (_remainingAttempts <= 0)
                {
                    _activeCode = null;
                    _remainingAttempts = 0;
                    _endpoints = [];
                    return new PairingResponse(false, "ใส่รหัสผิดเกิน 5 ครั้ง ยกเลิก Pairing Code แล้ว", null, null, null, null, null, null);
                }
                return new PairingResponse(false, $"Pairing Code ไม่ถูกต้อง (เหลือโอกาส {_remainingAttempts} ครั้ง)", null, null, null, null, null, null);
            }

            // Single-use: consume immediately upon valid proof
            matchedCode = _activeCode;
            _activeCode = null;
            _remainingAttempts = 0;
            _endpoints = [];
        }

        var envContent = File.Exists(envPath) ? File.ReadAllText(envPath, Encoding.UTF8) : string.Empty;
        var bundle = new DecryptedPairingBundle(
            ClusterKey: clusterKey,
            EnvContent: envContent,
            PrimaryAddress: primaryAddress,
            PrimaryNodeName: primaryNodeName,
            InitialSyncZipBase64: initialSyncZip is { Length: > 0 } ? Convert.ToBase64String(initialSyncZip) : null);

        var plaintext = JsonSerializer.SerializeToUtf8Bytes(bundle);
        var encrypted = SwarmCrypto.EncryptPairingPayload(matchedCode, plaintext);

        return new PairingResponse(
            Ok: true,
            Error: null,
            SaltBase64: encrypted.SaltBase64,
            NonceBase64: encrypted.NonceBase64,
            CiphertextBase64: encrypted.CiphertextBase64,
            TagBase64: encrypted.TagBase64,
            PrimaryNodeId: primaryNodeId,
            PrimaryNodeName: primaryNodeName);
    }

    public static async Task<DecryptedPairingBundle> JoinClusterWithCodeAsync(
        string hostAndPort,
        string code6Digits,
        string clientNodeId,
        string clientNodeName,
        int clientListenPort,
        CancellationToken ct = default)
    {
        var normalized = hostAndPort.Trim().TrimEnd('/');
        if (!normalized.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
            && !normalized.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            normalized = "http://" + normalized;
        }

        var trimmedCode = code6Digits.Trim();
        if (trimmedCode.Length != 6 || !trimmedCode.All(char.IsDigit))
        {
            throw new InvalidOperationException("กรุณากรอก Pairing Code ตัวเลข 6 หลัก");
        }

        var req = new AuthenticatedPairingRequest(
            ClientNodeId: clientNodeId,
            ClientNodeName: clientNodeName,
            ClientListenPort: clientListenPort,
            CodeProofBase64: ComputeCodeProof(trimmedCode, clientNodeId));

        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
        using var resp = await http.PostAsJsonAsync($"{normalized}/swarm/pair", req, ct).ConfigureAwait(false);
        var body = await resp.Content.ReadFromJsonAsync<PairingResponse>(cancellationToken: ct).ConfigureAwait(false)
                   ?? throw new InvalidOperationException("ไม่ได้รับการตอบกลับที่ถูกต้องจากเครื่องหลัก");

        if (!resp.IsSuccessStatusCode || !body.Ok
            || body.SaltBase64 is null || body.NonceBase64 is null
            || body.CiphertextBase64 is null || body.TagBase64 is null)
        {
            throw new InvalidOperationException(body.Error ?? $"จับคู่ไม่สำเร็จ (HTTP {(int)resp.StatusCode})");
        }

        var blob = new EncryptedBlob(body.SaltBase64, body.NonceBase64, body.CiphertextBase64, body.TagBase64);
        var plaintext = SwarmCrypto.DecryptPairingPayload(trimmedCode, blob);
        return JsonSerializer.Deserialize<DecryptedPairingBundle>(plaintext)
               ?? throw new InvalidOperationException("ไม่สามารถถอดรหัสข้อมูลจากเครื่องหลักได้");
    }

    private void ExpireIfNeeded(DateTimeOffset now)
    {
        if (_activeCode is not null && now >= _expiresAtUtc)
        {
            _activeCode = null;
            _remainingAttempts = 0;
            _endpoints = [];
        }
    }
}
