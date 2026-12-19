"""OpenAI-compatible and WebSocket surface checks in MOCK mode."""

from __future__ import annotations

import base64
import uuid

from fastapi.testclient import TestClient

from backend.audio import tone_waveform, waveform_to_wav
from backend.server import app


def client() -> TestClient:
    return TestClient(app)


def wav(seconds: float = 5.0) -> bytes:
    return waveform_to_wav(tone_waveform("reference", seconds, 24_000), 24_000)


def make_prompt(http: TestClient, name: str | None = None) -> dict:
    response = http.post(
        "/clone",
        data={"name": name or f"api_{uuid.uuid4().hex[:8]}", "ref_text": "Reference transcript.", "lang": "en", "consent": "true"},
        files={"audio": ("ref.wav", wav(), "audio/wav")},
    )
    assert response.status_code == 200, response.text
    return response.json()["prompt"]


# --------------------------------------------------------------------------- #
# OpenAI-compatible endpoints
# --------------------------------------------------------------------------- #
def test_models_and_voices_listing() -> None:
    with client() as http:
        models = http.get("/v1/models").json()
        voices = http.get("/v1/voices").json()
    assert models["object"] == "list"
    assert models["data"][0]["id"] == "omnivoice"
    assert models["data"][0]["owned_by"] == "k2-fsa"
    modes = {item["mode"] for item in voices["voices"]}
    assert {"auto", "design"}.issubset(modes)


def test_openai_speech_default_auto_wav_extension() -> None:
    with client() as http:
        response = http.post(
            "/v1/audio/speech",
            json={"model": "omnivoice", "input": "Hello OpenAI client.", "voice": "auto", "response_format": "wav", "language": "en"},
        )
    assert response.status_code == 200, response.text
    assert response.content[:4] == b"RIFF"
    assert response.headers["x-omnivoice-mode"] == "auto"
    assert response.headers["x-omnivoice-mock"] == "1"


def test_openai_instructions_switch_to_design_and_aliases_are_flagged() -> None:
    with client() as http:
        design = http.post(
            "/v1/audio/speech",
            json={"input": "Designed by instructions.", "voice": "alloy", "instructions": "female, british accent", "response_format": "pcm"},
        )
        auto = http.post(
            "/v1/audio/speech",
            json={"input": "Alias without instructions.", "voice": "alloy", "response_format": "pcm"},
        )
    assert design.status_code == 200, design.text
    assert design.headers["x-omnivoice-mode"] == "design"
    assert design.headers["x-omnivoice-voice-alias"] == "alloy -> auto"
    assert design.headers["content-type"].startswith("audio/pcm")
    assert auto.headers["x-omnivoice-mode"] == "auto"
    assert auto.headers["x-omnivoice-voice-alias"] == "alloy -> auto"


def test_openai_saved_voice_by_id_and_name_clones_including_speed() -> None:
    name = f"cloner_{uuid.uuid4().hex[:8]}"
    with client() as http:
        prompt = make_prompt(http, name)
        by_id = http.post(
            "/v1/audio/speech",
            json={"input": "Clone by id.", "voice": prompt["id"], "response_format": "wav", "speed": 1.25},
        )
        by_name = http.post(
            "/v1/audio/speech",
            json={"input": "Clone by name.", "voice": name, "response_format": "pcm", "prompt_id": prompt["id"]},
        )
    assert by_id.status_code == 200, by_id.text
    assert by_id.headers["x-omnivoice-mode"] == "clone"
    assert by_name.headers["x-omnivoice-mode"] == "clone"


def test_openai_sse_stream_format() -> None:
    with client() as http:
        response = http.post(
            "/v1/audio/speech",
            json={"input": "Server sent event.", "voice": "auto", "response_format": "pcm", "stream_format": "sse", "seed": 7},
        )
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    lines = [line.removeprefix("data: ") for line in response.text.strip().split("\n\n")]
    first = lines[0]
    import json

    payload = json.loads(first)
    assert payload["type"] == "speech.audio.delta"
    assert len(base64.b64decode(payload["audio"])) % 2 == 0
    assert '"speech.audio.done"' in response.text


