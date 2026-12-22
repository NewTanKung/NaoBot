import sys
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

import app.main
from app.stt.base import STTResult


@pytest.fixture(autouse=True)
def isolated_engines(monkeypatch):
    monkeypatch.setenv("SKIP_MODEL_LOAD", "1")
    # Lifespan must not replace endpoint mocks or initialize real models.
    monkeypatch.setattr(app.main, "PiperEngine", lambda: app.main.piper_engine)
    monkeypatch.setattr(app.main, "VoxCPMEngine", lambda: app.main.voxcpm_engine)
    torch = MagicMock()
    torch.cuda.is_available.return_value = False
    monkeypatch.setitem(sys.modules, "torch", torch)


def test_health_endpoint(monkeypatch):
    mock_stt = MagicMock()
    mock_vox = MagicMock()
    mock_vox.is_loaded = False
    monkeypatch.setattr(app.main, "stt_engine", mock_stt)
    monkeypatch.setattr(app.main, "voxcpm_engine", mock_vox)

    with TestClient(app.main.app) as client:
        res = client.get("/health")
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "ok"
        assert data["voxcpm_loaded"] is False
        assert "vram" in data
        assert "default_tts_engine" in data["config"]
        assert "default_stt_backend" in data["config"]


def test_voices_endpoint(monkeypatch):
    mock_piper = MagicMock()
    mock_piper.voices.return_value = ["th_TH-mms_female-medium"]
    monkeypatch.setattr(app.main, "piper_engine", mock_piper)

    mock_vox = MagicMock()
    mock_vox.voices.return_value = ["nao-cheerful", "clone:custom"]
    monkeypatch.setattr(app.main, "voxcpm_engine", mock_vox)

    with TestClient(app.main.app) as client:
        res = client.get("/voices")
        assert res.status_code == 200
        data = res.json()
        assert "voxcpm2" in data
        assert "piper" in data
        assert "nao-cheerful" in data["voxcpm2"]
        assert "th_TH-mms_female-medium" in data["piper"]


def test_stt_endpoint(monkeypatch):
    mock_stt = MagicMock()
    mock_stt.transcribe.return_value = STTResult(
        text="สวัสดีครับ",
        language="th",
        duration_sec=1.2,
    )
    monkeypatch.setattr(app.main, "stt_engine", mock_stt)

    with TestClient(app.main.app) as client:
        fake_pcm = b"\x00\x00" * 16000  # 1 sec of silence
        res = client.post("/stt?lang=th", content=fake_pcm)
        assert res.status_code == 200
        data = res.json()
        assert data["text"] == "สวัสดีครับ"
        assert data["language"] == "th"


def test_tts_legacy_f5_maps_to_voxcpm2(monkeypatch):
    import numpy as np

    engine = MagicMock()
    engine.sample_rate = 48000
    engine.synthesize.return_value = np.zeros(4800, dtype=np.float32)
    monkeypatch.setattr(app.main, "voxcpm_engine", engine)

    with TestClient(app.main.app) as client:
        res = client.post("/tts", json={"text": "สวัสดี!", "engine": "f5", "voice": "nao-cheerful"})
        assert res.status_code == 200
        engine.synthesize.assert_called_once()
        # Preserves '!' for voxcpm2 prosody
        assert "!" in engine.synthesize.call_args.args[0]


def test_tts_failure_returns_error_instead_of_silence(monkeypatch):
    engine = MagicMock()
    engine.synthesize.side_effect = RuntimeError("model unavailable")
    monkeypatch.setattr(app.main, "piper_engine", engine)
    with TestClient(app.main.app) as client:
        res = client.post("/tts", json={"text": "hello", "engine": "piper"})
        assert res.status_code == 500


def test_invalid_tts_engine_is_rejected():
    with TestClient(app.main.app) as client:
        res = client.post("/tts", json={"text": "hello", "engine": "unknown"})
        assert res.status_code == 422
