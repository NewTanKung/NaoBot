import gc
import json
import logging
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np

from .base import TTSEngine
from ..config import settings

logger = logging.getLogger(__name__)

DEFAULT_PRESETS: List[Dict[str, Any]] = [
    {
        "id": "nao-cheerful",
        "label": "นาโอะ (ร่าเริง สดใส)",
        "description": "A warm, cheerful young Thai female voice with clear, natural pronunciation and friendly conversational tone",
        "cfg_value": 2.0,
        "inference_timesteps": 10,
    },
    {
        "id": "nao-gentle",
        "label": "นาโอะ (อ่อนโยน สุภาพ)",
        "description": "A calm, gentle, soft-spoken young Thai female voice with polite and soothing tone",
        "cfg_value": 2.0,
        "inference_timesteps": 10,
    },
    {
        "id": "nao-energetic",
        "label": "นาโอะ (กระตือรือร้น)",
        "description": "A bright, energetic young Thai female voice with lively, upbeat expression",
        "cfg_value": 2.0,
        "inference_timesteps": 10,
    },
    {
        "id": "thai-male-warm",
        "label": "เสียงผู้ชายอบอุ่น",
        "description": "A warm, clear young Thai male voice with natural, relaxed conversational delivery",
        "cfg_value": 2.0,
        "inference_timesteps": 10,
    },
]


