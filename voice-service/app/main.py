import asyncio
import logging
import os
from contextlib import asynccontextmanager
from typing import Optional, Dict, Any, Literal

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
from .tts.piper_engine import PiperEngine
from .tts.f5_engine import F5Engine

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("voice-service")

# Global engines & locks
stt_engine: Optional[STTEngine] = None
stt_loading: bool = False
piper_engine: Optional[PiperEngine] = None
f5_engine: Optional[F5Engine] = None
stt_lock = asyncio.Lock()
tts_lock = asyncio.Lock()

async def load_stt_model_background():
    global stt_engine, stt_loading
    stt_loading = True
    backend = settings.STT_BACKEND.lower()

    if backend == "auto":
        try:
            import ctranslate2
            if ctranslate2.get_cuda_device_count() > 0:
                backend = "faster-whisper"
            else:
                backend = "transformers"
        except Exception:
            backend = "transformers"

    logger.info(f"Loading STT model '{settings.resolved_stt_model}' (backend: {backend}, device: {settings.STT_DEVICE})...")

    loop = asyncio.get_running_loop()

    def _init():
        nonlocal backend
        from .stt.faster_whisper_engine import FasterWhisperEngine
        try:
            if backend == "faster-whisper":
                return FasterWhisperEngine(
                    model_size_or_path=settings.resolved_stt_model,
                    device=settings.STT_DEVICE,
                    compute_type="float16" if settings.STT_DEVICE == "cuda" else "int8",
                )
            else:
                from .stt.transformers_engine import TransformersEngine
                return TransformersEngine(
                    model_id=settings.resolved_stt_model,
                    device=settings.STT_DEVICE,
                )
        except Exception as e:
            logger.warning(f"Failed to load primary STT model '{settings.STT_MODEL}': {e}. Falling back to 'base' on CUDA/CPU...")
            try:
                return FasterWhisperEngine(
                    model_size_or_path="base",
                    device=settings.STT_DEVICE,
                    compute_type="float16" if settings.STT_DEVICE == "cuda" else "int8",
                )
            except Exception as e2:
                logger.error(f"Failed to load fallback on CUDA: {e2}. Falling back to 'base' on CPU...")
                return FasterWhisperEngine(
                    model_size_or_path="base",
                    device="cpu",
                    compute_type="int8",
                )

    try:
        stt_engine = await loop.run_in_executor(None, _init)
        logger.info(f"STT Engine initialized successfully: {type(stt_engine).__name__}")
    except Exception as err:
        logger.error(f"Critical error loading STT engine: {err}")
    finally:
        stt_loading = False

@asynccontextmanager
async def lifespan(app: FastAPI):
    global piper_engine, f5_engine
    logger.info("Starting up NaoBot Voice-Service...")

    # Initialize TTS engines immediately (they are fast / lazy)
    piper_engine = PiperEngine()
    f5_engine = F5Engine()

    if os.getenv("SKIP_MODEL_LOAD") != "1":
        # Load STT model in background so HTTP server is ONLINE immediately
        asyncio.create_task(load_stt_model_background())

    yield
    logger.info("Shutting down Voice-Service...")

app = FastAPI(title="NaoBot Voice Service", lifespan=lifespan)

class TTSRequest(BaseModel):
    text: str
    engine: Optional[Literal["piper", "f5"]] = None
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
        "stt_ready": stt_engine is not None,
        "stt_status": "ready" if stt_engine else ("loading" if stt_loading else "not_loaded"),
        "stt_backend": type(stt_engine).__name__ if stt_engine else None,
        "tts_ready": piper_engine is not None,
        "vram": vram_info,
        "config": {
            "default_tts_engine": settings.TTS_ENGINE,
            "default_tts_voice": settings.TTS_VOICE,
            "default_stt_model": settings.STT_MODEL,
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
    if stt_engine is None:
        if stt_loading:
            raise HTTPException(status_code=503, detail="STT model is currently downloading / loading. Please wait a moment.")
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
    engine_name = (req.engine or settings.TTS_ENGINE).lower()
    if engine_name not in ("piper", "f5"):
        raise HTTPException(status_code=422, detail="Unsupported TTS engine")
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
