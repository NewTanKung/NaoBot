import asyncio
import logging
from contextlib import asynccontextmanager
from typing import Optional, Dict, Any

from fastapi import FastAPI, Request, Response, HTTPException, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel
import numpy as np

from .config import settings
from .audio import (
    pcm16_to_float32,
    mono_to_discord_stereo,
)
from .textnorm import normalize_text_for_tts
from .stt.base import STTEngine
from .stt.faster_whisper_engine import FasterWhisperEngine
from .stt.transformers_engine import TransformersEngine
from .tts.piper_engine import PiperEngine
from .tts.f5_engine import F5Engine

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("voice-service")

# Global engines & locks
stt_engine: Optional[STTEngine] = None
piper_engine: Optional[PiperEngine] = None
f5_engine: Optional[F5Engine] = None
stt_lock = asyncio.Lock()
tts_lock = asyncio.Lock()

@asynccontextmanager
async def lifespan(app: FastAPI):
    global stt_engine, piper_engine, f5_engine
    logger.info("Starting up NaoBot Voice-Service...")

    # Skip heavy model loading in testing environments
    import os
    if os.getenv("SKIP_MODEL_LOAD") == "1":
        logger.info("SKIP_MODEL_LOAD=1 set. Skipping model download in test mode.")
        yield
        return

    # Initialize TTS engines
    piper_engine = PiperEngine()
    f5_engine = F5Engine()

    # Initialize STT engine according to config
    backend = settings.STT_BACKEND.lower()
    if backend == "auto":
        # Check if CTranslate2 can detect CUDA
        try:
            import ctranslate2
            if ctranslate2.get_cuda_device_count() > 0:
                backend = "faster-whisper"
            else:
                logger.info("CTranslate2 CUDA count is 0. Using transformers backend on PyTorch.")
                backend = "transformers"
        except Exception:
            backend = "transformers"

    logger.info(f"Selected STT Backend: {backend}")
    try:
        if backend == "faster-whisper":
            stt_engine = FasterWhisperEngine(
                model_size_or_path=settings.STT_MODEL,
                device=settings.STT_DEVICE,
                compute_type="float16" if settings.STT_DEVICE == "cuda" else "int8",
            )
        else:
            stt_engine = TransformersEngine(
                model_id=settings.STT_MODEL,
                device=settings.STT_DEVICE,
            )
    except Exception as e:
        logger.error(f"Failed to load primary STT engine: {e}. Falling back to lightweight faster-whisper CPU.")
        stt_engine = FasterWhisperEngine(
            model_size_or_path="small",
            device="cpu",
            compute_type="int8",
        )

    logger.info("Voice-Service initialized successfully.")
    yield
    logger.info("Shutting down Voice-Service...")

app = FastAPI(title="NaoBot Voice Service", lifespan=lifespan)

class TTSRequest(BaseModel):
    text: str
    engine: Optional[str] = None # "piper" or "f5"
    voice: Optional[str] = None

@app.get("/health")
async def health():
    vram_info = {}
    try:
        import torch
        if torch.cuda.is_available():
            free_mem, total_mem = torch.cuda.mem_get_info()
            vram_info = {
                "device": torch.cuda.get_device_name(0),
                "free_gb": round(free_mem / (1024**3), 2),
                "total_gb": round(total_mem / (1024**3), 2),
            }
    except Exception:
        pass

    return {
        "status": "ok",
        "stt_backend": type(stt_engine).__name__ if stt_engine else None,
        "vram": vram_info,
        "config": {
            "default_tts_engine": settings.TTS_ENGINE,
            "default_tts_voice": settings.TTS_VOICE,
        }
    }

@app.get("/voices")
async def list_voices():
    piper_voices = piper_engine.voices() if piper_engine else []
    f5_voices = f5_engine.voices() if f5_engine else []
    return {
        "piper": piper_voices,
        "f5": f5_voices,
    }

@app.post("/stt")
async def speech_to_text(request: Request, lang: str = Query("th")):
    """
    Accept raw 16kHz 16-bit mono PCM bytes in request body.
    Returns JSON transcript.
    """
    if stt_engine is None:
        raise HTTPException(status_code=503, detail="STT engine not initialized")

    body_bytes = await request.body()
    if not body_bytes:
        return JSONResponse({"text": "", "language": lang, "duration_sec": 0.0})

    audio_float = pcm16_to_float32(body_bytes)

    async with stt_lock:
        loop = asyncio.get_running_loop()
        result = await loop.run_in_executor(None, stt_engine.transcribe, audio_float, lang)

    return {
        "text": result.text,
        "language": result.language,
        "duration_sec": result.duration_sec,
    }

@app.post("/tts")
async def text_to_speech(req: TTSRequest):
    """
    Accept text and return raw 48000Hz 16-bit stereo PCM bytes directly compatible with Discord voice.
    """
    engine_name = (req.engine or settings.TTS_ENGINE).lower()
    voice_name = req.voice or settings.TTS_VOICE

    cleaned_text = normalize_text_for_tts(req.text)
    if not cleaned_text:
        return Response(content=b"", media_type="audio/pcm")

    selected_engine = f5_engine if engine_name == "f5" else piper_engine
    if selected_engine is None:
        raise HTTPException(status_code=503, detail=f"TTS engine '{engine_name}' not available")

    async with tts_lock:
        loop = asyncio.get_running_loop()
        try:
            mono_audio = await loop.run_in_executor(None, selected_engine.synthesize, cleaned_text, voice_name)
        except Exception as e:
            logger.error(f"TTS synthesis error: {e}")
            raise HTTPException(status_code=500, detail=str(e))

    discord_pcm = mono_to_discord_stereo(mono_audio, selected_engine.sample_rate)

    return Response(
        content=discord_pcm,
        media_type="audio/pcm",
        headers={
            "X-Sample-Rate": "48000",
            "X-Channels": "2",
            "X-Bit-Depth": "16",
        }
    )
