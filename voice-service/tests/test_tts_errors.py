import json
import numpy as np
import pytest

from app.stt.filters import is_hallucination
from app.tts.piper_engine import PiperEngine
from app.tts.voxcpm_engine import VoxCPMEngine


def test_piper_missing_model_raises(tmp_path):
    engine = PiperEngine(models_dir=tmp_path)
    with pytest.raises(RuntimeError, match="Piper synthesis failed"):
        engine.synthesize("hello", "missing")


def test_voxcpm_missing_clone_reference_raises(tmp_path):
    engine = VoxCPMEngine(voices_dir=tmp_path, presets_path=tmp_path / "missing.json")
    with pytest.raises(FileNotFoundError, match="Reference audio"):
        engine.synthesize("hello", "clone:missing")


def test_voxcpm_presets_and_clone_listing(tmp_path):
    presets_file = tmp_path / "voxcpm-voices.json"
    presets_file.write_text(
        json.dumps({"presets": [{"id": "custom-preset", "description": "Soft Thai voice"}]}),
        encoding="utf-8",
    )
    (tmp_path / "nao.wav").write_bytes(b"RIFF")
    engine = VoxCPMEngine(voices_dir=tmp_path, presets_path=presets_file)
    assert engine.voices() == ["custom-preset", "clone:nao"]


def test_voxcpm_design_prompt_and_idle_unload(tmp_path):
    presets_file = tmp_path / "voxcpm-voices.json"
    presets_file.write_text(
        json.dumps({"presets": [{"id": "nao-test", "description": "Warm Thai female", "cfg_value": 2.5, "inference_timesteps": 8}]}),
        encoding="utf-8",
    )
    engine = VoxCPMEngine(voices_dir=tmp_path, presets_path=presets_file, idle_unload_sec=300)

    captured = {}

    class FakeModel:
        def generate(self, **kwargs):
            captured.update(kwargs)
            return np.zeros(4800, dtype=np.float32)

    engine._model = FakeModel()
    out = engine.synthesize("สวัสดีค่ะ", voice="nao-test")
    assert out.shape == (4800,)
    assert captured["text"] == "(Warm Thai female) สวัสดีค่ะ"
    assert captured["cfg_value"] == 2.5
    assert captured["inference_timesteps"] == 8
    assert engine.is_loaded is True

    # Not yet idle
    assert engine.maybe_unload_if_idle(now=engine._last_used + 100) is False
    assert engine.is_loaded is True

    # Idle timeout reached -> unloads model
    assert engine.maybe_unload_if_idle(now=engine._last_used + 301) is True
    assert engine.is_loaded is False


def test_voxcpm_clone_with_transcript_uses_prompt_and_reference(tmp_path):
    wav_path = tmp_path / "ref.wav"
    wav_path.write_bytes(b"RIFF")
    (tmp_path / "ref.txt").write_text("ข้อความต้นแบบ", encoding="utf-8")

    engine = VoxCPMEngine(voices_dir=tmp_path, presets_path=tmp_path / "none.json")
    captured = {}

    class FakeModel:
        def generate(self, **kwargs):
            captured.update(kwargs)
            return np.zeros(4800, dtype=np.float32)

    engine._model = FakeModel()
    engine.synthesize("ทดสอบโคลนเสียง", voice="clone:ref")
    assert captured["reference_wav_path"] == str(wav_path)
    assert captured["prompt_wav_path"] == str(wav_path)
    assert captured["prompt_text"] == "ข้อความต้นแบบ"


def test_hallucination_filter():
    assert is_hallucination("") is True
    assert is_hallucination("ขอบคุณสำหรับการรับชม") is True
    assert is_hallucination("こんにちは") is True
    assert is_hallucination("สวัสดีค่ะ", duration_sec=0.5, avg_logprob=-1.5) is True
    assert is_hallucination("สวัสดีค่ะ นาโอะ", duration_sec=1.2, avg_logprob=-0.2) is False
