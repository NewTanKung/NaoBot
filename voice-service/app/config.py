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
    STT_BACKEND: str = os.getenv("STT_BACKEND", "transformers") # auto | faster-whisper | transformers
    STT_MODEL: str = os.getenv("STT_MODEL", "typhoon-ai/typhoon-whisper-turbo")
    STT_DEVICE: str = os.getenv("STT_DEVICE", "cuda") # cuda | cpu

    # TTS Settings
    TTS_ENGINE: str = (
        "voxcpm2"
        if os.getenv("TTS_ENGINE", "voxcpm2").strip().lower() == "f5"
        else os.getenv("TTS_ENGINE", "voxcpm2").strip().lower()
    ) # voxcpm2 | piper
    TTS_VOICE: str = os.getenv("TTS_VOICE", "nao-cheerful")

    # VoxCPM2 Settings
    VOXCPM_MODEL: str = os.getenv("VOXCPM_MODEL", "openbmb/VoxCPM2")
    VOXCPM_LORA_PATH: str = os.getenv("VOXCPM_LORA_PATH", "")
    VOXCPM_CFG_VALUE: float = float(os.getenv("VOXCPM_CFG_VALUE", "2.0"))
    VOXCPM_INFERENCE_TIMESTEPS: int = int(os.getenv("VOXCPM_INFERENCE_TIMESTEPS", "10"))
    VOXCPM_IDLE_UNLOAD_SEC: float = float(os.getenv("VOXCPM_IDLE_UNLOAD_SEC", "300"))

    # Data directories
    BASE_DIR: Path = Path(__file__).resolve().parent.parent
    ROOT_DIR: Path = BASE_DIR.parent
    DATA_DIR: Path = ROOT_DIR / "data"
    VOICES_DIR: Path = DATA_DIR / "voices"
    MODELS_DIR: Path = DATA_DIR / "models"
    VOXCPM_VOICES_CONFIG: Path = ROOT_DIR / "config" / "voxcpm-voices.json"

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
