# NaoBot Launcher Installer & Shortcut Creator (PowerShell)
$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$LauncherDir = Join-Path $RootDir "launcher"
$AssetsDir = Join-Path $LauncherDir "Assets"
$DistDir = Join-Path $LauncherDir "dist"
$CsprojPath = Join-Path $LauncherDir "NaoBotLauncher.csproj"
$SourcePng = Join-Path $RootDir "assets\bot-icons\nao-icon-3-mascot.png"
$OutIco = Join-Path $AssetsDir "nao.ico"

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  NaoBot Launcher - Build & Shortcut Installer" -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan

# 1. Verify prerequisites
if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
    Write-Host "[ERROR] dotnet SDK is not installed or not in PATH." -ForegroundColor Red
    exit 1
}
if (-not (Test-Path $SourcePng)) {
    Write-Host "[ERROR] Source icon not found: $SourcePng" -ForegroundColor Red
    exit 1
}
if (-not (Test-Path $CsprojPath)) {
    Write-Host "[ERROR] Project file not found: $CsprojPath" -ForegroundColor Red
    exit 1
}

# 2. Generate multi-size PNG-in-ICO (16, 32, 48, 256)
Write-Host "`n--> [1/4] Generating multi-size nao.ico..." -ForegroundColor Yellow
New-Item -ItemType Directory -Path $AssetsDir -Force | Out-Null

Add-Type -AssemblyName System.Drawing
$sizes = @(16, 32, 48, 256)
$pngPayloads = New-Object System.Collections.Generic.List[byte[]]

$srcImage = [System.Drawing.Image]::FromFile($SourcePng)
try {
    foreach ($sz in $sizes) {
        $bmp = New-Object System.Drawing.Bitmap($sz, $sz, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        try {
            $g = [System.Drawing.Graphics]::FromImage($bmp)
            try {
                $g.Clear([System.Drawing.Color]::Transparent)
                $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
                $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
                $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality

                # Center-crop to square if source is not 1:1
                $minSide = [Math]::Min($srcImage.Width, $srcImage.Height)
                $srcX = [int](($srcImage.Width - $minSide) / 2)
                $srcY = [int](($srcImage.Height - $minSide) / 2)
                $srcRect = New-Object System.Drawing.Rectangle($srcX, $srcY, $minSide, $minSide)
                $dstRect = New-Object System.Drawing.Rectangle(0, 0, $sz, $sz)
                $g.DrawImage($srcImage, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
            } finally {
                $g.Dispose()
            }

            $ms = New-Object System.IO.MemoryStream
            try {
                $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
                $pngPayloads.Add($ms.ToArray())
            } finally {
                $ms.Dispose()
            }
        } finally {
            $bmp.Dispose()
        }
    }
} finally {
    $srcImage.Dispose()
}

$fs = [System.IO.File]::Open($OutIco, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
try {
    $bw = New-Object System.IO.BinaryWriter($fs)
    try {
        # ICONDIR header (6 bytes)
        $bw.Write([uint16]0)                 # Reserved
        $bw.Write([uint16]1)                 # Type: 1 = icon
        $bw.Write([uint16]$sizes.Count)      # Image count

        $offset = 6 + (16 * $sizes.Count)
        for ($i = 0; $i -lt $sizes.Count; $i++) {
            $sz = $sizes[$i]
            $dimByte = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
            $payload = $pngPayloads[$i]

            # ICONDIRENTRY (16 bytes)
            $bw.Write($dimByte)              # Width (0 = 256)
            $bw.Write($dimByte)              # Height (0 = 256)
            $bw.Write([byte]0)               # ColorCount
            $bw.Write([byte]0)               # Reserved
            $bw.Write([uint16]1)             # Planes
            $bw.Write([uint16]32)            # BitCount
            $bw.Write([uint32]$payload.Length)
            $bw.Write([uint32]$offset)
            $offset += $payload.Length
        }

        foreach ($payload in $pngPayloads) {
            $bw.Write($payload)
        }
    } finally {
        $bw.Dispose()
    }
} finally {
    $fs.Dispose()
}

$icoSize = (Get-Item $OutIco).Length
Write-Host "[OK] Created $OutIco ($icoSize bytes)" -ForegroundColor Green

# 3. Publish Launcher (Release)
Write-Host "`n--> [2/4] Publishing NaoBotLauncher (Release)..." -ForegroundColor Yellow
New-Item -ItemType Directory -Path $DistDir -Force | Out-Null
& dotnet publish $CsprojPath -c Release -o $DistDir
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] dotnet publish failed with exit code $LASTEXITCODE." -ForegroundColor Red
    exit $LASTEXITCODE
}

$UpdaterCsproj = Join-Path $RootDir "updater\NaoBotUpdater.csproj"
if (Test-Path $UpdaterCsproj) {
    & dotnet publish $UpdaterCsproj -c Release -o $DistDir
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] NaoBotUpdater publish failed with exit code $LASTEXITCODE." -ForegroundColor Red
        exit $LASTEXITCODE
    }
}

$ExePath = Join-Path $DistDir "NaoBotLauncher.exe"
$DistIco = Join-Path $DistDir "nao.ico"
Copy-Item -Path $OutIco -Destination $DistIco -Force
if (-not (Test-Path $ExePath)) {
    Write-Host "[ERROR] Published executable not found: $ExePath" -ForegroundColor Red
    exit 1
}
Write-Host "[OK] Published $ExePath" -ForegroundColor Green

# 4. Create Desktop and Start Menu shortcuts
Write-Host "`n--> [3/4] Creating Desktop and Start Menu shortcuts..." -ForegroundColor Yellow
$desktopDir = [Environment]::GetFolderPath('Desktop')
$programsDir = [Environment]::GetFolderPath('Programs')
$shortcutTargets = @(
    (Join-Path $desktopDir "NaoBot.lnk"),
    (Join-Path $programsDir "NaoBot.lnk")
)

$wsh = New-Object -ComObject WScript.Shell
foreach ($lnkPath in $shortcutTargets) {
    $shortcut = $wsh.CreateShortcut($lnkPath)
    $shortcut.TargetPath = $ExePath
    $shortcut.WorkingDirectory = $RootDir
    $shortcut.IconLocation = "$DistIco,0"
    $shortcut.Description = "NaoBot Launcher (Ollama + Voice-Service + Discord Bot)"
    $shortcut.Save()
    Write-Host "[OK] Shortcut created: $lnkPath" -ForegroundColor Green
}

Write-Host "`n--> [4/4] Done!" -ForegroundColor Yellow
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  NaoBot Launcher is ready!" -ForegroundColor Green
Write-Host "  Open via Desktop/Start Menu shortcut 'NaoBot'" -ForegroundColor Cyan
Write-Host "  or double-click Start-NaoBot.cmd" -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan
