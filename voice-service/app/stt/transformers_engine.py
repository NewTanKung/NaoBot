import logging
import torch
import numpy as np
from transformers import pipeline, AutoModelForSpeechSeq2Seq, AutoProcessor
from .base import STTEngine, STTResult

logger = logging.getLogger(__name__)

class TransformersEngine(STTEngine):
    def __init__(self, model_id: str = "biodatlab/whisper-th-large-v3-combined", device: str = "cuda"):
        self.device = device if (device == "cuda" and torch.cuda.is_available()) else "cpu"
        self.torch_dtype = torch.float16 if self.device == "cuda" else torch.float32

        logger.info(f"Loading transformers STT model: {model_id} on {self.device}...")

        self.model = AutoModelForSpeechSeq2Seq.from_pretrained(
            model_id,
            torch_dtype=self.torch_dtype,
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
            torch_dtype=self.torch_dtype,
            device=self.device,
        )
        logger.info("transformers STT model loaded successfully.")

    def transcribe(self, audio_16k_mono: np.ndarray, language: str = "th") -> STTResult:
        if len(audio_16k_mono) == 0:
            return STTResult(text="", language=language, duration_sec=0.0)

        duration = len(audio_16k_mono) / 16000.0

        generate_kwargs = {
            "task": "transcribe",
            "language": language if language != "auto" else "th",
        }

        result = self.pipe(
            audio_16k_mono,
            generate_kwargs=generate_kwargs,
            return_timestamps=False,
        )

        text = result.get("text", "").strip()
        return STTResult(text=text, language=language, duration_sec=duration)
