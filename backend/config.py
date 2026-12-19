"""Verified, static configuration for the OmniVoice Studio backend.

Sources (read 2026-12-19):
- https://github.com/k2-fsa/OmniVoice (code Apache-2.0)
- https://huggingface.co/k2-fsa/OmniVoice (weights CC-BY-NC)
- omnivoice/models/omnivoice.py and docs/generation-parameters.md
- The 646-language table copied from the official repository

See docs/model-notes.md for the full verification record and limits.
"""

from __future__ import annotations

import json
from pathlib import Path

MODEL_ID = "k2-fsa/OmniVoice"
SAMPLE_RATE = 24_000
VERSION = "1.0.0"
BACKEND_DIR = Path(__file__).resolve().parent
REPO_ROOT = BACKEND_DIR.parent

# ---------------------------------------------------------------------------
# Languages: official OmniVoice roster (646 entries, ISO 639-3-ish ids).
# ---------------------------------------------------------------------------
with (BACKEND_DIR / "languages.json").open(encoding="utf-8") as _handle:
    LANGUAGES: list[dict[str, str]] = json.load(_handle)

LANGUAGE_NAMES: dict[str, str] = {item["code"]: item["name"] for item in LANGUAGES}
LANGUAGE_CODES_BY_NAME: dict[str, str] = {
    item["name"].casefold(): item["code"] for item in LANGUAGES
}

# ---------------------------------------------------------------------------
# Voice design vocabulary (from docs/voice-design.md and voice_design.py).
# Each category is mutually exclusive; categories combine freely.
# ---------------------------------------------------------------------------
GENDER_OPTIONS = [
    {"value": "male", "label": "Male", "zh": "男"},
    {"value": "female", "label": "Female", "zh": "女"},
]
AGE_OPTIONS = [
    {"value": "child", "label": "Child", "zh": "儿童"},
    {"value": "teenager", "label": "Teenager", "zh": "少年"},
    {"value": "young adult", "label": "Young adult", "zh": "青年"},
    {"value": "middle-aged", "label": "Middle-aged", "zh": "中年"},
    {"value": "elderly", "label": "Elderly", "zh": "老年"},
]
PITCH_OPTIONS = [
    {"value": "very low pitch", "label": "Very low", "zh": "极低音"},
    {"value": "low pitch", "label": "Low", "zh": "低音"},
    {"value": "moderate pitch", "label": "Moderate", "zh": "中音"},
    {"value": "high pitch", "label": "High", "zh": "高音"},
    {"value": "very high pitch", "label": "Very high", "zh": "极高音"},
]
STYLE_OPTIONS = [
    {"value": "whisper", "label": "Whisper", "zh": "耳语"},
]
ACCENT_OPTIONS = [
    {"value": "american accent", "label": "American", "zh": "美式口音"},
    {"value": "british accent", "label": "British", "zh": "英式口音"},
    {"value": "australian accent", "label": "Australian", "zh": "澳式口音"},
    {"value": "canadian accent", "label": "Canadian", "zh": "加拿大口音"},
    {"value": "indian accent", "label": "Indian", "zh": "印度口音"},
    {"value": "chinese accent", "label": "Chinese", "zh": "中国口音"},
    {"value": "korean accent", "label": "Korean", "zh": "韩国口音"},
    {"value": "japanese accent", "label": "Japanese", "zh": "日本口音"},
    {"value": "portuguese accent", "label": "Portuguese", "zh": "葡萄牙口音"},
    {"value": "russian accent", "label": "Russian", "zh": "俄罗斯口音"},
]
DIALECT_OPTIONS = [
    {"value": "河南话", "label": "Henan dialect", "zh": "河南话"},
    {"value": "陕西话", "label": "Shaanxi dialect", "zh": "陕西话"},
    {"value": "四川话", "label": "Sichuan dialect", "zh": "四川话"},
    {"value": "贵州话", "label": "Guizhou dialect", "zh": "贵州话"},
    {"value": "云南话", "label": "Yunnan dialect", "zh": "云南话"},
    {"value": "桂林话", "label": "Guilin dialect", "zh": "桂林话"},
    {"value": "济南话", "label": "Jinan dialect", "zh": "济南话"},
    {"value": "石家庄话", "label": "Shijiazhuang dialect", "zh": "石家庄话"},
    {"value": "甘肃话", "label": "Gansu dialect", "zh": "甘肃话"},
    {"value": "宁夏话", "label": "Ningxia dialect", "zh": "宁夏话"},
    {"value": "青岛话", "label": "Qingdao dialect", "zh": "青岛话"},
    {"value": "东北话", "label": "Northeastern Mandarin", "zh": "东北话"},
]
DESIGN_CATEGORIES = [
    {"key": "gender", "label": "Gender", "hint": "Speaker gender", "options": GENDER_OPTIONS},
    {"key": "age", "label": "Age", "hint": "Perceived age", "options": AGE_OPTIONS},
    {"key": "pitch", "label": "Pitch", "hint": "Voice register", "options": PITCH_OPTIONS},
    {"key": "style", "label": "Delivery", "hint": "Vocal texture", "options": STYLE_OPTIONS},
    {"key": "accent", "label": "English accent", "hint": "Applies to English speech", "options": ACCENT_OPTIONS},
    {"key": "dialect", "label": "Chinese dialect", "hint": "Applies to Chinese speech", "options": DIALECT_OPTIONS},
]

