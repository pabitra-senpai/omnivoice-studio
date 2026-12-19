"""Single locked wrapper around the upstream OmniVoice engine.

Live mode imports ``omnivoice`` lazily so the rest of the backend (and the
entire MOCK experience) runs without torch. One model instance is loaded at
startup; all generation calls are serialized with a re-entrant lock.
"""

from __future__ import annotations

import gc
import logging
import os
import re
import threading
from typing import Any, Iterator

from .audio import available_formats, to_pcm16, tone_waveform
from .config import LANGUAGES, MODEL_ID, SAMPLE_RATE, SEED_MAX
from .prompts import PromptStore

logger = logging.getLogger("omnivoice_studio.engine")


class ModelNotLoadedError(RuntimeError):
    """Raised when generation is attempted before live weights are ready."""


def split_stream_segments(text: str, max_chars: int = 240) -> list[str]:
    """Split a script into ordered sentence/paragraph chunks for progressive TTS.

    This is *not* frame-level streaming: each segment is synthesized in full and
    sent as soon as it is decoded. The splitter is deterministic and language
    agnostic (Latin, CJK, Devanagari and other punctuation).
    """
    cleaned = re.sub(r"[ \t]+", " ", text.strip())
    if not cleaned:
        return []
    # Break after sentence punctuation or on any newline.
    raw_parts = re.split(r"(?<=[.!?。！？；;…।॥])\s+|\n+", cleaned)
    parts = [part.strip() for part in raw_parts if part and part.strip()]
    if not parts:
        return [cleaned[:max_chars]]

    segments: list[str] = []
    for part in parts:
        if len(part) > max_chars:
            segments.extend(_hard_split(part, max_chars))
        else:
            segments.append(part)
    return [segment for segment in segments if segment.strip()]


def _hard_split(part: str, max_chars: int) -> list[str]:
    chunks: list[str] = []
    remaining = part.strip()
    while len(remaining) > max_chars:
        window = remaining[:max_chars]
        # Prefer a natural boundary that does not cut inside [bracket] syntax.
        candidates = [
            window.rfind(sep) for sep in (", ", "，", "、", "; ", ": ", " ")
        ]
        cut = max(candidates)
        if cut < max_chars // 2 or _inside_bracket(window, cut):
            cut = max_chars
        chunks.append(remaining[:cut].strip())
        remaining = remaining[cut:].strip()
    if remaining:
        chunks.append(remaining)
    return chunks


def _inside_bracket(window: str, index: int) -> bool:
    return window.rfind("[") > window.rfind("]")


