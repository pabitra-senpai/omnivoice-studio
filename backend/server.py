"""FastAPI service exposing OmniVoice's full inference surface.

Run from the repository root:
    python -m uvicorn backend.server:app --host 0.0.0.0 --port 8000

Set MOCK=1 for a clearly-labelled synthetic server with no model or GPU.
"""

from __future__ import annotations

import io
import json
import logging
import re
import zipfile
from contextlib import asynccontextmanager
from typing import Annotated, Any, Iterator

from fastapi import Depends, FastAPI, File, Form, Header, Request, UploadFile, WebSocket
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from fastapi.routing import APIRouter
from pydantic import BaseModel

from .audio import MEDIA_TYPES, encode_audio
from .cloning import import_prompt_file, register_reference
from .config import (
    CAPABILITIES,
    DEFAULTS,
    DESIGN_CATEGORIES,
    LANGUAGES,
    MAX_BATCH_ITEMS,
    MAX_TEXT_CHARS,
    NONVERBAL_TAGS,
    RANGES,
    SAMPLE_RATE,
    VERSION,
    VOICE_NAME_MAX,
    OUTPUT_FORMATS,
)
from .engine import ModelNotLoadedError
from .openai_api import router as openai_router
from .prompts import PromptError
from .protocol import (
    ALLOWED_ORIGINS,
    API_KEY,
    MOCK,
    ApiError,
    engine,
    prepare_text,
    model_payload,
    public_prompt,
    store,
    validate_generation,
    validate_language,
)
from .ws import stream_socket

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("omnivoice_studio.server")

router = APIRouter()


class TTSRequest(BaseModel):
    """Everything OmniVoice's generate() exposes, with clean names."""

    text: str
    mode: str = "auto"
    language: str | None = None
    instruct: str | None = None
    prompt_id: str | None = None
    normalize_text: bool = False
    num_step: int = 32
    guidance_scale: float = 2.0
    t_shift: float = 0.1
    layer_penalty_factor: float = 5.0
    position_temperature: float = 5.0
    class_temperature: float = 0.0
    denoise: bool = True
    preprocess_prompt: bool = True
    postprocess_output: bool = True
    audio_chunk_duration: float = 15.0
    audio_chunk_threshold: float = 30.0
    pad_duration: float = 0.1
    fade_duration: float = 0.1
    speed: float | None = None
    duration: float | None = None
    seed: int | None = None
    response_format: str = "wav"


class BatchItem(TTSRequest):
    id: str | None = None


class BatchRequest(BaseModel):
    items: list[BatchItem]


class NormalizeRequest(BaseModel):
    text: str
    language: str | None = None
    lang: str | None = None


def require_api_key(x_api_key: Annotated[str | None, Header()] = None) -> None:
    """Optional shared-secret check. Off unless API_KEY is set on the server."""
    if API_KEY and x_api_key != API_KEY:
        raise ApiError(
            401,
            "unauthorized",
            "Invalid or missing API key.",
            "Send the configured key in the X-API-Key header (Connection → API key).",
        )


@asynccontextmanager
async def lifespan(_: FastAPI) -> Iterator[None]:
    store.root.mkdir(parents=True, exist_ok=True)
    engine.load()
    yield
    engine.close()


app = FastAPI(
    title="OmniVoice Studio API",
    description=(
        "Self-hosted API for k2-fsa/OmniVoice inference: voice cloning prompts, "
        "voice design, auto voice, progressive streaming, batch and OpenAI-compatible speech. "
        "OmniVoice code is Apache-2.0; model weights are CC-BY-NC (non-commercial)."
    ),
    version=VERSION,
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(ApiError)
async def api_error_handler(_: Request, exc: ApiError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status,
        content={"error": {"code": exc.code, "message": exc.message, "hint": exc.hint}},
    )


@app.exception_handler(PromptError)
async def prompt_error_handler(_: Request, exc: PromptError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status,
        content={"error": {"code": exc.code, "message": exc.message, "hint": exc.hint}},
    )


@app.exception_handler(ModelNotLoadedError)
async def model_error_handler(_: Request, exc: ModelNotLoadedError) -> JSONResponse:
    return JSONResponse(
        status_code=503,
        content={
            "error": {
                "code": "model_not_ready",
                "message": str(exc),
                "hint": "Wait for /health to report ok, then check the notebook log.",
            }
        },
    )


@app.exception_handler(RequestValidationError)
async def validation_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    first = exc.errors()[0] if exc.errors() else {}
    location = ".".join(str(part) for part in first.get("loc", [])[1:]) or "body"
    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "invalid_request",
                "message": f"Invalid '{location}': {first.get('msg', 'check the value')}.",
                "hint": "See the request format at /docs.",
            }
        },
    )


