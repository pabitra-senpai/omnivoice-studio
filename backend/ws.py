"""WebSocket progressive streaming with contexts, cancellation and ping/pong."""

from __future__ import annotations

import asyncio
import base64
import json
import struct
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect

from .config import CAPABILITIES, MAX_TEXT_CHARS, SAMPLE_RATE
from .engine import split_stream_segments
from .protocol import ApiError, MOCK, engine, validate_generation

MAX_CONTEXTS = 8
FRAME_SAMPLES = SAMPLE_RATE // 12  # nominal 80 ms frame for stats


async def stream_socket(websocket: WebSocket) -> None:
    """Serve the documented OmniVoice streaming protocol on one socket.

    Each ``speak`` is validated exactly like POST /tts. Audio is sent as
    sentence-progressive chunks: ``audio`` messages (base64 PCM by default, or
    binary frames with a 4-byte little-endian context-id length prefix when
    ``binary: true``), followed by an ``end`` message.
    """
    await websocket.accept()
    await websocket.send_json(
        {
            "type": "metadata",
            "sample_rate": engine.sample_rate,
            "encoding": "pcm_s16le",
            "channels": 1,
            "stream_mode": "sentence-progressive",
            "streaming_note": "Audio arrives per sentence/chunk after full decode; not frame-level.",
            "mock": MOCK,
            "max_contexts": MAX_CONTEXTS,
            "max_text_chars": MAX_TEXT_CHARS,
            "capabilities": CAPABILITIES,
        }
    )
    send_lock = asyncio.Lock()
    contexts: dict[str, dict[str, Any]] = {}

    async def send(message: dict[str, Any] | bytes, *, binary: bool = False) -> None:
        async with send_lock:
            if binary:
                await websocket.send_bytes(message)  # type: ignore[arg-type]
            else:
                await websocket.send_json(message)

    async def pump(cid: str, context: dict[str, Any]) -> None:
        generator = None
        try:
            generator = engine.stream_pcm(context["options"])
            received = 0
            for chunk in generator:
                if context["cancelled"]:
                    break
                received += len(chunk) // 2
                if context["binary"]:
                    encoded = cid.encode("utf-8")
                    await send(struct.pack("<I", len(encoded)) + encoded + chunk, binary=True)
                else:
                    await send(
                        {
                            "type": "audio",
                            "context_id": cid,
                            "audio": base64.b64encode(chunk).decode("ascii"),
                        }
                    )
                await asyncio.sleep(0)  # allow cancel/ping between yields
            reason = "cancelled" if context["cancelled"] else "eos"
            await send(
                {
                    "type": "end",
                    "context_id": cid,
                    "reason": reason,
                    "frames": received // FRAME_SAMPLES,
                    "audio_s": round(received / engine.sample_rate, 3),
                }
            )
        except ApiError as exc:
            await send({"type": "error", "context_id": cid, "code": exc.code, "error": exc.message})
        except Exception as exc:  # noqa: BLE001 - never leak a traceback over the socket
            await send(
                {
                    "type": "error",
                    "context_id": cid,
                    "code": "internal",
                    "error": f"{type(exc).__name__}: {exc}",
                }
            )
        finally:
            if generator is not None:
                generator.close()
            contexts.pop(cid, None)

    try:
        while True:
            raw = await websocket.receive()
            if raw.get("type") == "websocket.disconnect":
                break
            text = raw.get("text")
            if text is None:
                await send({"type": "error", "code": "invalid_request", "error": "Send JSON text messages."})
                continue
            try:
                message = json.loads(text)
            except ValueError:
                await send({"type": "error", "code": "invalid_request", "error": "Message is not valid JSON."})
                continue
            if not isinstance(message, dict):
                await send({"type": "error", "code": "invalid_request", "error": "Message must be a JSON object."})
                continue
            cid = message.get("context_id")
            kind = message.get("type")
            try:
                if kind == "ping":
                    await send({"type": "pong", **({"context_id": cid} if isinstance(cid, str) else {})})
                elif kind == "cancel":
                    context = contexts.get(cid) if isinstance(cid, str) else None
                    if context is not None:
                        context["cancelled"] = True
                elif kind == "speak":
                    if not isinstance(cid, str) or not cid:
                        raise ApiError(400, "invalid_request", "'context_id' is required.", "Use a short unique id.")
                    if cid in contexts:
                        raise ApiError(400, "invalid_request", f"Context '{cid}' is still active.", "Use a new id.")
                    if len(contexts) >= MAX_CONTEXTS:
                        raise ApiError(429, "too_many_contexts", f"At most {MAX_CONTEXTS} contexts per socket.", "Wait for one to finish.")
                    binary = message.get("binary", False)
                    if not isinstance(binary, bool):
                        raise ApiError(400, "invalid_request", "'binary' must be a boolean.", "Check the value.")
                    payload = {
                        key: value
                        for key, value in message.items()
                        if key not in ("type", "context_id", "binary")
                    }
                    payload.setdefault("mode", "auto")
                    options = validate_generation(payload)
                    context = {"options": options, "binary": binary, "cancelled": False}
                    contexts[cid] = context
                    asyncio.create_task(pump(cid, context))
                else:
                    raise ApiError(400, "invalid_request", "Unknown message type; use speak, cancel or ping.", "Check the type.")
            except ApiError as exc:
                await send(
                    {
                        "type": "error",
                        "context_id": cid if isinstance(cid, str) else None,
                        "code": exc.code,
                        "error": exc.message,
                        "hint": exc.hint,
                    }
                )
    except WebSocketDisconnect:
        pass
    finally:
        for context in contexts.values():
            context["cancelled"] = True
        await asyncio.sleep(0)
