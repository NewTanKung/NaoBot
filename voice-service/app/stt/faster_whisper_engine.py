import logging
import re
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

# Regex to catch foreign script hallucinations during Thai speech
FOREIGN_SCRIPT_REGEX = re.compile(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]")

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
            # Warm up CUDA kernels so first user request doesn't suffer cold-start latency
            if self.device == "cuda":
                logger.info("Warming up faster-whisper CUDA kernels...")
                dummy = np.zeros(16000, dtype=np.float32)
                segs, _ = self.model.transcribe(dummy, language="th")
                list(segs)
            logger.info(f"faster-whisper successfully loaded and warmed up on {self.device}.")
        except Exception as e:
            if self.device == "cuda":
                logger.warning(f"CUDA initialization failed ({e}). Falling back to CPU int8...")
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
                hotwords="นาโอะ, นาโอ, น้องนาโอะ, Nao, นาอ, now",
                initial_prompt="บทสนทนากับนาโอะ (Nao) ผู้ช่วย AI สาวน้อย ภาษาไทย",
                vad_filter=True,
                vad_parameters=dict(
                    min_silence_duration_ms=400,
                    speech_pad_ms=200,
                ),
                beam_size=1,  # Greedy for minimal latency
                condition_on_previous_text=False,
                no_speech_threshold=0.7,
            )

            texts = []
            for segment in segments:
                text = segment.text.strip()
                if not text:
                    continue

                # 1. Skip non-speech segments
                if getattr(segment, "no_speech_prob", 0.0) > 0.65:
                    logger.debug(f"Filtered non-speech segment (prob={segment.no_speech_prob:.2f}): '{text}'")
                    continue

                # 2. Skip low-confidence short blurbs
                if duration < 1.0 and getattr(segment, "avg_logprob", 0.0) < -1.1:
                    logger.debug(f"Filtered low-confidence short audio (logprob={segment.avg_logprob:.2f}): '{text}'")
                    continue

                # 3. Filter foreign script hallucinations (Japanese/Korean/CJK characters during Thai speech)
                if FOREIGN_SCRIPT_REGEX.search(text):
                    logger.debug(f"Filtered foreign script hallucination: '{text}'")
                    continue

                lower_text = text.lower()
                if any(h in lower_text for h in HALLUCINATION_PHRASES):
                    logger.debug(f"Filtered hallucination phrase: '{text}'")
                    continue

                texts.append(text)

            full_text = " ".join(texts).strip()
            detected_lang = info.language if hasattr(info, "language") else language
            logger.info(f"[FasterWhisper] Transcribed {duration:.2f}s -> '{full_text}' (lang={detected_lang})")
            return STTResult(text=full_text, language=detected_lang, duration_sec=duration)
        except Exception as err:
            logger.error(f"Transcribe error: {err}")
            return STTResult(text="", language=language, duration_sec=duration)