@app.exception_handler(Exception)
async def unexpected_handler(request: Request, exc: Exception) -> JSONResponse:
    logger.exception("Unhandled error on %s", request.url.path)
    return JSONResponse(
        status_code=500,
        content={
            "error": {
                "code": "internal_error",
                "message": "Something went wrong on the server.",
                "hint": "Read the notebook log, then retry or restart the runtime.",
            }
        },
    )


# --------------------------------------------------------------------------- #
# Metadata / readiness
# --------------------------------------------------------------------------- #
@router.get("/")
def root() -> dict[str, object]:
    return {
        "name": "OmniVoice Studio API",
        "version": VERSION,
        "docs": "/docs",
        "health": "/health",
        "model": engine.model_id,
    }


@router.get("/health")
def health() -> JSONResponse:
    ready = engine.loaded
    payload: dict[str, Any] = {
        "status": "ok" if ready else "degraded",
        "model_loaded": ready,
        "device": engine.device,
        "dtype": engine.dtype,
        "mode": "mock" if MOCK else "live",
        "model": engine.model_id,
        "sample_rate": engine.sample_rate,
        "version": VERSION,
        "formats": engine.formats(),
        "capabilities": CAPABILITIES,
        "languages_count": len(LANGUAGES),
        "prompts_count": len(store.list()),
        "asr_model": engine.asr_model or ("whisper auto (not loaded until needed)" if not MOCK else "not used in mock"),
        "flashinfer": engine.flashinfer,
        "limits": {
            "max_text_chars": MAX_TEXT_CHARS,
            "max_batch_items": MAX_BATCH_ITEMS,
            "min_ref_seconds": 3,
            "max_ref_seconds": 10,
            "max_audio_mb": 12,
        },
    }
    if engine.error:
        payload["detail"] = engine.error
    return JSONResponse(status_code=200 if ready else 503, content=payload)


@router.get("/languages")
def languages() -> dict[str, object]:
    return {"languages": LANGUAGES, "count": len(LANGUAGES)}


@router.get("/design-options")
def design_options() -> dict[str, object]:
    return {
        "categories": DESIGN_CATEGORIES,
        "nonverbal_tags": NONVERBAL_TAGS,
        "defaults": DEFAULTS,
        "ranges": RANGES,
        "formats": engine.formats(),
        "streaming": {"mode": "sentence-progressive", "frame_level": False},
        "sample_rate": engine.sample_rate,
    }


# --------------------------------------------------------------------------- #
# Saved voice prompts
# --------------------------------------------------------------------------- #
@router.get("/prompts")
def prompts() -> dict[str, object]:
    return {
        "prompts": [public_prompt(item) for item in store.list()],
        "count": len(store.list()),
        "mock": MOCK,
        "note": (
            "MOCK prompts are placeholders and cannot be loaded as real voices."
            if MOCK
            else "Prompts live on this notebook's disk. Download .pt files to keep them across sessions."
        ),
    }


@router.post("/clone")
async def clone(
    audio: Annotated[UploadFile, File()],
    name: Annotated[str | None, Form()] = None,
    ref_text: Annotated[str | None, Form()] = None,
    language: Annotated[str | None, Form()] = None,
    lang: Annotated[str | None, Form()] = None,
    consent: Annotated[bool, Form()] = False,
) -> dict[str, object]:
    """Create a reusable voice prompt from a 3–10 s reference WAV.

    ``ref_text`` is optional: omit it and Whisper transcribes the clip in live
    mode. ``language`` is optional metadata for the library.
    """
    code = validate_language(language if language is not None else lang)
    return await register_reference(
        audio=audio,
        name=name or "",
        ref_text=ref_text,
        language=code,
        consent=consent,
    )


