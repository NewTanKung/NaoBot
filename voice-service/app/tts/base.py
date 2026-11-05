from typing import Protocol, List
import numpy as np

class TTSEngine(Protocol):
    sample_rate: int

    def voices(self) -> List[str]:
        """Return available voice names for this engine."""
        ...

    def synthesize(self, text: str, voice: str) -> np.ndarray:
        """
        Synthesize text into a 1D float32 numpy array at self.sample_rate.
        """
        ...
