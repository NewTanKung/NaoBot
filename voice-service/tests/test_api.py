import pytest
from unittest.mock import MagicMock
from fastapi.testclient import TestClient
import app.main
from app.stt.base import STTResult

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
