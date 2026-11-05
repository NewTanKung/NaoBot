import numpy as np
from app.audio import pcm16_to_float32, float32_to_pcm16, resample_audio, mono_to_discord_stereo

def test_pcm_conversion_roundtrip():
    # Generate 1 second of 440Hz sine wave
    sr = 16000
    t = np.linspace(0, 1, sr, endpoint=False)
    original_float = 0.5 * np.sin(2 * np.pi * 440 * t).astype(np.float32)

    pcm_bytes = float32_to_pcm16(original_float)
    assert len(pcm_bytes) == sr * 2 # 2 bytes per s16 sample

    recovered_float = pcm16_to_float32(pcm_bytes)
    assert np.allclose(original_float, recovered_float, atol=1e-4)

def test_resample_audio():
    original = np.zeros(16000, dtype=np.float32)
    resampled = resample_audio(original, 16000, 48000)
    assert len(resampled) == 48000

def test_mono_to_discord_stereo():
    mono = np.zeros(22050, dtype=np.float32)
    stereo_bytes = mono_to_discord_stereo(mono, 22050)
    # 48000 frames * 2 channels * 2 bytes = 192000 bytes
    assert len(stereo_bytes) == 48000 * 4
