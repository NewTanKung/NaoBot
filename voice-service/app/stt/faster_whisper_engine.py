import logging
import numpy as np
from faster_whisper import WhisperModel
from .base import STTEngine, STTResult

logger = logging.getLogger(__name__)

# Common Whisper hallucinations on silence / low volume
HALLUCINATION_PHRASES = {
    "ขอบคุณสำหรับการรับชม",
    "ขอบคุณที่รับชม",
    "อย่าลืมกดไลค์",
    "กดติดตาม",
    "สวัสดีครับ ยินดีต้อนรับ",
    "thank you for watching",
    "thank you",
    "thanks for watching",
    "subtitles by",
}

class FasterWhisperEngine(STTEngine):
    def __init__(self, model_size_or_path: str, device: str = "cuda", compute_type: str = "float16"):
        self.model_size_or_path = model_size_or_path
        self.device = device
        self.compute_type = compute_type
        self._load_model()

    def _load_model(self):
        logger.info(f"Loading faster-whisper model: {self.model_size_or_path} on {self.device} ({self.compute_type})...")
        try:
            self.model = WhisperModel(
                self.model_size_or_path,
                device=self.device,
                compute_type=self.compute_type,
                cpu_threads=8,
            )
            # Test encoding a small slice to ensure CUDA DLLs (cublas/cudnn) are functional
            if self.device == "cuda":
                dummy = np.zeros(16000, dtype=np.float32)
                _ = self.model.encode(dummy)
            logger.info(f"faster-whisper successfully loaded on {self.device}.")
        except Exception as e:
            if self.device == "cuda":
                logger.warning(f"CUDA test failed ({e}). Falling back to CPU int8...")
                self.device = "cpu"
                self.compute_type = "int8"
                self.model = WhisperModel(
                    self.model_size_or_path,
                    device="cpu",
                    compute_type="int8",
                    cpu_threads=8,
                )
                logger.info("faster-whisper successfully loaded on CPU (int8).")
            else:
                raise

    def transcribe(self, audio_16k_mono: np.ndarray, language: str = "th") -> STTResult:
        if len(audio_16k_mono) == 0:
            return STTResult(text="", language=language, duration_sec=0.0)

        duration = len(audio_16k_mono) / 16000.0

        try:
            segments, info = self.model.transcribe(
                audio_16k_mono,
                language=language if language != "auto" else None,
                vad_filter=True,
                vad_parameters=dict(min_silence_duration_ms=500),
                beam_size=1,  # Greedy for minimal latency
                condition_on_previous_text=False,
                no_speech_threshold=0.6,
            )

            texts = []
            for segment in segments:
                text = segment.text.strip()
                if not text:
                    continue
                lower_text = text.lower()
                if any(h in lower_text for h in HALLUCINATION_PHRASES):
                    logger.debug(f"Filtered hallucination: {text}")
                    continue
                texts.append(text)

            full_text = " ".join(texts).strip()
            detected_lang = info.language if hasattr(info, "language") else language
            return STTResult(text=full_text, language=detected_lang, duration_sec=duration)
        except Exception as err:
            logger.error(f"Transcribe error: {err}")
            return STTResult(text="", language=language, duration_sec=duration)
