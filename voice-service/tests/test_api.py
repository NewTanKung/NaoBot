import pytest
import sys
from unittest.mock import MagicMock
from fastapi.testclient import TestClient
import app.main
from app.stt.base import STTResult


@pytest.fixture(autouse=True)
def isolated_engines(monkeypatch):
    monkeypatch.setenv("SKIP_MODEL_LOAD", "1")
    # Lifespan must not replace endpoint mocks or initialize real models.
    monkeypatch.setattr(app.main, "PiperEngine", lambda: app.main.piper_engine)
    monkeypatch.setattr(app.main, "F5Engine", lambda: app.main.f5_engine)
    torch = MagicMock()
    torch.cuda.is_available.return_value = False
    monkeypatch.setitem(sys.modules, "torch", torch)

def test_health_endpoint(monkeypatch):
    mock_stt = MagicMock()
    monkeypatch.setattr(app.main, "stt_engine", mock_stt)

    with TestClient(app.main.app) as client:
        res = client.get("/health")
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "ok"
        assert "vram" in data
        assert "config" in data

def test_voices_endpoint(monkeypatch):
    mock_piper = MagicMock()
    mock_piper.voices.return_value = ["th_TH-mms_female-medium"]
    monkeypatch.setattr(app.main, "piper_engine", mock_piper)

    mock_f5 = MagicMock()
    mock_f5.voices.return_value = ["default"]
    monkeypatch.setattr(app.main, "f5_engine", mock_f5)

    with TestClient(app.main.app) as client:
        res = client.get("/voices")
        assert res.status_code == 200
        data = res.json()
        assert "piper" in data
        assert "f5" in data
        assert "th_TH-mms_female-medium" in data["piper"]

def test_stt_endpoint(monkeypatch):
    mock_stt = MagicMock()
    mock_stt.transcribe.return_value = STTResult(
        text="สวัสดีครับ",
        language="th",
        duration_sec=1.2
    )
    monkeypatch.setattr(app.main, "stt_engine", mock_stt)

    with TestClient(app.main.app) as client:
        fake_pcm = b"\x00\x00" * 16000 # 1 sec of silence
        res = client.post("/stt?lang=th", content=fake_pcm)
        assert res.status_code == 200
        data = res.json()
        assert data["text"] == "สวัสดีครับ"
        assert data["language"] == "th"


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