class Engine:
    """Own the live OmniVoice model plus its device/runtime metadata."""

    def __init__(self, mock: bool = False) -> None:
        self.mock = mock
        self.store: PromptStore | None = None
        self._model: Any = None
        self._lock = threading.RLock()
        self.error: str | None = None
        self.device = "mock" if mock else "cpu"
        self.dtype = "mock" if mock else "float32"
        self.asr_model = os.getenv("ASR_MODEL_NAME") or ""
        self.flashinfer = False
        self._sample_rate = SAMPLE_RATE

    # ------------------------------------------------------------------ load
    @property
    def loaded(self) -> bool:
        return self.mock or self._model is not None

    @property
    def sample_rate(self) -> int:
        return self._sample_rate

    @property
    def model_id(self) -> str:
        return os.getenv("OMNIVOICE_MODEL", MODEL_ID).strip() or MODEL_ID

    def configure(self, store: PromptStore) -> None:
        self.store = store

    def _resolve_device(self) -> str:
        import torch  # type: ignore[import-not-found]

        pref = (os.getenv("DEVICE", "auto") or "auto").strip().lower()
        if pref in ("", "auto"):
            if torch.cuda.is_available():
                return "cuda:0"
            mps = getattr(torch.backends, "mps", None)
            if mps is not None and mps.is_available():
                return "mps"
            return "cpu"
        if pref.startswith("cuda"):
            if not torch.cuda.is_available():
                raise RuntimeError("DEVICE=cuda requested, but CUDA is not available.")
            index = 0
            if ":" in pref:
                try:
                    index = int(pref.split(":", 1)[1])
                except ValueError:
                    index = 0
            if index >= torch.cuda.device_count():
                raise RuntimeError(f"DEVICE={pref} requested, but no such GPU is visible.")
            return f"cuda:{index}"
        if pref in ("cpu", "mps"):
            return pref
        raise RuntimeError(f"Unsupported DEVICE '{pref}'. Use auto, cpu, mps or cuda:N.")

    def _resolve_dtype(self, device: str) -> Any:
        import torch  # type: ignore[import-not-found]

        pref = (os.getenv("DTYPE", "auto") or "auto").strip().lower()
        options = {
            "fp16": torch.float16,
            "float16": torch.float16,
            "half": torch.float16,
            "bf16": torch.bfloat16,
            "bfloat16": torch.bfloat16,
            "fp32": torch.float32,
            "float32": torch.float32,
            "float": torch.float32,
        }
        if pref in ("", "auto"):
            dtype = torch.float32 if device == "cpu" or device == "mps" else torch.float16
        elif pref in options:
            dtype = options[pref]
        else:
            raise RuntimeError(f"Unsupported DTYPE '{pref}'. Use auto, fp16, bf16 or fp32.")
        if device == "cpu" and dtype != torch.float32:
            logger.warning("fp16/bf16 on CPU is unsupported by OmniVoice; using fp32.")
            dtype = torch.float32
        if device.startswith("cuda") and dtype == torch.bfloat16:
            checker = getattr(torch.cuda, "is_bf16_supported", None)
            if checker is not None and not checker():
                logger.warning("bf16 unsupported on this GPU; using fp16.")
                dtype = torch.float16
        return dtype

    def load(self) -> None:
        """Load weights once. Failures are recorded and reported via /health."""
        if self.mock:
            logger.warning("MOCK mode enabled — audio is a synthetic tone, never speech.")
            self.device = "mock"
            self.dtype = "mock"
            return
        try:
            import torch  # type: ignore[import-not-found]
            from omnivoice import OmniVoice  # type: ignore[import-not-found]

            device = self._resolve_device()
            dtype = self._resolve_dtype(device)
            extra: dict[str, Any] = {}
            if os.getenv("ASR_MODEL_NAME"):
                extra["asr_model_name"] = os.getenv("ASR_MODEL_NAME")
            if os.getenv("ASR_DEVICE"):
                extra["asr_device"] = os.getenv("ASR_DEVICE")
            logger.info("Loading %s on %s (%s)…", self.model_id, device, dtype)
            model = OmniVoice.from_pretrained(
                self.model_id, device_map=device, dtype=dtype, **extra
            )
            if os.getenv("ENABLE_FLASHINFER", "").strip().lower() in {"1", "true", "yes", "on"}:
                try:
                    from omnivoice.models.omnivoice_flashinfer import (  # type: ignore[import-not-found]
                        apply_flashinfer,
                    )

                    apply_flashinfer(model)
                    self.flashinfer = True
                    logger.info("FlashInfer kernels enabled.")
                except Exception as exc:  # noqa: BLE001 - optional acceleration
                    logger.warning("FlashInfer requested but unavailable: %s", exc)
            self._model = model
            self.device = (
                torch.cuda.get_device_name(0)
                if device.startswith("cuda") and torch.cuda.is_available()
                else "mps" if device == "mps" else "cpu"
            )
            self.dtype = str(dtype).replace("torch.", "")
            self._sample_rate = int(getattr(model, "sampling_rate", SAMPLE_RATE) or SAMPLE_RATE)
            logger.info("OmniVoice ready on %s (%s), %d Hz", self.device, self.dtype, self._sample_rate)
        except Exception as exc:  # noqa: BLE001 - degrade gracefully, never crash startup
            self.error = f"{type(exc).__name__}: {exc}"
            logger.exception("Could not load %s", self.model_id)

    def close(self) -> None:
        with self._lock:
            self._model = None
            if not self.mock:
                gc.collect()

    def _require_model(self) -> Any:
        if self._model is None:
            raise ModelNotLoadedError(
                self.error or "The OmniVoice model is still loading or failed to load."
            )
        return self._model

    # ----------------------------------------------------------- conditioning
    def create_live_prompt(self, wav_path: str, ref_text: str | None) -> object:
        """Create a genuine VoiceClonePrompt from a WAV file (live mode)."""
        model = self._require_model()
        with self._lock:
            # ref_text=None triggers Whisper auto-transcription inside upstream.
            return model.create_voice_clone_prompt(
                ref_audio=wav_path, ref_text=ref_text, preprocess_prompt=True
            )

    def validate_prompt_file(self, path: str) -> object:
        """Load an uploaded .pt with weights_only=True to verify it is portable."""
        from omnivoice import VoiceClonePrompt  # type: ignore[import-not-found]

        try:
            return VoiceClonePrompt.load(path)
        except Exception as exc:  # noqa: BLE001 - user-supplied file
            raise ValueError(f"Not a readable OmniVoice VoiceClonePrompt: {exc}") from exc

    def load_prompt_for_generation(self, prompt_id: str) -> object:
        if self.store is None:
            raise ModelNotLoadedError("Prompt store is not configured.")
        return self.store.load_prompt_object(prompt_id)

    def _base_kwargs(self, options: dict[str, Any]) -> dict[str, Any]:
        kwargs: dict[str, Any] = {
            "text": options["text"],
            "num_step": options["num_step"],
            "guidance_scale": options["guidance_scale"],
            "t_shift": options["t_shift"],
            "layer_penalty_factor": options["layer_penalty_factor"],
            "position_temperature": options["position_temperature"],
            "class_temperature": options["class_temperature"],
            "denoise": options["denoise"],
            "preprocess_prompt": options["preprocess_prompt"],
            "postprocess_output": options["postprocess_output"],
            "audio_chunk_duration": options["audio_chunk_duration"],
            "audio_chunk_threshold": options["audio_chunk_threshold"],
            "pad_duration": options["pad_duration"],
            "fade_duration": options["fade_duration"],
        }
        if options.get("language"):
            kwargs["language"] = options["language"]
        if options.get("speed") is not None:
            kwargs["speed"] = options["speed"]
        if options.get("duration") is not None:
            kwargs["duration"] = options["duration"]
        instruct = (options.get("instruct") or "").strip()
        if instruct:
            kwargs["instruct"] = instruct
        return kwargs

    def _apply_seed(self, seed: int | None) -> None:
        if seed is None or seed < 0 or seed > SEED_MAX:
            return
        try:
            import numpy as np  # type: ignore[import-not-found]
            import torch  # type: ignore[import-not-found]

            torch.manual_seed(seed)
            if torch.cuda.is_available():
                torch.cuda.manual_seed_all(seed)
            np.random.seed(seed % (2**32))
        except Exception:  # noqa: BLE001 - seeding is best effort
            logger.warning("Could not apply seed %s", seed)

    def _live_generate_once(self, options: dict[str, Any]) -> Any:
        model = self._require_model()
        kwargs = self._base_kwargs(options)
        if options["mode"] == "clone":
            kwargs["voice_clone_prompt"] = self.load_prompt_for_generation(options["prompt_id"])
        self._apply_seed(options.get("seed"))
        with self._lock:
            audios = model.generate(**kwargs)
        audio = audios[0] if isinstance(audios, (list, tuple)) else audios
        return audio

    # -------------------------------------------------------------- generation
    def generate(self, options: dict[str, Any]) -> Any:
        """Return one mono waveform (numpy array live, list[float] in mock)."""
        if self.mock:
            return self._mock_waveform(options)
        return self._live_generate_once(options)

    def _mock_waveform(self, options: dict[str, Any]) -> list[float]:
        text = options["text"]
        flavour = sum(ord(c) for c in (options.get("instruct") or "")) + (
            len(options.get("prompt_id") or "") * 7
        ) + {"clone": 3, "design": 5, "auto": 1}[options.get("mode", "auto")]
        duration = options.get("duration")
        if duration is None:
            seconds = min(8.0, max(1.2, len(text) / 15.0))
        else:
            seconds = min(float(duration), 12.0)  # keep mock responses small
        return tone_waveform(text, seconds, self._sample_rate, flavour)

    def to_pcm(self, audio: Any) -> bytes:
        """Convert an engine waveform (numpy, bytes or float list) to s16le PCM."""
        convert = getattr(audio, "astype", None)
        if convert is not None:
            return convert("<i2", copy=False).tobytes()
        if isinstance(audio, (bytes, bytearray)):
            return bytes(audio)
        return to_pcm16(audio)

    def stream_pcm(self, options: dict[str, Any]) -> Iterator[bytes]:
        """Yield progressive s16le mono PCM for each sentence chunk.

        OmniVoice is a diffusion language model and only returns audio after a
        full decode, so this is *sentence/chunk-level progressive* streaming:
        each segment plays as soon as it finishes. It is never frame-level.
        """
        segments = split_stream_segments(options["text"])
        if not segments:
            return
        for index, segment in enumerate(segments):
            piece = dict(options)
            piece["text"] = segment
            if piece.get("duration") is not None:
                # A fixed total duration cannot apply to every sentence.
                piece["duration"] = max(0.5, float(piece["duration"]) / len(segments))
            audio = self.generate(piece)
            pcm = self.to_pcm(audio)
            if not pcm:
                continue
            step = max(2, self._sample_rate // 4) * 2  # 250 ms slices
            for start in range(0, len(pcm), step):
                yield pcm[start : start + step]

    def normalize_text(self, text: str, language: str | None) -> str:
        """Run the upstream opt-in normalizer; MOCK is a clearly-labelled passthrough."""
        if self.mock:
            return text
        try:
            from omnivoice.utils.text import normalize_text as upstream_normalize
        except Exception as exc:  # noqa: BLE001
            raise RuntimeError(
                "install the optional text-normalization extras: pip install 'omnivoice[tn]'"
            ) from exc
        try:
            return str(upstream_normalize(text, language=language))
        except ImportError as exc:
            raise RuntimeError(
                "install the optional text-normalization extras: pip install 'omnivoice[tn]'"
            ) from exc

    def formats(self) -> list[str]:
        return available_formats()

    def language_info(self) -> list[dict[str, str]]:
        return LANGUAGES
