"""OpenAI-compatible speech + voices endpoints backed by OmniVoice.

`voice` may be:
- "auto" (default): auto voice; with `instructions`, switches to voice design
- "design": voice design, requires `instructions` / `instruct`
- a saved prompt id or saved prompt name: voice cloning
- "clone" + `prompt_id`: voice cloning
The familiar OpenAI voice aliases (alloy, nova, …) are accepted and mapped to
auto voice — they are NOT distinct OmniVoice personas.
"""

from __future__ import annotations

import base64
import json
from typing import Annotated, Any

from fastapi import APIRouter, File, Form, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel

from .audio import MEDIA_TYPES, encode_audio
from .cloning import register_reference
from .config import OUTPUT_FORMATS, SAMPLE_RATE, VERSION
from .protocol import (
    MOCK,
    ApiError,
    engine,
    model_payload,
    public_prompt,
    store,
    validate_generation,
    validate_language,
)
from .prompts import PromptError

router = APIRouter()

OPENAI_ALIASES = {
    "alloy", "ash", "ballad", "coral", "echo", "fable", "onyx", "nova",
    "sage", "shimmer", "verse", "marin", "cedar",
}


class SpeechRequest(BaseModel):
    """OpenAI speech shape plus the documented OmniVoice extensions."""

    model: str = "omnivoice"
    input: str
    voice: str = "auto"
    response_format: str = "mp3"
    stream_format: str = "audio"
    speed: float = 1.0
    instructions: str | None = None
    instruct: str | None = None
    prompt_id: str | None = None
    language: str | None = None
    lang: str | None = None
    # OmniVoice decoding controls (extensions, optional).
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
    duration: float | None = None
    seed: int | None = None


def resolve_prompt(reference: str) -> object | None:
    """Find a saved prompt by id first, then case-insensitive name."""
    if not reference:
        return None
    meta = store.get(reference)
    if meta is not None:
        return meta
    folded = reference.casefold()
    for item in store.list():
        if item.name.casefold() == folded:
            return item
    return None


def resolve_speech_route(request: SpeechRequest) -> tuple[str, dict[str, Any], str | None]:
    """Return (mode, extra payload fields, resolved alias note)."""
    supplied_instruct = (request.instructions or request.instruct or "").strip()
    voice = (request.voice or "auto").strip()
    alias_note: str | None = None

    if request.prompt_id:
        payload: dict[str, Any] = {"mode": "clone", "prompt_id": request.prompt_id}
        payload["instruct"] = supplied_instruct or None
        return "clone", payload, None

    if voice.casefold() == "design":
        return "design", {"mode": "design", "instruct": supplied_instruct}, None

    if voice.casefold() == "clone":
        raise ApiError(400, "missing_prompt", "voice='clone' needs prompt_id.", "Pass a saved prompt id or name as voice.")

    if voice.casefold() in ("", "auto"):
        if supplied_instruct:
            return "design", {"mode": "design", "instruct": supplied_instruct}, None
        return "auto", {"mode": "auto"}, None

    meta = resolve_prompt(voice)
    if meta is not None:
        payload = {"mode": "clone", "prompt_id": meta.id}  # type: ignore[attr-defined]
        if supplied_instruct:
            payload["instruct"] = supplied_instruct
        return "clone", payload, None

    if voice.casefold() in OPENAI_ALIASES:
        alias_note = f"{voice} -> auto"
        if supplied_instruct:
            return "design", {"mode": "design", "instruct": supplied_instruct}, alias_note
        return "auto", {"mode": "auto"}, alias_note

    raise ApiError(
        404,
        "unknown_voice",
        f"'{voice}' is not a saved voice prompt.",
        "Use voice='auto', voice='design' with instructions, or a prompt id/name from GET /v1/voices.",
    )


@router.get("/v1/models")
def models() -> dict[str, Any]:
    return {
        "object": "list",
        "data": [
            {
                "id": "omnivoice",
                "object": "model",
                "owned_by": "k2-fsa",
                "created": 0,
                "metadata": {"version": VERSION, "license": "weights CC-BY-NC; code Apache-2.0"},
            }
        ],
    }


