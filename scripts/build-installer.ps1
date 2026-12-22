# NaoBot Full Windows Installer Builder (produces dist-installer\NaoBotSetup.exe)
$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$LauncherProj = Join-Path $RootDir "launcher\NaoBotLauncher.csproj"
$UpdaterProj = Join-Path $RootDir "updater\NaoBotUpdater.csproj"
$LauncherSelfContained = Join-Path $RootDir "launcher\dist-selfcontained"
$InstallerProj = Join-Path $RootDir "installer\NaoBotSetup.csproj"
$PayloadDir = Join-Path $RootDir "installer\Payload"
$PayloadZip = Join-Path $PayloadDir "payload.zip"
$OutDir = Join-Path $RootDir "dist-installer"
$StageDir = Join-Path $env:TEMP ("naobot-installer-stage-" + [Guid]::NewGuid().ToString("N"))

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  NaoBot Installer Builder (Self-Contained x64)" -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan

# 1. Ensure icon exists
$IcoPath = Join-Path $RootDir "launcher\Assets\nao.ico"
if (-not (Test-Path $IcoPath)) {
    Write-Host "`n--> Generating nao.ico via install-launcher.ps1..." -ForegroundColor Yellow
    & powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "install-launcher.ps1")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

# 2. Build bot (TypeScript -> bot/dist)
Write-Host "`n--> [1/4] Building Discord Bot (npm run build)..." -ForegroundColor Yellow
& npm --prefix (Join-Path $RootDir "bot") run build
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] Bot build failed." -ForegroundColor Red
    exit $LASTEXITCODE
}

# 3. Publish NaoBotLauncher + NaoBotUpdater (self-contained win-x64)
Write-Host "`n--> [2/4] Publishing NaoBotLauncher & NaoBotUpdater (self-contained win-x64)..." -ForegroundColor Yellow
if (Test-Path $LauncherSelfContained) { Remove-Item $LauncherSelfContained -Recurse -Force }
& dotnet publish $LauncherProj -c Release -r win-x64 --self-contained true -o $LauncherSelfContained
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] Launcher self-contained publish failed." -ForegroundColor Red
    exit $LASTEXITCODE
}
& dotnet publish $UpdaterProj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o $LauncherSelfContained
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] Updater self-contained publish failed." -ForegroundColor Red
    exit $LASTEXITCODE
}
Copy-Item -Path $IcoPath -Destination (Join-Path $LauncherSelfContained "nao.ico") -Force

# 4. Stage clean payload (never include .env, node_modules, .venv, data/, .git)
Write-Host "`n--> [3/4] Packing payload.zip..." -ForegroundColor Yellow
New-Item -ItemType Directory -Path $StageDir -Force | Out-Null
New-Item -ItemType Directory -Path $PayloadDir -Force | Out-Null
if (Test-Path $PayloadZip) { Remove-Item $PayloadZip -Force }

try {
    # Launcher + Updater
    $stageLauncher = Join-Path $StageDir "launcher\dist"
    New-Item -ItemType Directory -Path $stageLauncher -Force | Out-Null
    Copy-Item (Join-Path $LauncherSelfContained "*") $stageLauncher -Recurse -Force

    # Bot (dist + package manifests only; node_modules installed cleanly on target machine)
    $stageBot = Join-Path $StageDir "bot"
    New-Item -ItemType Directory -Path (Join-Path $stageBot "dist") -Force | Out-Null
    Copy-Item (Join-Path $RootDir "bot\dist\*") (Join-Path $stageBot "dist") -Recurse -Force
    Copy-Item (Join-Path $RootDir "bot\package.json") $stageBot -Force
    Copy-Item (Join-Path $RootDir "bot\package-lock.json") $stageBot -Force

    # Voice-Service
    $stageVoice = Join-Path $StageDir "voice-service"
    New-Item -ItemType Directory -Path $stageVoice -Force | Out-Null
    Copy-Item (Join-Path $RootDir "voice-service\app") (Join-Path $stageVoice "app") -Recurse -Force
    Copy-Item (Join-Path $RootDir "voice-service\scripts") (Join-Path $stageVoice "scripts") -Recurse -Force
    Copy-Item (Join-Path $RootDir "voice-service\pyproject.toml") $stageVoice -Force
    Copy-Item (Join-Path $RootDir "voice-service\main.py") $stageVoice -Force
    Get-ChildItem $stageVoice -Recurse -Directory -Filter "__pycache__" | Remove-Item -Recurse -Force

    # Config templates
    $stageConfig = Join-Path $StageDir "config"
    New-Item -ItemType Directory -Path $stageConfig -Force | Out-Null
    foreach ($f in @("persona.md", "voice.md", "mcp-servers.json")) {
        $src = Join-Path $RootDir "config\$f"
        if (Test-Path $src) { Copy-Item $src $stageConfig -Force }
    }

    # Icons, version.json & root helpers
    $stageAssets = Join-Path $StageDir "assets\bot-icons"
    New-Item -ItemType Directory -Path $stageAssets -Force | Out-Null
    if (Test-Path (Join-Path $RootDir "assets\bot-icons")) {
        Copy-Item (Join-Path $RootDir "assets\bot-icons\*") $stageAssets -Force
    }
    if (Test-Path (Join-Path $RootDir "version.json")) {
        Copy-Item (Join-Path $RootDir "version.json") $StageDir -Force
    }
    Copy-Item (Join-Path $RootDir ".env.example") $StageDir -Force
    Copy-Item (Join-Path $RootDir "Start-NaoBot.cmd") $StageDir -Force

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::CreateFromDirectory($StageDir, $PayloadZip, [System.IO.Compression.CompressionLevel]::Fastest, $false)
    $zipMb = [Math]::Round((Get-Item $PayloadZip).Length / 1MB, 2)
    Write-Host "[OK] Created payload.zip ($zipMb MB)" -ForegroundColor Green
} finally {
    if (Test-Path $StageDir) { Remove-Item $StageDir -Recurse -Force }
}

# 5. Publish single-file self-contained NaoBotSetup.exe
Write-Host "`n--> [4/4] Publishing single-file NaoBotSetup.exe..." -ForegroundColor Yellow
if (Test-Path $OutDir) { Remove-Item $OutDir -Recurse -Force }
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null

& dotnet publish $InstallerProj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o $OutDir
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] Installer publish failed." -ForegroundColor Red
    exit $LASTEXITCODE
}

$SetupExe = Join-Path $OutDir "NaoBotSetup.exe"
if (-not (Test-Path $SetupExe)) {
    Write-Host "[ERROR] NaoBotSetup.exe was not generated." -ForegroundColor Red
    exit 1
}

$exeMb = [Math]::Round((Get-Item $SetupExe).Length / 1MB, 2)
Write-Host "`n==================================================" -ForegroundColor Cyan
Write-Host "  Installer Build Succeeded!" -ForegroundColor Green
Write-Host "  Output: $SetupExe ($exeMb MB)" -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan
