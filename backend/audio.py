"""Small WAV/PCM helpers built on the standard library only.

Keeping this dependency-free lets MOCK mode and the prompt validator run
anywhere without numpy or soundfile. Optional encoders (MP3/FLAC/OGG) are
only used when soundfile is installed by the notebook environment.
"""

from __future__ import annotations

import io
import math
import struct
import wave
from typing import Iterable, Sequence


def to_pcm16(waveform: Iterable[float]) -> bytes:
    """Convert float samples in [-1, 1] to little-endian signed 16-bit PCM."""
    samples = [int(max(-1.0, min(1.0, float(x))) * 32767) for x in waveform]
    return struct.pack(f"<{len(samples)}h", *samples)


def pcm16_to_wav(pcm: bytes, sample_rate: int) -> bytes:
    """Wrap raw s16le mono PCM in a canonical WAV container."""
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(sample_rate)
        out.writeframes(pcm)
    return buffer.getvalue()


def waveform_to_wav(waveform: Sequence[float], sample_rate: int) -> bytes:
    """Convert float samples straight to a WAV byte string."""
    return pcm16_to_wav(to_pcm16(waveform), sample_rate)


def audio_duration(data: bytes) -> float:
    """Validate a mono/stereo PCM WAV file and return its duration in seconds."""
    try:
        with wave.open(io.BytesIO(data), "rb") as handle:
            rate = handle.getframerate()
            channels = handle.getnchannels()
            if rate <= 0 or channels not in (1, 2):
                raise ValueError("invalid WAV header")
            return handle.getnframes() / rate
    except (wave.Error, EOFError, ValueError, TypeError) as exc:
        raise ValueError("The file is not a readable 16-bit WAV recording.") from exc


def available_formats() -> list[str]:
    """Output formats this environment can actually encode."""
    formats = ["wav", "pcm"]
    try:
        import soundfile as sf  # type: ignore[import-not-found]

        names = sf.available_formats()
        if "FLAC" in names:
            formats.append("flac")
        if "MP3" in names and "MPEG_LAYER_III" in sf.available_subtypes("MP3"):
            formats.append("mp3")
        if "OGG" in names and "OPUS" in sf.available_subtypes("OGG"):
            formats.append("ogg")
    except Exception:  # noqa: BLE001 - optional outside the notebook
        pass
    return formats


_FORMAT_MAP = {
    "flac": ("FLAC", "PCM_16", "audio/flac"),
    "mp3": ("MP3", "MPEG_LAYER_III", "audio/mpeg"),
    "ogg": ("OGG", "OPUS", "audio/ogg; codecs=opus"),
}
MEDIA_TYPES = {
    "wav": "audio/wav",
    "pcm": "audio/pcm",
    "mp3": "audio/mpeg",
    "flac": "audio/flac",
    "ogg": "audio/ogg; codecs=opus",
    "opus": "audio/ogg; codecs=opus",
}


def encode_audio(pcm: bytes, fmt: str, sample_rate: int) -> bytes:
    """Encode raw s16le mono PCM into the requested container."""
    if fmt == "wav":
        return pcm16_to_wav(pcm, sample_rate)
    if fmt == "pcm":
        return pcm
    key = "ogg" if fmt == "opus" else fmt
    if key not in _FORMAT_MAP:
        raise ValueError(f"Unsupported format '{fmt}'.")
    import numpy as np  # type: ignore[import-not-found]
    import soundfile as sf  # type: ignore[import-not-found]

    major, subtype, _ = _FORMAT_MAP[key]
    samples = np.frombuffer(pcm, dtype="<i2").astype("<f4") / 32768.0
    buffer = io.BytesIO()
    sf.write(buffer, samples, sample_rate, format=major, subtype=subtype)
    return buffer.getvalue()


def tone_waveform(
    text: str,
    seconds: float,
    sample_rate: int,
    flavour: int = 0,
) -> list[float]:
    """Generate a clearly synthetic soft chord pulse for MOCK mode.

    Never presented as speech. Different text, mode and prompt produce a
    visibly/audibly different result so the UI flows can be exercised.
    """
    seed = sum(ord(char) for char in text) % 89
    base = 174.6 + seed * 2.0 + (flavour % 7) * 22.0
    total = max(1, int(seconds * sample_rate))
    result: list[float] = []
    fade = max(1, int(0.06 * sample_rate))
    for index in range(total):
        time = index / sample_rate
        envelope = min(1.0, index / fade, (total - index) / fade)
        pulse = 0.75 + 0.25 * math.sin(2 * math.pi * 1.4 * time)
        wave_value = 0.55 * math.sin(2 * math.pi * base * time)
        wave_value += 0.28 * math.sin(2 * math.pi * base * 1.5 * time)
        wave_value += 0.12 * math.sin(2 * math.pi * base * 2.0 * time)
        result.append(max(-1.0, min(1.0, wave_value * envelope * pulse * 0.42)))
    return result
