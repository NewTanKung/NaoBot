param(
    [Parameter(Mandatory = $true)][string]$Version,
    [string]$Notes = "",
    [string]$Repo = "NewTanKung/NaoBot",
    [switch]$PublishGitHub,
    [switch]$SkipInstaller,
    [switch]$DeployWeb
)

$ErrorActionPreference = "Stop"

if ($Version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') {
    Write-Host "[ERROR] Invalid SemVer version '$Version'. Expected e.g. 2.1.0 or 2.1.0-beta.1" -ForegroundColor Red
    exit 1
}

$RootDir = Split-Path -Parent $PSScriptRoot
$Tag = "v$Version"
$ReleaseOut = Join-Path $RootDir "dist-release\$Tag"
$PackageName = "naobot-update-$Tag.zip"
$PackagePath = Join-Path $ReleaseOut $PackageName
$ManifestPath = Join-Path $ReleaseOut "manifest.json"
$StageDir = Join-Path $env:TEMP ("naobot-release-stage-" + [Guid]::NewGuid().ToString("N"))

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  NaoBot Release Builder - $Tag" -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan

# 1. Update version across version.json, csproj files, and installer registration
$commitHash = ""
try {
    $c = (& git -C $RootDir rev-parse --short HEAD 2>$null)
    if ($LASTEXITCODE -eq 0 -and $c) { $commitHash = $c.Trim() }
} catch {}

$versionObj = [ordered]@{
    version   = $Version
    buildDate = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    commit    = $commitHash
}
[System.IO.File]::WriteAllText((Join-Path $RootDir "version.json"), ($versionObj | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))

$coreVer = ($Version -split '-')[0]
foreach ($csproj in @("launcher\NaoBotLauncher.csproj", "installer\NaoBotSetup.csproj", "updater\NaoBotUpdater.csproj")) {
    $p = Join-Path $RootDir $csproj
    if (Test-Path $p) {
        $text = [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8)
        $text = [regex]::Replace($text, '<Version>[^<]+</Version>', "<Version>$coreVer</Version>")
        [System.IO.File]::WriteAllText($p, $text, (New-Object System.Text.UTF8Encoding($false)))
    }
}

