"""Reference-clip onboarding shared by /clone, /prompts/import and /v1/voices."""

from __future__ import annotations

import tempfile
from pathlib import Path
from typing import Any

from fastapi import UploadFile

from .audio import audio_duration
from .config import MAX_AUDIO_BYTES, MAX_PROMPT_BYTES, MAX_REF_SECONDS, MIN_REF_SECONDS
from .protocol import ApiError, MOCK, engine, store
from .prompts import PromptError

MOCK_TRANSCRIPT = "Mock auto-transcript (MOCK mode does not run Whisper)."


def _translate(exc: PromptError) -> ApiError:
    return ApiError(exc.status, exc.code, exc.message, exc.hint)


async def register_reference(
    *,
    audio: UploadFile,
    name: str,
    ref_text: str | None,
    language: str | None,
    consent: bool,
    source: str = "upload",
) -> dict[str, Any]:
    """Validate a 3–10 s WAV clip and save it as a reusable voice prompt."""
    if not consent:
        raise ApiError(
            403,
            "consent_required",
            "Confirm that you own this voice or have explicit permission to clone it.",
            "Tick the consent box before creating a voice prompt.",
        )
    try:
        clean_name = store.validate_new_name(name)
    except PromptError as exc:
        raise _translate(exc) from exc

    transcript = (ref_text or "").strip()
    if len(transcript) > 1000:
        raise ApiError(400, "transcript_too_long", "The reference transcript is longer than 1000 characters.", "Reference clips should be 3–10 seconds.")

    data = await audio.read()
    if not data:
        raise ApiError(400, "empty_audio", "The uploaded audio file is empty.", "Upload or record a 3–10 second WAV clip.")
    if len(data) > MAX_AUDIO_BYTES:
        raise ApiError(
            413,
            "audio_too_large",
            "The reference audio is too large.",
            f"Keep the clip under {MAX_AUDIO_BYTES // (1024 * 1024)} MB (3–10 seconds is plenty).",
        )
    try:
        duration = audio_duration(data)
    except ValueError as exc:
        raise ApiError(400, "invalid_audio", str(exc), "The browser converts uploads to WAV, or record a fresh clip.") from exc
    if not MIN_REF_SECONDS <= duration <= MAX_REF_SECONDS:
        raise ApiError(
            400,
            "invalid_duration",
            f"Reference audio is {duration:.1f}s; it must be between 3 and 10 seconds.",
            "Record a clean, single-speaker clip between 3 and 10 seconds.",
        )

    if MOCK:
        meta = store.create_mock(
            clean_name,
            language,
            transcript or MOCK_TRANSCRIPT,
            duration,
            source=source,
        )
        return {"prompt": meta.as_dict(), "registered": True, "mock": True}

    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as handle:
            handle.write(data)
            tmp_path = Path(handle.name)
        # ref_text=None tells upstream OmniVoice to auto-transcribe with Whisper.
        prompt = engine.create_live_prompt(str(tmp_path), transcript or None)
        try:
            meta = store.create_live(
                clean_name,
                prompt,
                language,
                duration,
                source=source,
            )
        except PromptError as exc:
            raise _translate(exc) from exc
        return {"prompt": meta.as_dict(), "registered": True, "mock": False}
    except ApiError:
        raise
    except Exception as exc:  # noqa: BLE001 - model/ASR failure must be a clean error
        raise ApiError(
            500,
            "reference_processing_failed",
            f"Could not turn the reference clip into a voice prompt: {type(exc).__name__}: {exc}",
            "Check the notebook log (Whisper ASR may still be downloading) and try again.",
        ) from exc
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)


async def import_prompt_file(
    *,
    file: UploadFile,
    name: str,
    consent: bool,
) -> dict[str, Any]:
    """Validate and store a portable .pt VoiceClonePrompt uploaded by the user."""
    if not consent:
        raise ApiError(
            403,
            "consent_required",
            "Confirm that you have permission to use this voice prompt.",
            "Tick the consent box before importing a .pt file.",
        )
    raw = await file.read()
    if not raw:
        raise ApiError(400, "empty_file", "The uploaded prompt file is empty.", "Choose a .pt saved from this studio or OmniVoice.")
    if len(raw) > MAX_PROMPT_BYTES:
        raise ApiError(413, "file_too_large", "The prompt file is larger than 25 MB.", "Export it directly with VoiceClonePrompt.save().")

    display_name = name.strip() or Path(file.filename or "Imported voice").stem.replace("_", " ")[:32]
    try:
        clean_name = store.validate_new_name(display_name)
    except PromptError as exc:
        raise _translate(exc) from exc

    if MOCK:
        meta = store.save_imported(
            clean_name, raw, None, 0.0, "", mock=True, source="import"
        )
        return {"prompt": meta.as_dict(), "registered": True, "mock": True}

    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".pt", delete=False) as handle:
            handle.write(raw)
            tmp_path = Path(handle.name)
        prompt = engine.validate_prompt_file(str(tmp_path))
        ref_text = str(getattr(prompt, "ref_text", "") or "")
        try:
            meta = store.save_imported(
                clean_name, raw, None, 0.0, ref_text, mock=False, source="import"
            )
        except PromptError as exc:
            raise _translate(exc) from exc
        return {"prompt": meta.as_dict(), "registered": True, "mock": False}
    except ApiError:
        raise
    except ValueError as exc:
        raise ApiError(400, "invalid_prompt_file", str(exc), "Upload a .pt created by VoiceClonePrompt.save().") from exc
    except Exception as exc:  # noqa: BLE001
        raise ApiError(400, "invalid_prompt_file", f"Could not read the prompt file: {type(exc).__name__}: {exc}", "Upload a .pt created by VoiceClonePrompt.save().") from exc
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
