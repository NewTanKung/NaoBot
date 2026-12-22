using System.Security.Cryptography;
using System.Text;

namespace NaoBotLauncher.Swarm;

public sealed record EncryptedBlob(
    string SaltBase64,
    string NonceBase64,
    string CiphertextBase64,
    string TagBase64);

public static class SwarmCrypto
{
    public const string SignatureHeader = "x-nao-swarm-sig";
    public const string TimestampHeader = "x-nao-swarm-ts";
    public const string NodeIdHeader = "x-nao-swarm-node";
    public const int ReplayWindowSeconds = 60;
    private const int Pbkdf2Iterations = 100_000;

    public static string GenerateClusterKey()
    {
        var bytes = RandomNumberGenerator.GetBytes(32);
        return Convert.ToBase64String(bytes)
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');
    }

    public static string ComputeClusterFingerprint(string clusterKey)
    {
        if (string.IsNullOrWhiteSpace(clusterKey)) return string.Empty;
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes("naobot-swarm:" + clusterKey));
        return Convert.ToHexString(hash)[..16].ToLowerInvariant();
    }

    public static string SignRequest(
        string clusterKey,
        string method,
        string pathAndQuery,
        long unixSeconds,
        byte[]? body)
    {
        var keyBytes = Encoding.UTF8.GetBytes(clusterKey);
        var bodyHash = Convert.ToHexString(SHA256.HashData(body ?? [])).ToLowerInvariant();
        var canonical = $"{method.ToUpperInvariant()}\n{pathAndQuery}\n{unixSeconds}\n{bodyHash}";
        using var hmac = new HMACSHA256(keyBytes);
        var sig = hmac.ComputeHash(Encoding.UTF8.GetBytes(canonical));
        return Convert.ToBase64String(sig);
    }

    public static bool VerifyRequest(
        string clusterKey,
        string method,
        string pathAndQuery,
        string? timestampHeader,
        string? signatureHeader,
        byte[]? body,
        DateTimeOffset? now = null)
    {
        if (string.IsNullOrWhiteSpace(clusterKey)
            || string.IsNullOrWhiteSpace(timestampHeader)
            || string.IsNullOrWhiteSpace(signatureHeader))
        {
            return false;
        }

        if (!long.TryParse(timestampHeader, out var unixSeconds))
        {
            return false;
        }

        var current = (now ?? DateTimeOffset.UtcNow).ToUnixTimeSeconds();
        if (Math.Abs(current - unixSeconds) > ReplayWindowSeconds)
        {
            return false;
        }

        var expected = SignRequest(clusterKey, method, pathAndQuery, unixSeconds, body);
        var expectedBytes = Encoding.UTF8.GetBytes(expected);
        var suppliedBytes = Encoding.UTF8.GetBytes(signatureHeader.Trim());
        return CryptographicOperations.FixedTimeEquals(expectedBytes, suppliedBytes);
    }

    public static EncryptedBlob EncryptPairingPayload(string code6Digits, byte[] plaintext)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var nonce = RandomNumberGenerator.GetBytes(12);
        var key = DerivePairingKey(code6Digits, salt);
        var ciphertext = new byte[plaintext.Length];
        var tag = new byte[16];

        using var aes = new AesGcm(key, tagSizeInBytes: 16);
        aes.Encrypt(nonce, plaintext, ciphertext, tag);

        return new EncryptedBlob(
            Convert.ToBase64String(salt),
            Convert.ToBase64String(nonce),
            Convert.ToBase64String(ciphertext),
            Convert.ToBase64String(tag));
    }

    public static byte[] DecryptPairingPayload(string code6Digits, EncryptedBlob blob)
    {
        var salt = Convert.FromBase64String(blob.SaltBase64);
        var nonce = Convert.FromBase64String(blob.NonceBase64);
        var ciphertext = Convert.FromBase64String(blob.CiphertextBase64);
        var tag = Convert.FromBase64String(blob.TagBase64);
        var key = DerivePairingKey(code6Digits, salt);
        var plaintext = new byte[ciphertext.Length];

        using var aes = new AesGcm(key, tagSizeInBytes: 16);
        aes.Decrypt(nonce, ciphertext, tag, plaintext);
        return plaintext;
    }

    private static byte[] DerivePairingKey(string code6Digits, byte[] salt)
    {
        return Rfc2898DeriveBytes.Pbkdf2(
            Encoding.UTF8.GetBytes(code6Digits.Trim()),
            salt,
            Pbkdf2Iterations,
            HashAlgorithmName.SHA256,
            outputLength: 32);
    }
}
