import pytest
from app.tts.piper_engine import PiperEngine
from app.tts.f5_engine import F5Engine


def test_piper_missing_model_raises(tmp_path):
    engine = PiperEngine(models_dir=tmp_path)
    with pytest.raises(RuntimeError, match="Piper synthesis failed"):
        engine.synthesize("hello", "missing")


def test_f5_missing_reference_raises(tmp_path, monkeypatch):
    engine = F5Engine(models_dir=tmp_path, voices_dir=tmp_path)
    monkeypatch.setattr(engine, "_ensure_loaded", lambda: None)
    with pytest.raises(FileNotFoundError, match="reference audio"):
        engine.synthesize("hello", "missing")
