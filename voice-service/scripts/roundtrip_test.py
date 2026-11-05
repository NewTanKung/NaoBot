"""
Integration test: Round-trip TTS -> STT test script for NaoBot.
Synthesizes a test phrase, transcribes the synthesized audio, and prints transcript & latency.
"""
import sys
import time
import requests
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

VOICE_SERVICE_URL = "http://127.0.0.1:8765"

def test_roundtrip(phrase: str = "สวัสดีครับ วันนี้อากาศดีมาก"):
    print("=" * 60)
    print(f"NaoBot Integration Test: TTS -> STT Roundtrip")
    print(f"Original Text: '{phrase}'")
    print("=" * 60)

    # 1. Synthesize
    t0 = time.time()
    tts_res = requests.post(
        f"{VOICE_SERVICE_URL}/tts",
        json={"text": phrase, "engine": "piper"},
        timeout=30,
    )
    if not tts_res.ok:
        print(f"[FAIL] TTS request failed ({tts_res.status_code}): {tts_res.text}")
        return False
    
    audio_bytes = tts_res.content
    tts_time = time.time() - t0
    print(f"[OK] TTS generated {len(audio_bytes)} bytes in {tts_time:.3f}s")

    # 2. Transcribe
    # Convert 48k stereo bytes to 16k mono for STT endpoint
    from app.audio import pcm16_to_float32, resample_audio, float32_to_pcm16
    import numpy as np

    stereo_float = np.frombuffer(audio_bytes, dtype=np.int16).astype(np.float32).reshape(-1, 2) / 32768.0
    mono_48k = stereo_float[:, 0]
    mono_16k = resample_audio(mono_48k, 48000, 16000)
    mono_pcm16 = float32_to_pcm16(mono_16k)

    t1 = time.time()
    stt_res = requests.post(
        f"{VOICE_SERVICE_URL}/stt?lang=th",
        data=mono_pcm16,
        headers={"Content-Type": "application/octet-stream"},
        timeout=30,
    )
    if not stt_res.ok:
        print(f"[FAIL] STT request failed ({stt_res.status_code}): {stt_res.text}")
        return False

    stt_time = time.time() - t1
    data = stt_res.json()
    transcript = data.get("text", "")
    print(f"[OK] STT recognized in {stt_time:.3f}s: '{transcript}'")
    print(f"Total roundtrip latency: {tts_time + stt_time:.3f}s")
    print("=" * 60)
    return True

if __name__ == "__main__":
    test_phrase = sys.argv[1] if len(sys.argv) > 1 else "สวัสดีครับ วันนี้อากาศดีมาก"
    test_roundtrip(test_phrase)