$regCs = Join-Path $RootDir "installer\Core\WindowsInstallRegistration.cs"
if (Test-Path $regCs) {
    $regText = [System.IO.File]::ReadAllText($regCs, [System.Text.Encoding]::UTF8)
    $regText = [regex]::Replace($regText, 'public const string AppVersion = "[^"]+";', "public const string AppVersion = `"$Version`";")
    [System.IO.File]::WriteAllText($regCs, $regText, (New-Object System.Text.UTF8Encoding($false)))
}
Write-Host "[OK] Updated version metadata to $Version" -ForegroundColor Green

# 2. Build Bot
Write-Host "`n--> [1/5] Building Discord Bot..." -ForegroundColor Yellow
& npm --prefix (Join-Path $RootDir "bot") run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# 3. Publish self-contained Launcher & Updater
Write-Host "`n--> [2/5] Publishing NaoBotLauncher & NaoBotUpdater (win-x64 self-contained)..." -ForegroundColor Yellow
$LauncherDist = Join-Path $RootDir "launcher\dist-selfcontained"
if (Test-Path $LauncherDist) { Remove-Item $LauncherDist -Recurse -Force }
& dotnet publish (Join-Path $RootDir "launcher\NaoBotLauncher.csproj") -c Release -r win-x64 --self-contained true -o $LauncherDist
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& dotnet publish (Join-Path $RootDir "updater\NaoBotUpdater.csproj") -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o $LauncherDist
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$IcoPath = Join-Path $RootDir "launcher\Assets\nao.ico"
if (Test-Path $IcoPath) { Copy-Item $IcoPath (Join-Path $LauncherDist "nao.ico") -Force }

# 4. Pack Patch ZIP (strictly exclude .env, data/, node_modules, .venv, .git)
Write-Host "`n--> [3/5] Packing Patch ZIP ($PackageName)..." -ForegroundColor Yellow
if (Test-Path $ReleaseOut) { Remove-Item $ReleaseOut -Recurse -Force }
New-Item -ItemType Directory -Path $ReleaseOut -Force | Out-Null
New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

try {
    $stageLauncher = Join-Path $StageDir "launcher\dist"
    New-Item -ItemType Directory -Path $stageLauncher -Force | Out-Null
    Copy-Item (Join-Path $LauncherDist "*") $stageLauncher -Recurse -Force

    $stageBot = Join-Path $StageDir "bot"
    New-Item -ItemType Directory -Path (Join-Path $stageBot "dist") -Force | Out-Null
    Copy-Item (Join-Path $RootDir "bot\dist\*") (Join-Path $stageBot "dist") -Recurse -Force
    Copy-Item (Join-Path $RootDir "bot\package.json") $stageBot -Force
    Copy-Item (Join-Path $RootDir "bot\package-lock.json") $stageBot -Force

    $stageVoice = Join-Path $StageDir "voice-service"
    New-Item -ItemType Directory -Path $stageVoice -Force | Out-Null
    Copy-Item (Join-Path $RootDir "voice-service\app") (Join-Path $stageVoice "app") -Recurse -Force
    Copy-Item (Join-Path $RootDir "voice-service\scripts") (Join-Path $stageVoice "scripts") -Recurse -Force
    Copy-Item (Join-Path $RootDir "voice-service\pyproject.toml") $stageVoice -Force
    Copy-Item (Join-Path $RootDir "voice-service\main.py") $stageVoice -Force
    Get-ChildItem $stageVoice -Recurse -Directory -Filter "__pycache__" | Remove-Item -Recurse -Force

    $stageConfig = Join-Path $StageDir "config"
    New-Item -ItemType Directory -Path $stageConfig -Force | Out-Null
    foreach ($f in @("persona.md", "voice.md", "mcp-servers.json", "voxcpm-voices.json")) {
        $src = Join-Path $RootDir "config\$f"
        if (Test-Path $src) { Copy-Item $src $stageConfig -Force }
    }

    Copy-Item (Join-Path $RootDir "version.json") $StageDir -Force
    Copy-Item (Join-Path $RootDir ".env.example") $StageDir -Force
    Copy-Item (Join-Path $RootDir "Start-NaoBot.cmd") $StageDir -Force

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::CreateFromDirectory($StageDir, $PackagePath, [System.IO.Compression.CompressionLevel]::Fastest, $false)
} finally {
    if (Test-Path $StageDir) { Remove-Item $StageDir -Recurse -Force }
}

function Get-Sha256Hex([string]$filePath) {
    return (Get-FileHash -Path $filePath -Algorithm SHA256).Hash.ToLowerInvariant()
}

$pkgSha = Get-Sha256Hex $PackagePath
$pkgSize = (Get-Item $PackagePath).Length
$botLockSha = Get-Sha256Hex (Join-Path $RootDir "bot\package-lock.json")
$voiceDepsSha = Get-Sha256Hex (Join-Path $RootDir "voice-service\pyproject.toml")

$manifestObj = [ordered]@{
    version           = $Version
    tag               = $Tag
    publishedAt       = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    notes             = $Notes
    packageFile       = $PackageName
    packageSha256     = $pkgSha
    packageSizeBytes  = $pkgSize
    botLockSha256     = $botLockSha
    voiceDepsSha256   = $voiceDepsSha
    minUpdaterVersion = "2.0.0"
}
[System.IO.File]::WriteAllText($ManifestPath, ($manifestObj | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding($false)))
Write-Host "[OK] Created $PackageName ($([Math]::Round($pkgSize / 1MB, 2)) MB, sha256: $($pkgSha.Substring(0, 12))...)" -ForegroundColor Green
Write-Host "[OK] Created manifest.json" -ForegroundColor Green

# 5. Build full installer unless skipped
if (-not $SkipInstaller) {
    Write-Host "`n--> [4/5] Building full NaoBotSetup.exe..." -ForegroundColor Yellow
    & powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "build-installer.ps1")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Copy-Item (Join-Path $RootDir "dist-installer\NaoBotSetup.exe") (Join-Path $ReleaseOut "NaoBotSetup.exe") -Force
} else {
    Write-Host "`n--> [4/5] Skipping NaoBotSetup.exe (-SkipInstaller)" -ForegroundColor DarkGray
}

# Optional Cloudflare Web Dashboard deploy
if ($DeployWeb) {
    Write-Host "`n--> Deploying Web Dashboard to Cloudflare..." -ForegroundColor Yellow
    & npm --prefix (Join-Path $RootDir "web") run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    & node (Join-Path $PSScriptRoot "deploy-dashboard.mjs")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

# 6. Publish to GitHub Releases via REST API (supports Public & Private Repo without gh CLI)
if ($PublishGitHub) {
    Write-Host "`n--> [5/5] Publishing GitHub Release $Tag..." -ForegroundColor Yellow
    if ([string]::IsNullOrWhiteSpace($Repo)) {
        Write-Host "[ERROR] -Repo 'owner/repo' is required with -PublishGitHub" -ForegroundColor Red
        exit 1
    }
    if ([string]::IsNullOrWhiteSpace($env:GITHUB_TOKEN)) {
        Write-Host "[ERROR] GITHUB_TOKEN environment variable is not set." -ForegroundColor Red
        exit 1
    }

    $headers = @{
        "Authorization"        = "Bearer $($env:GITHUB_TOKEN)"
        "Accept"               = "application/vnd.github+json"
        "X-GitHub-Api-Version" = "2022-11-28"
        "User-Agent"           = "NaoBotReleaseScript/$Version"
    }

    $relBody = @{
        tag_name   = $Tag
        name       = "NaoBot $Tag"
        body       = if ($Notes) { $Notes } else { "NaoBot release $Tag" }
        draft      = $false
        prerelease = ($Version -match '-')
    } | ConvertTo-Json

    $release = Invoke-RestMethod -Method Post -Uri "https://api.github.com/repos/$Repo/releases" -Headers $headers -ContentType "application/json" -Body $relBody
    $uploadBase = $release.upload_url -replace '\{\?.*\}$', ''

    foreach ($assetName in @("manifest.json", $PackageName, "NaoBotSetup.exe")) {
        $assetPath = Join-Path $ReleaseOut $assetName
        if (-not (Test-Path $assetPath)) { continue }
        $contentType = if ($assetName.EndsWith(".json")) { "application/json" } else { "application/octet-stream" }
        Write-Host "    Uploading $assetName..." -ForegroundColor Yellow
        $uploadHeaders = $headers.Clone()
        $uploadHeaders["Content-Type"] = $contentType
        Invoke-RestMethod -Method Post -Uri "$uploadBase`?name=$assetName" -Headers $uploadHeaders -InFile $assetPath | Out-Null
    }
    Write-Host "[OK] Published GitHub Release: $($release.html_url)" -ForegroundColor Green
} else {
    Write-Host "`n--> [5/5] Skipping GitHub upload (pass -Repo owner/repo -PublishGitHub to upload)" -ForegroundColor DarkGray
}

Write-Host "`n==================================================" -ForegroundColor Cyan
Write-Host "  Release Artifacts Ready: $ReleaseOut" -ForegroundColor Green
Write-Host "==================================================" -ForegroundColor Cyan
