from typing import Protocol, NamedTuple
import numpy as np

class STTResult(NamedTuple):
    text: str
    language: str
    duration_sec: float

class STTEngine(Protocol):
    def transcribe(self, audio_16k_mono: np.ndarray, language: str = "th") -> STTResult:
        """
        Transcribe 16kHz mono float32 audio to text.
        """
        ...
