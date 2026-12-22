# NaoBot Complete Setup Script (PowerShell)
$ErrorActionPreference = "Stop"

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  NaoBot - Automated Setup Script" -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan

# 1. Check Node.js
try {
    $nodeVer = node -v
    Write-Host "[OK] Node.js version: $nodeVer" -ForegroundColor Green
} catch {
    Write-Host "[ERROR] Node.js is not installed or not in PATH." -ForegroundColor Red
    exit 1
}

# 2. Check uv (Python)
try {
    $uvVer = uv --version
    Write-Host "[OK] uv version: $uvVer" -ForegroundColor Green
} catch {
    Write-Host "[ERROR] uv is not installed. Install via: irm https://astral.sh/uv/install.ps1 | iex" -ForegroundColor Red
    exit 1
}

# 3. Setup Bot (Node.js)
Write-Host "`n--> [1/4] Installing bot dependencies..." -ForegroundColor Yellow
Set-Location "$PSScriptRoot\..\bot"
npm install
npm run build
Write-Host "[OK] Bot build succeeded." -ForegroundColor Green

# 4. Setup Voice Service (Python)
Write-Host "`n--> [2/4] Setting up Python voice-service with uv..." -ForegroundColor Yellow
Set-Location "$PSScriptRoot\..\voice-service"
uv venv --python 3.11 --clear
uv pip install -r pyproject.toml
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
    Write-Host "[INFO] NVIDIA GPU detected — installing PyTorch CUDA (cu128, <2.12)..." -ForegroundColor Cyan
    uv pip install --reinstall-package torch --reinstall-package torchaudio "torch>=2.5.0,<2.12.0" "torchaudio>=2.5.0,<2.12.0" --index-url https://download.pytorch.org/whl/cu128
}

# 5. Check Hardware & CUDA
Write-Host "`n--> [3/4] Checking Hardware & GPU Compatibility..." -ForegroundColor Yellow
.venv\Scripts\python.exe scripts\gpu_check.py

# 6. Download Piper Thai Models
Write-Host "`n--> [4/4] Downloading Piper Thai voice models..." -ForegroundColor Yellow
.venv\Scripts\python.exe scripts\download_models.py

Set-Location "$PSScriptRoot\.."
Write-Host "`n==================================================" -ForegroundColor Cyan
Write-Host "  Setup Completed Successfully!" -ForegroundColor Green
Write-Host "  To run NaoBot, execute: .\scripts\dev.ps1" -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan
