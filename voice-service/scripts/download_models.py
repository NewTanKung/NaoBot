"""
Download Piper Thai ONNX voices into data/piper_models using direct HTTP download.
"""
from pathlib import Path
import urllib.request
import logging

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("download_models")

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
PIPER_DIR = ROOT_DIR / "data" / "piper_models"
PIPER_DIR.mkdir(parents=True, exist_ok=True)

BASE_URL = "https://huggingface.co/tranhuyluyen/piper-voices-thai/resolve/main"

VOICE_NAMES = [
    "th_TH-mms_female-medium",
    "th_TH-mms_male-medium",
]

def download_file(url: str, dest: Path):
    logger.info(f"Downloading {url} -> {dest.name}...")
    headers = {"User-Agent": "Mozilla/5.0"}
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req) as resp, open(dest, "wb") as f:
        total = int(resp.headers.get("Content-Length", 0))
        downloaded = 0
        while True:
            chunk = resp.read(1024 * 1024)
            if not chunk:
                break
            f.write(chunk)
            downloaded += len(chunk)
            if total > 0:
                percent = (downloaded / total) * 100
                logger.info(f"{dest.name}: {downloaded / (1024*1024):.1f}MB / {total / (1024*1024):.1f}MB ({percent:.1f}%)")

def download_piper_models():
    for name in VOICE_NAMES:
        for ext in [".onnx", ".onnx.json"]:
            dest = PIPER_DIR / f"{name}{ext}"
            if dest.exists() and dest.stat().st_size > 0:
                logger.info(f"[EXISTS] {dest.name} ({dest.stat().st_size / (1024*1024):.1f}MB)")
                continue
            url = f"{BASE_URL}/{name}{ext}"
            try:
                download_file(url, dest)
                logger.info(f"[SUCCESS] Downloaded {dest.name}")
            except Exception as e:
                logger.error(f"[ERROR] Failed to download {dest.name}: {e}")

if __name__ == "__main__":
    download_piper_models()