# ---------------------------------------------------------------------------
# Inline control tokens (docs/voice-design.md, OmniVoice-Collab verified list).
# ---------------------------------------------------------------------------
NONVERBAL_TAGS = [
    "[laughter]",
    "[sigh]",
    "[confirmation-en]",
    "[question-en]",
    "[question-ah]",
    "[question-oh]",
    "[question-ei]",
    "[question-yi]",
    "[surprise-ah]",
    "[surprise-oh]",
    "[surprise-wa]",
    "[surprise-yo]",
    "[dissatisfaction-hnn]",
]

# ---------------------------------------------------------------------------
# Limits / defaults (aligned with OmniVoiceGenerationConfig defaults).
# ---------------------------------------------------------------------------
MAX_TEXT_CHARS = 6_000
MAX_BATCH_ITEMS = 16
MAX_AUDIO_BYTES = 12 * 1024 * 1024
MAX_PROMPT_BYTES = 25 * 1024 * 1024
MIN_REF_SECONDS = 3.0
MAX_REF_SECONDS = 10.0
MAX_PROMPTS = 128
VOICE_NAME_MAX = 32
SEED_MAX = 2**63 - 1

DEFAULTS: dict[str, object] = {
    "num_step": 32,
    "guidance_scale": 2.0,
    "t_shift": 0.1,
    "layer_penalty_factor": 5.0,
    "position_temperature": 5.0,
    "class_temperature": 0.0,
    "denoise": True,
    "preprocess_prompt": True,
    "postprocess_output": True,
    "audio_chunk_duration": 15.0,
    "audio_chunk_threshold": 30.0,
    "pad_duration": 0.1,
    "fade_duration": 0.1,
    "normalize_text": False,
    "speed": None,
    "duration": None,
    "seed": None,
}

# Inclusive validation ranges. Checked in protocol.py before reaching the model.
RANGES: dict[str, tuple[float, float]] = {
    "num_step": (4, 128),
    "guidance_scale": (0.0, 10.0),
    "t_shift": (0.01, 1.0),
    "layer_penalty_factor": (0.0, 20.0),
    "position_temperature": (0.1, 20.0),
    "class_temperature": (0.0, 2.0),
    "speed": (0.5, 2.0),
    "duration": (0.5, 300.0),
    "pad_duration": (0.0, 2.0),
    "fade_duration": (0.0, 2.0),
    "audio_chunk_duration": (2.0, 120.0),
    "audio_chunk_threshold": (1.0, 600.0),
}

CAPABILITIES = [
    "clone",
    "design",
    "auto",
    "prompt-library",
    "stream-progressive",
    "websocket",
    "batch",
    "normalize",
    "full-decoding-controls",
    "openai-compatible",
]

OUTPUT_FORMATS = ["wav", "pcm", "mp3", "flac", "ogg"]
