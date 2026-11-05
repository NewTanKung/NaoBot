import numpy as np
import soxr

def pcm16_to_float32(pcm_data: bytes) -> np.ndarray:
    """Convert s16le PCM bytes to float32 numpy array (-1.0 to 1.0)."""
    return np.frombuffer(pcm_data, dtype=np.int16).astype(np.float32) / 32768.0

def float32_to_pcm16(audio: np.ndarray) -> bytes:
    """Convert float32 numpy array (-1.0 to 1.0) to s16le PCM bytes."""
    clipped = np.clip(audio, -1.0, 1.0)
    int16_audio = (clipped * 32767.0).astype(np.int16)
    return int16_audio.tobytes()

def resample_audio(audio: np.ndarray, in_rate: int, out_rate: int) -> np.ndarray:
    """Resample 1D or 2D audio array from in_rate to out_rate using soxr."""
    if in_rate == out_rate:
        return audio
    return soxr.resample(audio, in_rate, out_rate, quality="HQ")

def mono_to_discord_stereo(audio_mono: np.ndarray, in_rate: int) -> bytes:
    """
    Take 1D mono float32 audio, resample to 48kHz, duplicate to stereo,
    and return raw 48000Hz 16-bit signed LE stereo bytes for Discord.
    """
    if audio_mono.ndim != 1:
        audio_mono = audio_mono.squeeze()
        if audio_mono.ndim > 1:
            audio_mono = audio_mono[:, 0]

    # Resample to 48000 Hz
    resampled_48k = resample_audio(audio_mono, in_rate, 48000)

    # Interleave to stereo [L, R, L, R, ...]
    stereo = np.column_stack((resampled_48k, resampled_48k)).flatten()

    return float32_to_pcm16(stereo)