def test_openai_errors_are_clean() -> None:
    with client() as http:
        unknown_voice = http.post("/v1/audio/speech", json={"input": "Hi", "voice": "no-such-voice", "response_format": "wav"})
        empty = http.post("/v1/audio/speech", json={"input": "  ", "response_format": "wav"})
        bad_speed = http.post("/v1/audio/speech", json={"input": "Hi", "voice": "auto", "speed": 3.0, "response_format": "wav"})
        bad_stream = http.post("/v1/audio/speech", json={"input": "Hi", "voice": "auto", "stream_format": "bogus", "response_format": "wav"})
        bad_format = http.post("/v1/audio/speech", json={"input": "Hi", "voice": "auto", "response_format": "aiff"})
        bad_lang = http.post("/v1/audio/speech", json={"input": "Hi", "voice": "auto", "language": "zzz", "response_format": "wav"})
    assert unknown_voice.status_code == 404
    assert unknown_voice.json()["error"]["code"] == "unknown_voice"
    assert empty.json()["error"]["code"] == "empty_input"
    assert bad_speed.json()["error"]["code"] == "invalid_parameter"
    assert bad_stream.json()["error"]["code"] == "invalid_request"
    assert bad_format.json()["error"]["code"] == "unsupported_format"
    assert bad_lang.json()["error"]["code"] == "unsupported_language"


def test_openai_voice_upload_and_delete() -> None:
    voice_id = f"openai_{uuid.uuid4().hex[:8]}"
    with client() as http:
        no_consent = http.post(
            "/v1/voices",
            data={"voice_id": voice_id, "ref_text": "words"},
            files={"ref_audio": ("ref.wav", wav(), "audio/wav")},
        )
        created = http.post(
            "/v1/voices",
            data={"voice_id": voice_id, "ref_text": "words", "lang": "en", "consent": "true"},
            files={"ref_audio": ("ref.wav", wav(), "audio/wav")},
        )
        deleted = http.delete(f"/v1/voices/{voice_id}")
        missing = http.delete(f"/v1/voices/{voice_id}")
    assert no_consent.status_code == 403
    assert created.status_code == 201, created.text
    assert created.json()["mode"] == "clone"
    assert deleted.json()["deleted"] is True
    assert missing.status_code == 404


# --------------------------------------------------------------------------- #
# WebSocket
# --------------------------------------------------------------------------- #
def test_websocket_metadata_ping_speak_and_end() -> None:
    with client() as http:
        with http.websocket_connect("/v1/tts/stream") as socket:
            metadata = socket.receive_json()
            assert metadata["type"] == "metadata"
            assert metadata["sample_rate"] == 24_000
            assert metadata["stream_mode"] == "sentence-progressive"
            socket.send_json({"type": "ping"})
            assert socket.receive_json()["type"] == "pong"
            socket.send_json(
                {
                    "type": "speak",
                    "context_id": "ctx-1",
                    "text": "First sentence. Second sentence!",
                    "mode": "auto",
                    "language": "en",
                    "seed": 3,
                }
            )
            kinds = []
            audio_bytes = 0
            for _ in range(80):
                message = socket.receive_json()
                kinds.append(message["type"])
                if message["type"] == "audio":
                    audio_bytes += len(base64.b64decode(message["audio"]))
                if message["type"] == "end":
                    assert message["context_id"] == "ctx-1"
                    assert message["reason"] == "eos"
                    assert message["audio_s"] > 0.5
                    break
            assert "audio" in kinds and kinds[-1] == "end"
            assert audio_bytes % 2 == 0


def test_websocket_errors_are_structured_json() -> None:
    with client() as http:
        with http.websocket_connect("/v1/tts/stream") as socket:
            socket.receive_json()  # metadata
            socket.send_text("not json")
            bad_json = socket.receive_json()
            assert bad_json["code"] == "invalid_request"
            socket.send_json({"type": "speak", "context_id": "bad", "text": "Hi", "mode": "design"})
            bad_design = socket.receive_json()
            assert bad_design["type"] == "error"
            assert bad_design["code"] == "missing_instruct"
            socket.send_json({"type": "teleport"})
            unknown = socket.receive_json()
            assert unknown["code"] == "invalid_request"


def test_websocket_binary_frames() -> None:
    import struct

    with client() as http:
        with http.websocket_connect("/v1/tts/stream") as socket:
            socket.receive_json()
            socket.send_json(
                {
                    "type": "speak",
                    "context_id": "bin-1",
                    "text": "Binary frame test.",
                    "mode": "auto",
                    "binary": True,
                }
            )
            got_binary = 0
            for _ in range(80):
                message = socket.receive()
                if message["type"] == "websocket.send" and message.get("bytes"):
                    frame = message["bytes"]
                    size = struct.unpack("<I", frame[:4])[0]
                    assert frame[4 : 4 + size].decode() == "bin-1"
                    got_binary += 1
                else:
                    import json

                    payload = json.loads(message["text"])
                    if payload["type"] == "end":
                        assert payload["reason"] == "eos"
                        break
            assert got_binary > 0