@router.post("/prompts/import", status_code=201)
async def import_prompt(
    file: Annotated[UploadFile, File()],
    name: Annotated[str, Form()] = "",
    consent: Annotated[bool, Form()] = False,
) -> dict[str, object]:
    return await import_prompt_file(file=file, name=name, consent=consent)


@router.get("/prompts/{prompt_id}/download")
def download_prompt(prompt_id: str) -> Response:
    meta = store.require(prompt_id)
    filename = re.sub(r"[^A-Za-z0-9._-]+", "_", meta.name).strip("._") or "voice"
    if meta.mock:
        body = (store.root / f"{prompt_id}.json").read_bytes()
        headers = {
            "Content-Disposition": f'attachment; filename="{filename}.mock.json"',
            "X-OmniVoice-Mock": "1",
        }
        return Response(body, media_type="application/json", headers=headers)
    path = store.root / f"{prompt_id}.pt"
    if not path.exists():
        raise ApiError(410, "prompt_file_missing", "The .pt file for this prompt is missing.", "Delete the entry and import a backup.")
    return Response(
        path.read_bytes(),
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}.pt"',
            "X-OmniVoice-Mock": "0",
        },
    )


@router.delete("/prompts/{prompt_id}")
def delete_prompt(prompt_id: str) -> dict[str, object]:
    if not store.delete(prompt_id):
        raise ApiError(404, "prompt_not_found", "That saved voice prompt does not exist.", "Refresh the voices list.")
    return {"id": prompt_id, "deleted": True}


# --------------------------------------------------------------------------- #
# Text normalization, synthesis and streaming
# --------------------------------------------------------------------------- #
@router.post("/normalize")
def normalize(request: NormalizeRequest) -> dict[str, object]:
    """Preview the upstream opt-in normalizer (numbers, dates, currency)."""
    text = (request.text or "").strip()
    if not text:
        raise ApiError(422, "empty_text", "Nothing to normalize.", "Type a sentence first.")
    if len(text) > MAX_TEXT_CHARS:
        raise ApiError(422, "text_too_long", f"Text exceeds {MAX_TEXT_CHARS} characters.", "Shorten the preview.")
    language = validate_language(request.language if request.language is not None else request.lang)
    return {
        "text": text,
        "language": language,
        "normalized": prepare_text(text, language),
        "mock": MOCK,
    }


def _filename(options: dict[str, Any], ext: str) -> str:
    mode = options["mode"]
    return f"omnivoice-{mode}.{ext}"


@router.post("/tts")
def tts(request: TTSRequest) -> Response:
    """Synthesize speech in WAV, PCM, MP3, FLAC or OGG (when installed)."""
    options = validate_generation(model_payload(request))
    waveform = engine.generate(options)
    pcm = engine.to_pcm(waveform)
    fmt = options["response_format"]
    body = encode_audio(pcm, fmt, engine.sample_rate)
    headers = {
        "Content-Disposition": f'inline; filename="{_filename(options, fmt)}"',
        "X-OmniVoice-Mock": "1" if MOCK else "0",
        "X-OmniVoice-Mode": options["mode"],
        "X-OmniVoice-Sample-Rate": str(engine.sample_rate),
        "X-OmniVoice-Format": fmt,
        "X-OmniVoice-Seconds": f"{len(pcm) / 2 / engine.sample_rate:.3f}",
        "Cache-Control": "no-store",
    }
    if options["language"]:
        headers["X-OmniVoice-Language"] = options["language"]
    return Response(body, media_type=MEDIA_TYPES[fmt], headers=headers)


