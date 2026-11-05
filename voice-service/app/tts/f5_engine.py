import logging
from pathlib import Path
from typing import List, Optional
import numpy as np
import soundfile as sf

from .base import TTSEngine
from ..config import settings
from ..audio import resample_audio

logger = logging.getLogger(__name__)

class F5Engine(TTSEngine):
    sample_rate: int = 24000

    def __init__(self, models_dir: Optional[Path] = None, voices_dir: Optional[Path] = None):
        self.models_dir = models_dir or (settings.DATA_DIR / "f5_models")
        self.voices_dir = voices_dir or settings.VOICES_DIR
        self._model = None
        self._vocoder = None
        logger.info(f"Initialized F5Engine (lazy-loaded). Reference voices dir: {self.voices_dir}")

    def voices(self) -> List[str]:
        """List reference audio voices in data/voices directory (*.wav)."""
        found = []
        for wav_file in self.voices_dir.glob("*.wav"):
            found.append(wav_file.stem)
        return found

    def _ensure_loaded(self):
        """Lazy load F5-TTS model when first requested to save VRAM."""
        if self._model is not None:
            return

        logger.info("Loading F5-TTS model on GPU...")
        try:
            # F5-TTS imports
            from f5_tts.model import DiT
            from f5_tts.infer.utils_infer import load_model, load_vocoder
            import torch

            device = "cuda" if torch.cuda.is_available() else "cpu"
            self._vocoder = load_vocoder(vocoder_name="vocos", is_local=False)
            
            # Use Thai checkpoint if available or standard F5
            ckpt_path = self.models_dir / "model_1200000.pt"
            if not ckpt_path.exists():
                ckpt_path = str(self.models_dir / "F5TTS_Base_train" / "model_1200000.pt")

            model_cls = DiT
            model_cfg = dict(dim=1024, depth=22, heads=16, ff_mult=2, text_dim=512, conv_layers=4)
            self._model = load_model(model_cls, model_cfg, ckpt_path, device=device)
            logger.info("F5-TTS model loaded successfully.")
        except Exception as e:
            logger.warning(f"Could not load full F5-TTS model ({e}). F5Engine will operate in fallback mode.")
            self._model = "fallback"

    def synthesize(self, text: str, voice: str = "default") -> np.ndarray:
        if not text.strip():
            return np.zeros(0, dtype=np.float32)

        self._ensure_loaded()

        # Find reference voice audio and transcript
        ref_audio_path = self.voices_dir / f"{voice}.wav"
        ref_text_path = self.voices_dir / f"{voice}.txt"

        ref_text = ""
        if ref_text_path.exists():
            ref_text = ref_text_path.read_text(encoding="utf-8").strip()

        if not ref_audio_path.exists():
            # Check any reference audio
            available = list(self.voices_dir.glob("*.wav"))
            if available:
                ref_audio_path = available[0]
                t_path = ref_audio_path.with_suffix(".txt")
                if t_path.exists():
                    ref_text = t_path.read_text(encoding="utf-8").strip()

        if self._model == "fallback" or not ref_audio_path.exists():
            logger.info(f"F5-TTS fallback for voice '{voice}'")
            return np.zeros(int(self.sample_rate * 0.5), dtype=np.float32)

        try:
            from f5_tts.infer.utils_infer import infer_process
            audio_out, sr, _ = infer_process(
                ref_audio=str(ref_audio_path),
                ref_text=ref_text,
                gen_text=text,
                model_obj=self._model,
                vocoder=self._vocoder,
            )
            self.sample_rate = sr
            return audio_out.astype(np.float32)
        except Exception as e:
            logger.error(f"F5-TTS synthesis error: {e}")
            return np.zeros(int(self.sample_rate * 0.5), dtype=np.float32)
