"""Shared backend state and request validation for every API surface."""

from __future__ import annotations

import os
from typing import Any

from .config import (
    DEFAULTS,
    LANGUAGE_CODES_BY_NAME,
    LANGUAGE_NAMES,
    MAX_TEXT_CHARS,
    OUTPUT_FORMATS,
    RANGES,
    SEED_MAX,
)
from .engine import Engine
from .prompts import PromptError, PromptStore


def _flag(name: str, default: str = "") -> bool:
    return os.getenv(name, default).strip().lower() in {"1", "true", "yes", "on"}


MOCK = _flag("MOCK")
API_KEY = os.getenv("API_KEY") or None
_origins = os.getenv("ALLOWED_ORIGINS", "*").strip()
ALLOWED_ORIGINS = [item.strip() for item in _origins.split(",") if item.strip()] or ["*"]
ASR_MODEL_NAME = os.getenv("ASR_MODEL_NAME", "").strip()

store = PromptStore()
engine = Engine(mock=MOCK)
engine.configure(store)


class ApiError(Exception):
    """A safe, client-facing error with a code, message and optional hint."""

    def __init__(self, status: int, code: str, message: str, hint: str = "") -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.hint = hint


def _require_number(key: str, value: Any, *, integer: bool = False) -> int | float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ApiError(400, "invalid_parameter", f"'{key}' must be a number.", "Check the value.")
    if integer and (not isinstance(value, int) and not float(value).is_integer()):
        raise ApiError(400, "invalid_parameter", f"'{key}' must be a whole number.", "Check the value.")
    if not isinstance(value, (int, float)):
        raise ApiError(400, "invalid_parameter", f"'{key}' must be a number.", "Check the value.")
    number = float(value)
    low, high = RANGES[key]
    if not (low <= number <= high):
        raise ApiError(
            400,
            "invalid_parameter",
            f"'{key}' must be between {low:g} and {high:g} (received {number:g}).",
            "Open the generation settings and adjust the value.",
        )
    return int(number) if integer else number


def validate_language(raw: Any, *, required: bool = False) -> str | None:
    """Normalize a language code or full name from the official 646-language roster."""
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        if required:
            raise ApiError(400, "missing_language", "A language code is required.", "Pick one from GET /languages.")
        return None
    if not isinstance(raw, str):
        raise ApiError(400, "invalid_language", "'language' must be a string.", "Use an ISO-style code such as 'en'.")
    value = raw.strip()
    if value in LANGUAGE_NAMES:
        return value
    lowered = value.casefold()
    if lowered in LANGUAGE_CODES_BY_NAME:
        return LANGUAGE_CODES_BY_NAME[lowered]
    raise ApiError(
        400,
        "unsupported_language",
        f"'{value}' is not in the official OmniVoice language list.",
        "Call GET /languages or leave language empty for language-agnostic mode.",
    )


def validate_prompt_id(raw: Any) -> str:
    if not isinstance(raw, str) or not raw.strip():
        raise ApiError(400, "missing_prompt", "Clone mode needs a saved voice prompt id.", "Record or import a reference clip first.")
    try:
        store.require(raw.strip())
    except PromptError as exc:
        raise ApiError(exc.status, exc.code, exc.message, exc.hint) from exc
    return raw.strip()


