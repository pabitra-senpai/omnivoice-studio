"""Persistent voice prompt library (OmniVoice ``VoiceClonePrompt`` files).

In live mode each prompt is stored as a genuine ``.pt`` file created by
``VoiceClonePrompt.save()``. MOCK mode keeps a small JSON stand-in so the
whole library workflow can be exercised without torch.
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
import uuid
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Optional

from .config import MAX_PROMPTS, REPO_ROOT, VOICE_NAME_MAX


class PromptError(Exception):
    def __init__(self, status: int, code: str, message: str, hint: str = "") -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.hint = hint


@dataclass
class PromptMeta:
    id: str
    name: str
    language: str | None
    ref_text: str
    duration: float
    created_at: float
    mock: bool
    source: str = "upload"
    instruct: str = ""

    def as_dict(self) -> dict[str, object]:
        return asdict(self)


NAME_RE = re.compile(rf"^[A-Za-z0-9][A-Za-z0-9 _-]{{0,{VOICE_NAME_MAX - 1}}}$")
ID_RE = re.compile(r"^[a-f0-9]{12}$")


def clean_name(raw: str) -> str:
    name = re.sub(r"\s+", " ", (raw or "").strip())
    if not name:
        return f"voice_{time.strftime('%H%M%S')}"
    if not NAME_RE.fullmatch(name) or name.endswith((" ", "_", "-")):
        raise PromptError(
            400,
            "invalid_prompt_name",
            "Names must be 1–32 letters, digits, spaces, '-' or '_' and start with a letter or digit.",
            "Try something like 'Studio Narrator' or 'narrator_01'.",
        )
    return name


class PromptStore:
    """Thread-safe file-backed prompt registry under PROMPT_DIR."""

    def __init__(self, root: Path | None = None) -> None:
        default = REPO_ROOT / "data" / "prompts"
        self.root = Path(os.getenv("PROMPT_DIR", str(default))).expanduser()
        self.root.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._cache: dict[str, object] = {}

    def _meta_path(self, prompt_id: str) -> Path:
        return self.root / f"{prompt_id}.json"

    def prompt_path(self, prompt_id: str) -> Path:
        return self.root / f"{prompt_id}.{'json' if self._is_mock(prompt_id) else 'pt'}"

    def _is_mock(self, prompt_id: str) -> bool:
        meta = self.get(prompt_id)
        return bool(meta and meta.mock)

    def _read_meta(self, path: Path) -> Optional[PromptMeta]:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            return PromptMeta(
                id=str(data["id"]),
                name=str(data["name"]),
                language=data.get("language"),
                ref_text=str(data.get("ref_text", "")),
                duration=float(data.get("duration", 0.0)),
                created_at=float(data.get("created_at", 0.0)),
                mock=bool(data.get("mock", False)),
                source=str(data.get("source", "upload")),
                instruct=str(data.get("instruct", "")),
            )
        except (OSError, ValueError, KeyError, TypeError):
            return None

    def list(self) -> list[PromptMeta]:
        with self._lock:
            items: list[PromptMeta] = []
            for path in self.root.glob("*.json"):
                if not ID_RE.fullmatch(path.stem):
                    continue
                meta = self._read_meta(path)
                if meta is not None:
                    items.append(meta)
            items.sort(key=lambda item: item.created_at, reverse=True)
            return items

    def get(self, prompt_id: str) -> Optional[PromptMeta]:
        if not ID_RE.fullmatch(prompt_id or ""):
            return None
        return self._read_meta(self._meta_path(prompt_id))

    def require(self, prompt_id: str) -> PromptMeta:
        meta = self.get(prompt_id)
        if meta is None:
            raise PromptError(
                404,
                "prompt_not_found",
                "That saved voice prompt does not exist on this server.",
                "Pick another voice or create a new reference clip.",
            )
        return meta

    def _ensure_name_free(self, name: str, ignore_id: str | None = None) -> None:
        folded = name.casefold()
        for item in self.list():
            if item.id != ignore_id and item.name.casefold() == folded:
                raise PromptError(
                    409,
                    "prompt_name_taken",
                    f"A saved voice named '{name}' already exists.",
                    "Choose a different name or delete the old prompt first.",
                )

    def _ensure_capacity(self) -> None:
        if len(self.list()) >= MAX_PROMPTS:
            raise PromptError(
                409,
                "prompt_limit_reached",
                f"The library is limited to {MAX_PROMPTS} saved prompts per session.",
                "Delete a prompt, or download its .pt file and import it in a later session.",
            )

    def validate_new_name(self, raw: str) -> str:
        name = clean_name(raw)
        with self._lock:
            self._ensure_capacity()
            self._ensure_name_free(name)
        return name

    def _write_meta(self, meta: PromptMeta) -> None:
        self._meta_path(meta.id).write_text(
            json.dumps(meta.as_dict(), ensure_ascii=False, indent=2), encoding="utf-8"
        )

    def create_mock(
        self,
        name: str,
        language: str | None,
        ref_text: str,
        duration: float,
        source: str = "upload",
        instruct: str = "",
    ) -> PromptMeta:
        with self._lock:
            name = self.validate_new_name(name)
            prompt_id = uuid.uuid4().hex[:12]
            meta = PromptMeta(
                id=prompt_id,
                name=name,
                language=language,
                ref_text=ref_text,
                duration=round(float(duration), 2),
                created_at=time.time(),
                mock=True,
                source=source,
                instruct=instruct.strip(),
            )
            # Human-readable mock stand-in; not a loadable torch checkpoint.
            (self.root / f"{prompt_id}.json").write_text(
                json.dumps(
                    {
                        "format": "omnivoice-studio-mock-prompt",
                        "note": "Synthetic placeholder from MOCK mode. Not a real voice.",
                        **meta.as_dict(),
                    },
                    ensure_ascii=False,
                    indent=2,
                ),
                encoding="utf-8",
            )
            return meta

    def create_live(self, name: str, prompt: object, language: str | None, duration: float,
                    source: str = "upload", instruct: str = "") -> PromptMeta:
        """Persist a genuine VoiceClonePrompt object returned by the engine."""
        with self._lock:
            name = self.validate_new_name(name)
            prompt_id = uuid.uuid4().hex[:12]
            target = self.root / f"{prompt_id}.pt"
            prompt.save(str(target))  # type: ignore[attr-defined]
            meta = PromptMeta(
                id=prompt_id,
                name=name,
                language=language,
                ref_text=str(getattr(prompt, "ref_text", "")),
                duration=round(float(duration), 2),
                created_at=time.time(),
                mock=False,
                source=source,
                instruct=instruct.strip(),
            )
            self._write_meta(meta)
            return meta

    def save_imported(self, name: str, raw_bytes: bytes, language: str | None,
                      duration: float, ref_text: str, mock: bool, source: str = "import") -> PromptMeta:
        """Store already-validated .pt bytes (live mode) under a fresh id."""
        with self._lock:
            name = self.validate_new_name(name)
            prompt_id = uuid.uuid4().hex[:12]
            suffix = "json" if mock else "pt"
            (self.root / f"{prompt_id}.{suffix}").write_bytes(raw_bytes)
            meta = PromptMeta(
                id=prompt_id,
                name=name,
                language=language,
                ref_text=ref_text,
                duration=round(float(duration), 2),
                created_at=time.time(),
                mock=mock,
                source=source,
            )
            self._write_meta(meta)
            return meta

    def delete(self, prompt_id: str) -> bool:
        with self._lock:
            meta = self.get(prompt_id)
            if meta is None:
                return False
            self._cache.pop(prompt_id, None)
            for path in (self._meta_path(prompt_id), self.root / f"{prompt_id}.{'json' if meta.mock else 'pt'}"):
                path.unlink(missing_ok=True)
            return True

    def load_prompt_object(self, prompt_id: str) -> object:
        """Return the live VoiceClonePrompt for generation (live mode only)."""
        meta = self.require(prompt_id)
        with self._lock:
            cached = self._cache.get(prompt_id)
            if cached is not None:
                return cached
            from omnivoice import VoiceClonePrompt  # type: ignore[import-not-found]

            path = self.root / f"{prompt_id}.pt"
            if not path.exists():
                raise PromptError(
                    410,
                    "prompt_file_missing",
                    "The saved .pt file for this voice is missing.",
                    "Delete the entry and import the original .pt file again.",
                )
            prompt = VoiceClonePrompt.load(str(path))
            self._cache[prompt_id] = prompt
            return prompt
