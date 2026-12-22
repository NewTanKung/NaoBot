using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.Json;

namespace NaoBotLauncher.Updater;

public sealed class GitHubReleaseClient : IDisposable
{
    private readonly string _baseApiUrl;
    private readonly HttpClient _http;
    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNameCaseInsensitive = true };

    public GitHubReleaseClient(string baseApiUrl = "https://api.github.com")
    {
        _baseApiUrl = baseApiUrl.TrimEnd('/');
        var handler = new HttpClientHandler { AllowAutoRedirect = false };
        _http = new HttpClient(handler) { Timeout = TimeSpan.FromMinutes(10) };
    }

    public async Task<UpdateCheckResult> CheckForUpdateAsync(
        string repoSlug,
        string currentVersion,
        string? token = null,
        bool includePrereleases = false,
        CancellationToken ct = default)
    {
        var slug = repoSlug.Trim().Trim('/');
        if (string.IsNullOrWhiteSpace(slug) || !slug.Contains('/'))
        {
            return new UpdateCheckResult(false, currentVersion, null, null, "กรุณาตั้งค่า GitHub Repo ในรูปแบบ owner/repo");
        }

        try
        {
            var endpoint = includePrereleases
                ? $"{_baseApiUrl}/repos/{slug}/releases?per_page=10"
                : $"{_baseApiUrl}/repos/{slug}/releases/latest";

            using var resp = await SendWithSafeRedirectsAsync(endpoint, "application/vnd.github+json", currentVersion, token, ct).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode)
            {
                return new UpdateCheckResult(false, currentVersion, null, null, $"ตรวจสอบ Release ไม่สำเร็จ (HTTP {(int)resp.StatusCode})");
            }

            await using var stream = await resp.Content.ReadAsStreamAsync(ct).ConfigureAwait(false);
            using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: ct).ConfigureAwait(false);

            JsonElement releaseEl;
            if (includePrereleases && doc.RootElement.ValueKind == JsonValueKind.Array)
            {
                if (doc.RootElement.GetArrayLength() == 0)
                {
                    return new UpdateCheckResult(false, currentVersion, null, null, "ไม่พบ Release ใน Repository");
                }
                releaseEl = doc.RootElement[0];
            }
            else
            {
                releaseEl = doc.RootElement;
            }

            if (!releaseEl.TryGetProperty("assets", out var assets) || assets.ValueKind != JsonValueKind.Array)
            {
                return new UpdateCheckResult(false, currentVersion, null, null, "Release ไม่มีไฟล์ assets");
            }

            string? manifestUrl = null;
            var assetMap = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

            foreach (var asset in assets.EnumerateArray())
            {
                var name = asset.TryGetProperty("name", out var n) ? n.GetString() : null;
                var apiUrl = asset.TryGetProperty("url", out var u) ? u.GetString() : null;
                if (string.IsNullOrWhiteSpace(name) || string.IsNullOrWhiteSpace(apiUrl)) continue;
                assetMap[name] = apiUrl;
                if (string.Equals(name, "manifest.json", StringComparison.OrdinalIgnoreCase))
                {
                    manifestUrl = apiUrl;
                }
            }

            if (manifestUrl is null)
            {
                return new UpdateCheckResult(false, currentVersion, null, null, "ไม่พบ manifest.json ใน Release ล่าสุด");
            }

            using var mResp = await SendWithSafeRedirectsAsync(manifestUrl, "application/octet-stream", currentVersion, token, ct).ConfigureAwait(false);
            if (!mResp.IsSuccessStatusCode)
            {
                return new UpdateCheckResult(false, currentVersion, null, null, $"ดาวน์โหลด manifest.json ไม่สำเร็จ (HTTP {(int)mResp.StatusCode})");
            }

            var manifest = await JsonSerializer.DeserializeAsync<ReleaseManifest>(
                await mResp.Content.ReadAsStreamAsync(ct).ConfigureAwait(false), JsonOpts, ct).ConfigureAwait(false);
            if (manifest is null)
            {
                return new UpdateCheckResult(false, currentVersion, null, null, "อ่านไฟล์ manifest.json ไม่ได้");
            }

            if (!assetMap.TryGetValue(manifest.PackageFile, out var pkgUrl))
            {
                return new UpdateCheckResult(false, currentVersion, manifest, null, $"ไม่พบไฟล์แพ็กเกจ {manifest.PackageFile} ใน Release");
            }

            bool available = SemVerComparer.Compare(manifest.Version, currentVersion) > 0;
            return new UpdateCheckResult(available, currentVersion, manifest, pkgUrl, null);
        }
        catch (Exception ex)
        {
            return new UpdateCheckResult(false, currentVersion, null, null, $"เกิดข้อผิดพลาดขณะตรวจอัปเดต: {ex.Message}");
        }
    }

    public async Task DownloadAndVerifyPackageAsync(
        string assetApiUrl,
        string? token,
        string expectedSha256,
        string destinationPath,
        string currentVersion = "2.0.0",
        Action<long, long>? onProgress = null,
        CancellationToken ct = default)
    {
        var dir = Path.GetDirectoryName(destinationPath);
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        var partPath = destinationPath + ".part";

        try
        {
            using var resp = await SendWithSafeRedirectsAsync(assetApiUrl, "application/octet-stream", currentVersion, token, ct).ConfigureAwait(false);
            resp.EnsureSuccessStatusCode();

            long total = resp.Content.Headers.ContentLength ?? -1;
            long received = 0;

            await using (var src = await resp.Content.ReadAsStreamAsync(ct).ConfigureAwait(false))
            await using (var dst = new FileStream(partPath, FileMode.Create, FileAccess.Write, FileShare.None))
            using (var sha = IncrementalHash.CreateHash(HashAlgorithmName.SHA256))
            {
                var buffer = new byte[64 * 1024];
                int read;
                while ((read = await src.ReadAsync(buffer, ct).ConfigureAwait(false)) > 0)
                {
                    await dst.WriteAsync(buffer.AsMemory(0, read), ct).ConfigureAwait(false);
                    sha.AppendData(buffer, 0, read);
                    received += read;
                    onProgress?.Invoke(received, total);
                }

                var actualHex = Convert.ToHexString(sha.GetHashAndReset()).ToLowerInvariant();
                if (!string.IsNullOrWhiteSpace(expectedSha256)
                    && !string.Equals(actualHex, expectedSha256.Trim(), StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidDataException($"SHA-256 verification failed! Expected {expectedSha256}, got {actualHex}");
                }
            }

            File.Move(partPath, destinationPath, overwrite: true);
        }
        catch
        {
            try { if (File.Exists(partPath)) File.Delete(partPath); } catch { }
            throw;
        }
    }

    private async Task<HttpResponseMessage> SendWithSafeRedirectsAsync(
        string url,
        string acceptHeader,
        string currentVersion,
        string? token,
        CancellationToken ct)
    {
        var currentUri = new Uri(url);
        var originalAuthority = currentUri.GetLeftPart(UriPartial.Authority);
        var currentToken = token;

        for (int hops = 0; hops < 6; hops++)
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, currentUri);
            req.Headers.UserAgent.Add(new ProductInfoHeaderValue("NaoBotLauncher", SanitizeUserAgentVersion(currentVersion)));
            req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue(acceptHeader));
            req.Headers.Add("X-GitHub-Api-Version", "2022-11-28");
            if (!string.IsNullOrWhiteSpace(currentToken))
            {
                req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", currentToken.Trim());
            }

            var resp = await _http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false);
            if ((int)resp.StatusCode is 301 or 302 or 303 or 307 or 308)
            {
                var loc = resp.Headers.Location;
                resp.Dispose();
                if (loc is null) throw new InvalidOperationException("Redirect missing Location header");
                var nextUri = loc.IsAbsoluteUri ? loc : new Uri(currentUri, loc);
                // Strip GitHub Bearer token on cross-origin redirects (scheme, host, or port change)
                if (!string.Equals(nextUri.GetLeftPart(UriPartial.Authority), originalAuthority, StringComparison.OrdinalIgnoreCase))
                {
                    currentToken = null;
                }
                currentUri = nextUri;
                continue;
            }
            return resp;
        }

        throw new InvalidOperationException("Too many redirects while contacting GitHub API");
    }

    private static string SanitizeUserAgentVersion(string version)
    {
        var clean = new string(version.Where(c => char.IsLetterOrDigit(c) || c is '.' or '-').ToArray());
        return string.IsNullOrWhiteSpace(clean) ? "2.0.0" : clean;
    }

    public void Dispose() => _http.Dispose();
}
