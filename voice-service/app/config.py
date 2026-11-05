import os
from pathlib import Path
from pydantic import BaseModel
from dotenv import load_dotenv

# Load .env from root or current dir
root_env = Path(__file__).resolve().parent.parent.parent / ".env"
if root_env.exists():
    load_dotenv(root_env)
else:
    load_dotenv()

class Settings(BaseModel):
    HOST: str = os.getenv("VOICE_SERVICE_HOST", "127.0.0.1")
    PORT: int = int(os.getenv("VOICE_SERVICE_PORT", "8765"))

    # STT Settings
    STT_BACKEND: str = os.getenv("STT_BACKEND", "auto") # auto | faster-whisper | transformers
    STT_MODEL: str = os.getenv("STT_MODEL", "./data/models/whisper-tiny")
    STT_DEVICE: str = os.getenv("STT_DEVICE", "cuda") # cuda | cpu

    # TTS Settings
    TTS_ENGINE: str = os.getenv("TTS_ENGINE", "piper") # piper | f5
    TTS_VOICE: str = os.getenv("TTS_VOICE", "th_TH-mms_female-medium")

    # Data directories
    BASE_DIR: Path = Path(__file__).resolve().parent.parent
    ROOT_DIR: Path = BASE_DIR.parent
    DATA_DIR: Path = ROOT_DIR / "data"
    VOICES_DIR: Path = DATA_DIR / "voices"
    MODELS_DIR: Path = DATA_DIR / "models"

    @property
    def resolved_stt_model(self) -> str:
        # Check relative to root dir
        model_str = self.STT_MODEL.strip().replace("\\", "/")
        if model_str.startswith("./"):
            model_str = model_str[2:]
        if (self.ROOT_DIR / model_str).exists():
            return str(self.ROOT_DIR / model_str)
        if Path(self.STT_MODEL).exists():
            return str(Path(self.STT_MODEL))
        return self.STT_MODEL

settings = Settings()

# Ensure directories exist
settings.DATA_DIR.mkdir(parents=True, exist_ok=True)
settings.VOICES_DIR.mkdir(parents=True, exist_ok=True)
settings.MODELS_DIR.mkdir(parents=True, exist_ok=True)