def validate_generation(payload: dict[str, Any]) -> dict[str, Any]:
    """Validate and normalize one generation request into engine options.

    Raises ApiError (never a raw ValueError) so every surface returns the same
    clean JSON error shape.
    """
    raw_text = payload.get("text")
    if not isinstance(raw_text, str) or not raw_text.strip():
        raise ApiError(422, "empty_text", "The text to speak is empty.", "Write or paste a sentence first.")
    text = raw_text.strip()
    if len(text) > MAX_TEXT_CHARS:
        raise ApiError(
            422,
            "text_too_long",
            f"Text is {len(text)} characters; the limit is {MAX_TEXT_CHARS}.",
            "Split it into multiple takes or use the Batch tab with shorter rows.",
        )

    mode = payload.get("mode") or "auto"
    if mode not in ("clone", "design", "auto"):
        raise ApiError(400, "invalid_mode", "'mode' must be 'clone', 'design' or 'auto'.", "Pick a mode tab in the studio.")

    language = validate_language(payload.get("language"), required=False)

    instruct_raw = payload.get("instruct")
    if instruct_raw is not None and not isinstance(instruct_raw, str):
        raise ApiError(400, "invalid_instruct", "'instruct' must be a string.", "Describe the voice in plain words.")
    instruct = (instruct_raw or "").strip()
    if len(instruct) > 500:
        raise ApiError(400, "invalid_instruct", "'instruct' must be 500 characters or fewer.", "Short attribute phrases work best.")

    prompt_id: str | None = None
    if mode == "clone":
        prompt_id = validate_prompt_id(payload.get("prompt_id"))
    elif mode == "design":
        if not instruct:
            raise ApiError(
                400,
                "missing_instruct",
                "Voice Design needs an instruction such as 'female, young adult, british accent'.",
                "Use the builder chips or type your own description.",
            )
    else:  # auto
        instruct = ""

    options: dict[str, Any] = {
        "mode": mode,
        "text": text,
        "language": language,
        "instruct": instruct or None,
        "prompt_id": prompt_id,
    }

    integer_keys = {"num_step"}
    for key, default in DEFAULTS.items():
        if key in (
            "normalize_text",
            "speed",
            "duration",
            "seed",
            "denoise",
            "preprocess_prompt",
            "postprocess_output",
        ):
            continue
        value = payload.get(key, default)
        if value is None:
            value = default
        if isinstance(value, bool) and key not in ("denoise", "preprocess_prompt", "postprocess_output"):
            raise ApiError(400, "invalid_parameter", f"'{key}' must be a number.", "Check the value.")
        options[key] = _require_number(key, value, integer=key in integer_keys)

    for flag in ("denoise", "preprocess_prompt", "postprocess_output", "normalize_text"):
        value = payload.get(flag, DEFAULTS[flag])
        if not isinstance(value, bool):
            raise ApiError(400, "invalid_parameter", f"'{flag}' must be true or false.", "Check the toggle.")
        options[flag] = value

    speed = payload.get("speed")
    options["speed"] = None if speed is None else float(_require_number("speed", speed))

    duration = payload.get("duration")
    options["duration"] = None if duration is None else float(_require_number("duration", duration))

    seed = payload.get("seed")
    if seed is not None and seed != "":
        if isinstance(seed, bool) or not isinstance(seed, int) or not 0 <= seed <= SEED_MAX:
            raise ApiError(400, "invalid_parameter", f"'seed' must be an integer in 0..{SEED_MAX}, or null.", "Leave it blank for a random take.")
        options["seed"] = seed
    else:
        options["seed"] = None

    fmt = str(payload.get("response_format") or "wav").lower()
    if fmt not in OUTPUT_FORMATS:
        raise ApiError(400, "unsupported_format", f"Unknown response_format '{fmt}'.", f"Use one of: {', '.join(OUTPUT_FORMATS)}.")
    usable = engine.formats()
    if fmt not in usable:
        raise ApiError(
            400,
            "unsupported_format",
            f"'{fmt}' encoding is not installed on this server.",
            f"Available here: {', '.join(usable)}. WAV and PCM always work.",
        )
    options["response_format"] = fmt

    if options["normalize_text"]:
        options["text"] = prepare_text(options["text"], language)
    return options


def prepare_text(text: str, language: str | None) -> str:
    """Run the upstream opt-in text normalizer and translate failures cleanly."""
    try:
        return engine.normalize_text(text, language)
    except Exception as exc:  # noqa: BLE001 - normalization is optional
        raise ApiError(
            400,
            "normalization_unavailable",
            f"Text normalization failed: {exc}",
            "Turn off Normalize text, or install the notebook's 'omnivoice[tn]' step.",
        ) from exc


def public_prompt(meta: Any) -> dict[str, Any]:
    data = meta.as_dict()
    return data


def model_payload(model: Any) -> dict[str, Any]:
    """Dump a Pydantic request model on both v1 (local Termux) and v2 (notebooks)."""
    dump = getattr(model, "model_dump", None)
    return dump() if callable(dump) else model.dict()