@router.post("/tts/stream")
def tts_stream(request: TTSRequest) -> StreamingResponse:
    """Progressive s16le mono PCM, sent after each sentence/chunk is decoded.

    OmniVoice is not a frame-streaming codec. ``X-OmniVoice-Stream-Mode`` is
    ``sentence-progressive`` so clients can label it honestly.
    """
    options = validate_generation(model_payload(request))
    if not engine.loaded:
        raise ApiError(503, "model_not_ready", "The model is not ready yet.", "Check /health.")

    def chunks() -> Iterator[bytes]:
        try:
            yield from engine.stream_pcm(options)
        except Exception as exc:  # noqa: BLE001 - headers are already sent
            logger.exception("Progressive stream failed: %s", exc)

    return StreamingResponse(
        chunks(),
        media_type="audio/pcm",
        headers={
            "X-Sample-Rate": str(engine.sample_rate),
            "X-Channels": "1",
            "X-Sample-Width": "2",
            "X-OmniVoice-Mock": "1" if MOCK else "0",
            "X-OmniVoice-Stream-Mode": "sentence-progressive",
            "X-OmniVoice-Mode": options["mode"],
            "Cache-Control": "no-store",
        },
    )


def _safe_item_id(raw: str | None, index: int, used: set[str]) -> str:
    stem = re.sub(r"[^A-Za-z0-9._-]+", "_", (raw or "").strip()).strip("._")[:64]
    stem = stem or f"item_{index + 1:03d}"
    candidate = stem
    counter = 2
    while candidate.casefold() in used:
        candidate = f"{stem}_{counter}"
        counter += 1
    used.add(candidate.casefold())
    return candidate


@router.post("/tts/batch")
def tts_batch(request: BatchRequest) -> Response:
    """Generate up to 16 rows and return a ZIP of audio files + manifest.json."""
    if not request.items:
        raise ApiError(400, "empty_batch", "The batch has no items.", "Add at least one JSONL row or upload a file.")
    if len(request.items) > MAX_BATCH_ITEMS:
        raise ApiError(
            400,
            "batch_too_large",
            f"The batch has {len(request.items)} items; the limit is {MAX_BATCH_ITEMS} per request.",
            "Split the batch into smaller runs on the free GPU.",
        )

    prepared: list[tuple[str, dict[str, Any], BatchItem]] = []
    for index, item in enumerate(request.items):
        try:
            options = validate_generation(model_payload(item))
        except ApiError as exc:
            raise ApiError(exc.status, exc.code, f"Row {index + 1}: {exc.message}", exc.hint or "Fix that row and run the batch again.") from exc
        prepared.append((f"row_{index + 1}", options, item))

    used: set[str] = set()
    manifest: list[dict[str, Any]] = []
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_STORED) as archive:
        for order, (_fallback, options, item) in enumerate(prepared):
            waveform = engine.generate(options)
            pcm = engine.to_pcm(waveform)
            fmt = options["response_format"]
            body = encode_audio(pcm, fmt, engine.sample_rate)
            stem = _safe_item_id(item.id, order, used)
            filename = f"{stem}.{fmt}"
            archive.writestr(filename, body)
            manifest.append(
                {
                    "id": stem,
                    "file": filename,
                    "mode": options["mode"],
                    "language": options["language"],
                    "text": options["text"],
                    "prompt_id": options["prompt_id"],
                    "format": fmt,
                    "seconds": round(len(pcm) / 2 / engine.sample_rate, 3),
                    "mock": MOCK,
                }
            )
        archive.writestr(
            "manifest.json",
            json.dumps({"model": engine.model_id, "mock": MOCK, "items": manifest}, ensure_ascii=False, indent=2),
        )

    return Response(
        buffer.getvalue(),
        media_type="application/zip",
        headers={
            "Content-Disposition": 'attachment; filename="omnivoice-batch.zip"',
            "X-OmniVoice-Mock": "1" if MOCK else "0",
            "Cache-Control": "no-store",
        },
    )


app.include_router(router, dependencies=[Depends(require_api_key)])
app.include_router(openai_router, dependencies=[Depends(require_api_key)])


@app.websocket("/v1/tts/stream")
async def websocket_stream(websocket: WebSocket) -> None:
    """Low-latency sentence-progressive streaming with cancellation and ping/pong."""
    if API_KEY and websocket.headers.get("x-api-key") != API_KEY:
        await websocket.close(code=4401)
        return
    await stream_socket(websocket)
