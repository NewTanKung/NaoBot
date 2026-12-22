import json
import logging
from pathlib import Path
from typing import List, Optional, Dict
import numpy as np

from .base import TTSEngine
from ..config import settings
from ..audio import pcm16_to_float32

logger = logging.getLogger(__name__)

class PiperEngine(TTSEngine):
    sample_rate: int = 22050

    def __init__(self, models_dir: Optional[Path] = None):
        self.models_dir = models_dir or (settings.DATA_DIR / "piper_models")
        self.models_dir.mkdir(parents=True, exist_ok=True)
        self._loaded_voices: Dict[str, any] = {}
        logger.info(f"Initialized PiperEngine (models_dir: {self.models_dir})")

    def voices(self) -> List[str]:
        """List all available Piper .onnx voices in the models directory."""
        found = []
        for onnx_file in self.models_dir.glob("*.onnx"):
            json_file = onnx_file.with_suffix(".onnx.json")
            if json_file.exists():
                found.append(onnx_file.stem)
        return found

    def _get_voice(self, voice_name: str):
        if voice_name in self._loaded_voices:
            return self._loaded_voices[voice_name]

        onnx_path = self.models_dir / f"{voice_name}.onnx"
        json_path = self.models_dir / f"{voice_name}.onnx.json"

        if not onnx_path.exists():
            available = self.voices()
            if available:
                logger.warning(f"Voice {voice_name} not found, falling back to {available[0]}")
                return self._get_voice(available[0])
            raise FileNotFoundError(f"Piper model {voice_name}.onnx not found in {self.models_dir}")

        from piper.voice import PiperVoice
        voice = PiperVoice.load(str(onnx_path), config_path=str(json_path))
        self.sample_rate = voice.config.sample_rate
        self._loaded_voices[voice_name] = voice
        return voice

    def synthesize(self, text: str, voice: str = "th_TH-mms_female-medium") -> np.ndarray:
        if not text.strip():
            return np.zeros(0, dtype=np.float32)

        try:
            piper_voice = self._get_voice(voice)
            chunks = list(piper_voice.synthesize(text))
            raw_bytes = b"".join(c.audio_int16_bytes for c in chunks)
            return pcm16_to_float32(raw_bytes)
        except Exception as e:
            logger.error(f"Piper synthesis error for voice '{voice}': {e}")
            raise RuntimeError(f"Piper synthesis failed for voice '{voice}'") from e
