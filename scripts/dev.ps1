# NaoBot Development Runner (PowerShell)
$ErrorActionPreference = "Continue"

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  Starting NaoBot Services..." -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan

$ROOT_DIR = "$PSScriptRoot\.."

# Set UTF-8 encoding
$env:PYTHONIOENCODING = "utf-8"

# 1. Check/Start Ollama
Write-Host "`n--> [1/3] Checking Ollama..." -ForegroundColor Yellow
$ollamaRunning = $false
try {
    $res = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -Method Get -TimeoutSec 2 -ErrorAction SilentlyContinue
    if ($res) { $ollamaRunning = $true }
} catch {}

if ($ollamaRunning) {
    Write-Host "[OK] Ollama is already running." -ForegroundColor Green
} else {
    Write-Host "[INFO] Starting Ollama in background..." -ForegroundColor Yellow
    $ollamaProc = Start-Process ollama -ArgumentList "serve" -PassThru -NoNewWindow
    Start-Sleep -Seconds 2
}

# 2. Start Voice Service
Write-Host "`n--> [2/3] Starting Voice Service (FastAPI) on port 8765..." -ForegroundColor Yellow
$voiceDir = "$ROOT_DIR\voice-service"
$pythonExe = "$voiceDir\.venv\Scripts\python.exe"
if (-not (Test-Path $pythonExe)) {
    $pythonExe = "python"
}

$voiceProc = Start-Process $pythonExe -ArgumentList "-m uvicorn app.main:app --host 127.0.0.1 --port 8765" -WorkingDirectory $voiceDir -PassThru

# Wait for voice service health check
$healthy = $false
for ($i = 0; $i -lt 15; $i++) {
    Start-Sleep -Seconds 1
    try {
        $health = Invoke-RestMethod -Uri "http://127.0.0.1:8765/health" -Method Get -TimeoutSec 1 -ErrorAction SilentlyContinue
        if ($health.status -eq "ok") {
            $healthy = $true
            break
        }
    } catch {}
}

if ($healthy) {
    Write-Host "[OK] Voice-service is healthy and ready!" -ForegroundColor Green
} else {
    Write-Host "[WARN] Voice-service is initializing in background." -ForegroundColor Yellow
}

# 3. Start Bot (Node.js)
Write-Host "`n--> [3/3] Starting NaoBot Discord Client..." -ForegroundColor Yellow
Set-Location "$ROOT_DIR\bot"

try {
    npm run dev
} finally {
    Write-Host "`nStopping background services..." -ForegroundColor Yellow
    if ($voiceProc -and -not $voiceProc.HasExited) {
        Stop-Process -Id $voiceProc.Id -Force -ErrorAction SilentlyContinue
    }
    if ($ollamaProc -and -not $ollamaProc.HasExited) {
        Stop-Process -Id $ollamaProc.Id -Force -ErrorAction SilentlyContinue
    }
    Write-Host "All services stopped." -ForegroundColor Green
}
