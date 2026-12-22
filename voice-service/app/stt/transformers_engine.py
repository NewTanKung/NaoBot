import logging
import numpy as np
import torch
from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor, pipeline
from .base import STTEngine, STTResult
from .filters import is_hallucination

logger = logging.getLogger(__name__)

SILENCE_RMS_THRESHOLD = 0.003


class TransformersEngine(STTEngine):
    def __init__(self, model_id: str = "typhoon-ai/typhoon-whisper-turbo", device: str = "cuda"):
        self.model_id = model_id
        self.device = device if (device == "cuda" and torch.cuda.is_available()) else "cpu"
        if self.device == "cuda":
            self.torch_dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
        else:
            self.torch_dtype = torch.float32

        logger.info(f"Loading transformers STT model: {model_id} on {self.device} ({self.torch_dtype})...")

        self.model = AutoModelForSpeechSeq2Seq.from_pretrained(
            model_id,
            dtype=self.torch_dtype,
            low_cpu_mem_usage=True,
            use_safetensors=True,
        )
        self.model.to(self.device)

        self.processor = AutoProcessor.from_pretrained(model_id)

        self.pipe = pipeline(
            "automatic-speech-recognition",
            model=self.model,
            tokenizer=self.processor.tokenizer,
            feature_extractor=self.processor.feature_extractor,
            dtype=self.torch_dtype,
            device=0 if self.device == "cuda" else -1,
        )

        # Warm up CUDA kernels so first utterance has low latency
        if self.device == "cuda":
            try:
                logger.info("Warming up transformers STT CUDA kernels...")
                dummy = np.zeros(16000, dtype=np.float32)
                self.pipe(
                    {"raw": dummy, "sampling_rate": 16000},
                    generate_kwargs={"task": "transcribe", "language": "th"},
                    return_timestamps=False,
                )
            except Exception as err:
                logger.warning(f"STT CUDA warmup failed (non-fatal): {err}")

        logger.info("transformers STT model loaded successfully.")

    def transcribe(self, audio_16k_mono: np.ndarray, language: str = "th") -> STTResult:
        if len(audio_16k_mono) == 0:
            return STTResult(text="", language=language, duration_sec=0.0)

        audio = np.asarray(audio_16k_mono, dtype=np.float32).squeeze()
        if audio.ndim != 1 or len(audio) == 0:
            return STTResult(text="", language=language, duration_sec=0.0)

        duration = len(audio) / 16000.0
        rms = float(np.sqrt(np.mean(audio * audio)))
        if rms < SILENCE_RMS_THRESHOLD:
            logger.debug(f"[TransformersSTT] Skipped silent audio (rms={rms:.5f}, duration={duration:.2f}s)")
            return STTResult(text="", language=language, duration_sec=duration)

        target_lang = language if language and language != "auto" else "th"
        generate_kwargs = {
            "task": "transcribe",
            "language": target_lang,
        }

        try:
            result = self.pipe(
                {"raw": audio, "sampling_rate": 16000},
                generate_kwargs=generate_kwargs,
                return_timestamps=False,
            )
            text = (result.get("text", "") if isinstance(result, dict) else "").strip()
            if is_hallucination(text, duration_sec=duration):
                logger.debug(f"[TransformersSTT] Filtered hallucination: '{text}'")
                return STTResult(text="", language=target_lang, duration_sec=duration)

            logger.info(f"[TransformersSTT] Transcribed {duration:.2f}s -> '{text}' (lang={target_lang})")
            return STTResult(text=text, language=target_lang, duration_sec=duration)
        except Exception as err:
            logger.error(f"[TransformersSTT] Transcribe error: {err}")
            return STTResult(text="", language=target_lang, duration_sec=duration)