class VoxCPMEngine(TTSEngine):
    sample_rate: int = 48000

    def __init__(
        self,
        model_id: Optional[str] = None,
        lora_path: Optional[str] = None,
        voices_dir: Optional[Path] = None,
        presets_path: Optional[Path] = None,
        cfg_value: Optional[float] = None,
        inference_timesteps: Optional[int] = None,
        idle_unload_sec: Optional[float] = None,
    ):
        self.model_id = model_id or settings.VOXCPM_MODEL
        self.lora_path = (lora_path if lora_path is not None else settings.VOXCPM_LORA_PATH).strip()
        self.voices_dir = voices_dir or settings.VOICES_DIR
        self.presets_path = presets_path or settings.VOXCPM_VOICES_CONFIG
        self.cfg_value = float(cfg_value if cfg_value is not None else settings.VOXCPM_CFG_VALUE)
        self.inference_timesteps = int(
            inference_timesteps if inference_timesteps is not None else settings.VOXCPM_INFERENCE_TIMESTEPS
        )
        self.idle_unload_sec = float(
            idle_unload_sec if idle_unload_sec is not None else settings.VOXCPM_IDLE_UNLOAD_SEC
        )
        self._lock = threading.RLock()
        self._model: Any = None
        self._last_used: float = 0.0
        logger.info(
            f"Initialized VoxCPMEngine (lazy-loaded, model={self.model_id}, idle_unload={self.idle_unload_sec}s, voices_dir={self.voices_dir})"
        )

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    def _load_presets(self) -> List[Dict[str, Any]]:
        if self.presets_path and self.presets_path.exists():
            try:
                data = json.loads(self.presets_path.read_text(encoding="utf-8"))
                presets = data.get("presets")
                if isinstance(presets, list) and len(presets) > 0:
                    valid = [p for p in presets if isinstance(p, dict) and p.get("id")]
                    if valid:
                        return valid
            except Exception as err:
                logger.warning(f"Failed to read VoxCPM presets from {self.presets_path}: {err}. Using built-in defaults.")
        return DEFAULT_PRESETS

    def voices(self) -> List[str]:
        """List Voice Design preset IDs plus any *.wav reference clips as 'clone:<name>'."""
        preset_ids = [str(p["id"]) for p in self._load_presets()]
        clone_ids: List[str] = []
        if self.voices_dir.exists():
            for wav_file in sorted(self.voices_dir.glob("*.wav")):
                clone_ids.append(f"clone:{wav_file.stem}")
        return preset_ids + clone_ids

    def _ensure_loaded(self):
        with self._lock:
            if self._model is not None:
                return
            logger.info(f"Loading VoxCPM2 model '{self.model_id}'...")
            try:
                import torch
                from voxcpm import VoxCPM

                device = "cuda" if torch.cuda.is_available() else "cpu"
                kwargs: Dict[str, Any] = {
                    "hf_model_id": self.model_id,
                    "load_denoiser": False,
                    "optimize": False,
                    "device": device,
                }
                if self.lora_path:
                    kwargs["lora_weights_path"] = self.lora_path
                self._model = VoxCPM.from_pretrained(**kwargs)
                tts_model = getattr(self._model, "tts_model", None)
                sr = getattr(tts_model, "sample_rate", None) or getattr(self._model, "sample_rate", None)
                self.sample_rate = int(sr) if sr else 48000
                self._last_used = time.monotonic()
                logger.info(f"VoxCPM2 model loaded successfully on {device} (sample_rate={self.sample_rate}Hz).")
            except Exception as err:
                self._model = None
                raise RuntimeError(
                    f"VoxCPM2 model '{self.model_id}' could not be loaded. Check CUDA/PyTorch and voxcpm installation."
                ) from err

    def unload(self) -> None:
        with self._lock:
            if self._model is None:
                return
            self._model = None
        gc.collect()
        try:
            import torch
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except Exception:
            pass
        logger.info("VoxCPM2 model unloaded from memory.")

    def maybe_unload_if_idle(self, now: Optional[float] = None) -> bool:
        if self.idle_unload_sec <= 0:
            return False
        current = time.monotonic() if now is None else now
        with self._lock:
            if self._model is None or self._last_used <= 0:
                return False
            if (current - self._last_used) < self.idle_unload_sec:
                return False
            self._model = None
        gc.collect()
        try:
            import torch
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except Exception:
            pass
        return True

    def _resolve_clone_wav(self, voice: str) -> Optional[Path]:
        if voice.startswith("clone:"):
            stem = voice[6:].strip()
            ref_wav = self.voices_dir / f"{stem}.wav"
            if not ref_wav.exists():
                raise FileNotFoundError(f"Reference audio '{ref_wav.name}' not found in {self.voices_dir}")
            return ref_wav
        direct_wav = self.voices_dir / f"{voice}.wav"
        if direct_wav.exists():
            return direct_wav
        return None

    def synthesize(self, text: str, voice: str = "nao-cheerful") -> np.ndarray:
        if not text.strip():
            return np.zeros(0, dtype=np.float32)

        # Validate explicit clone reference before spending VRAM loading the model
        ref_wav = self._resolve_clone_wav(voice)
        self._ensure_loaded()

        with self._lock:
            model = self._model
            try:
                if ref_wav is not None:
                    ref_txt = ref_wav.with_suffix(".txt")
                    ref_text = ref_txt.read_text(encoding="utf-8").strip() if ref_txt.exists() else ""
                    if ref_text:
                        wav = model.generate(
                            text=text,
                            reference_wav_path=str(ref_wav),
                            prompt_wav_path=str(ref_wav),
                            prompt_text=ref_text,
                            cfg_value=self.cfg_value,
                            inference_timesteps=self.inference_timesteps,
                        )
                    else:
                        wav = model.generate(
                            text=text,
                            reference_wav_path=str(ref_wav),
                            cfg_value=self.cfg_value,
                            inference_timesteps=self.inference_timesteps,
                        )
                else:
                    presets = self._load_presets()
                    preset = next((p for p in presets if p.get("id") == voice), presets[0])
                    desc = str(preset.get("description", "")).strip()
                    cfg_val = float(preset.get("cfg_value", self.cfg_value))
                    steps = int(preset.get("inference_timesteps", self.inference_timesteps))
                    design_text = f"({desc}) {text}" if desc else text
                    wav = model.generate(
                        text=design_text,
                        cfg_value=cfg_val,
                        inference_timesteps=steps,
                    )

                self._last_used = time.monotonic()
                audio = np.asarray(wav, dtype=np.float32).squeeze()
                if audio.ndim == 0:
                    return np.zeros(0, dtype=np.float32)
                if audio.ndim > 1:
                    audio = audio[0] if audio.shape[0] < audio.shape[1] else audio[:, 0]
                return audio.astype(np.float32, copy=False)
            except FileNotFoundError:
                raise
            except Exception as err:
                logger.error(f"VoxCPM2 synthesis error for voice '{voice}': {err}")
                raise RuntimeError("VoxCPM2 synthesis failed") from err