@router.post("/v1/audio/speech")
def speech(request: SpeechRequest) -> Response:
    mode, route, alias_note = resolve_speech_route(request)
    text = (request.input or "").strip()
    if not text:
        raise ApiError(422, "empty_input", "'input' must not be empty.", "Provide the text to speak.")

    language = validate_language(request.language if request.language is not None else request.lang)
    fmt = (request.response_format or "mp3").strip().lower()
    if fmt == "opus":
        fmt = "ogg"
    if fmt not in OUTPUT_FORMATS:
        raise ApiError(
            400,
            "unsupported_format",
            f"Unknown response_format '{request.response_format}'.",
            f"Use one of: wav, pcm, mp3, flac, ogg, opus (installed formats: {', '.join(engine.formats())}).",
        )
    if request.stream_format not in ("audio", "sse"):
        raise ApiError(400, "invalid_request", "stream_format must be 'audio' or 'sse'.", "Use 'audio' or 'sse'.")

    payload: dict[str, Any] = {
        "text": text,
        "language": language,
        "response_format": fmt,
        "speed": request.speed,
        "normalize_text": request.normalize_text,
        "num_step": request.num_step,
        "guidance_scale": request.guidance_scale,
        "t_shift": request.t_shift,
        "layer_penalty_factor": request.layer_penalty_factor,
        "position_temperature": request.position_temperature,
        "class_temperature": request.class_temperature,
        "denoise": request.denoise,
        "preprocess_prompt": request.preprocess_prompt,
        "postprocess_output": request.postprocess_output,
        "audio_chunk_duration": request.audio_chunk_duration,
        "audio_chunk_threshold": request.audio_chunk_threshold,
        "pad_duration": request.pad_duration,
        "fade_duration": request.fade_duration,
        "duration": request.duration,
        "seed": request.seed,
        **route,
    }
    options = validate_generation(payload)
    waveform = engine.generate(options)
    pcm = engine.to_pcm(waveform)
    body = encode_audio(pcm, options["response_format"], engine.sample_rate)
    headers: dict[str, str] = {
        "X-OmniVoice-Mock": "1" if MOCK else "0",
        "X-OmniVoice-Mode": mode,
        "X-OmniVoice-Sample-Rate": str(engine.sample_rate),
        "X-OmniVoice-Format": options["response_format"],
        "X-OmniVoice-Seconds": f"{len(pcm) / 2 / engine.sample_rate:.3f}",
        "Cache-Control": "no-store",
    }
    if options["language"]:
        headers["X-OmniVoice-Language"] = options["language"]
    if alias_note:
        headers["X-OmniVoice-Voice-Alias"] = alias_note

    media = MEDIA_TYPES["ogg" if fmt == "ogg" else fmt]
    if request.stream_format == "sse":
        delta = json.dumps({"type": "speech.audio.delta", "audio": base64.b64encode(body).decode()})
        done = json.dumps({"type": "speech.audio.done"})
        headers["X-OmniVoice-Format"] = options["response_format"]
        return Response(
            f"data: {delta}\n\ndata: {done}\n\n",
            media_type="text/event-stream",
            headers=headers,
        )
    return Response(body, media_type=media, headers=headers)


@router.get("/v1/voices")
def list_voices() -> dict[str, Any]:
    items: list[dict[str, Any]] = [
        {"id": "auto", "object": "voice", "mode": "auto", "note": "Language-agnostic automatic voice"},
        {"id": "design", "object": "voice", "mode": "design", "note": "Use with instructions for voice design"},
    ]
    for meta in store.list():
        items.append(
            {
                "id": meta.id,
                "object": "voice",
                "name": meta.name,
                "mode": "clone",
                "language": meta.language,
                "transcript": meta.ref_text,
                "seconds": meta.duration,
                "mock": meta.mock,
                "meta": public_prompt(meta),
            }
        )
    return {"object": "list", "voices": items}


@router.post("/v1/voices", status_code=201)
async def add_voice(
    ref_audio: Annotated[UploadFile, File()],
    voice_id: Annotated[str | None, Form()] = None,
    name: Annotated[str | None, Form()] = None,
    ref_text: Annotated[str | None, Form()] = None,
    language: Annotated[str | None, Form()] = None,
    lang: Annotated[str | None, Form()] = None,
    consent: Annotated[bool, Form()] = False,
) -> dict[str, Any]:
    """OpenAI-style voice upload. Consent is mandatory; the prompt is persisted."""
    code = validate_language(language if language is not None else lang)
    default_name = (ref_audio.filename or "voice").rsplit("/", 1)[-1].rsplit(".", 1)[0]
    result = await register_reference(
        audio=ref_audio,
        name=voice_id or name or default_name,
        ref_text=ref_text,
        language=code,
        consent=consent,
        source="openai-api",
    )
    prompt = result["prompt"]
    return {
        "id": prompt["id"],
        "object": "voice",
        "name": prompt["name"],
        "mode": "clone",
        "language": prompt["language"],
        "registered": True,
        "mock": result["mock"],
    }


@router.delete("/v1/voices/{voice_ref}")
def delete_voice(voice_ref: str) -> dict[str, Any]:
    meta = resolve_prompt(voice_ref)
    if meta is None:
        raise ApiError(404, "voice_not_found", f"'{voice_ref}' is not a saved voice prompt.", "Call GET /v1/voices.")
    store.delete(meta.id)  # type: ignore[attr-defined]
    return {"id": meta.id, "deleted": True}  # type: ignore[attr-defined]
