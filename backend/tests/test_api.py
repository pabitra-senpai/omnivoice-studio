"""Contract checks for the MOCK backend: health, metadata, TTS and validation."""

from __future__ import annotations

import io
import json
import uuid
import zipfile

from fastapi.testclient import TestClient

from backend.audio import tone_waveform, waveform_to_wav
from backend.server import app


def client() -> TestClient:
    return TestClient(app)


def wav(seconds: float = 5.0) -> bytes:
    return waveform_to_wav(tone_waveform("reference", seconds, 24_000), 24_000)


def unique(prefix: str = "voice") -> str:
    return f"{prefix}_{uuid.uuid4().hex[:8]}"


def make_prompt(http: TestClient, *, name: str | None = None, ref_text: str | None = "This is my reference clip.",
                lang: str = "en", seconds: float = 5.0) -> dict:
    data = {"name": name or unique(), "lang": lang, "consent": "true"}
    if ref_text is not None:
        data["ref_text"] = ref_text
    response = http.post(
        "/clone",
        data=data,
        files={"audio": ("ref.wav", wav(seconds), "audio/wav")},
    )
    assert response.status_code == 200, response.text
    return response.json()["prompt"]


# --------------------------------------------------------------------------- #
# Metadata
# --------------------------------------------------------------------------- #
def test_health_reports_mock_and_full_capabilities() -> None:
    with client() as http:
        response = http.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["mode"] == "mock"
    assert body["model_loaded"] is True
    assert body["sample_rate"] == 24_000
    assert body["model"] == "k2-fsa/OmniVoice"
    assert "clone" in body["capabilities"]
    assert "full-decoding-controls" in body["capabilities"]
    assert "wav" in body["formats"]
    assert body["languages_count"] == 646
    assert body["limits"]["max_batch_items"] == 16


def test_language_roster_is_the_official_646() -> None:
    with client() as http:
        body = http.get("/languages").json()
    assert body["count"] == 646
    assert len(body["languages"]) == 646
    codes = {item["code"] for item in body["languages"]}
    assert {"en", "zh", "hi", "bn", "ta", "te", "ur", "fil"}.issubset(codes)
    assert len(codes) == 646


def test_design_options_are_complete() -> None:
    with client() as http:
        body = http.get("/design-options").json()
    categories = {item["key"]: len(item["options"]) for item in body["categories"]}
    assert categories == {"gender": 2, "age": 5, "pitch": 5, "style": 1, "accent": 10, "dialect": 12}
    assert len(body["nonverbal_tags"]) == 13
    assert "[laughter]" in body["nonverbal_tags"]
    assert body["defaults"]["num_step"] == 32
    assert body["streaming"]["frame_level"] is False
    assert body["streaming"]["mode"] == "sentence-progressive"
    dialect_values = next(c["options"] for c in body["categories"] if c["key"] == "dialect")
    assert any(option["value"] == "四川话" for option in dialect_values)


# --------------------------------------------------------------------------- #
# TTS
# --------------------------------------------------------------------------- #
def test_tts_auto_voice_returns_wav_with_honest_headers() -> None:
    with client() as http:
        response = http.post("/tts", json={"text": "Hello from the studio.", "mode": "auto", "language": "en"})
    assert response.status_code == 200
    assert response.content[:4] == b"RIFF"
    assert response.headers["content-type"].startswith("audio/wav")
    assert response.headers["x-omnivoice-mode"] == "auto"
    assert response.headers["x-omnivoice-mock"] == "1"
    assert float(response.headers["x-omnivoice-seconds"]) > 0.5


def test_tts_design_uses_instruct_and_accepts_language_name() -> None:
    with client() as http:
        ok = http.post(
            "/tts",
            json={
                "text": "Design this voice.",
                "mode": "design",
                "language": "Chinese",
                "instruct": "female, young adult, high pitch, 四川话",
                "duration": 2.0,
            },
        )
        missing = http.post("/tts", json={"text": "No instruction", "mode": "design"})
    assert ok.status_code == 200
    assert ok.headers["x-omnivoice-language"] == "zh"
    assert abs(float(ok.headers["x-omnivoice-seconds"]) - 2.0) < 0.01
    assert missing.status_code == 400
    assert missing.json()["error"]["code"] == "missing_instruct"


def test_tts_clone_requires_existing_prompt_and_uses_it() -> None:
    with client() as http:
        prompt = make_prompt(http)
        ok = http.post(
            "/tts",
            json={
                "text": "Cloned voice speaking.",
                "mode": "clone",
                "prompt_id": prompt["id"],
                "language": "en",
                "instruct": "british accent",
            },
        )
        missing = http.post("/tts", json={"text": "Hi", "mode": "clone"})
        unknown = http.post("/tts", json={"text": "Hi", "mode": "clone", "prompt_id": "0123456789ab"})
    assert ok.status_code == 200
    assert ok.headers["x-omnivoice-mode"] == "clone"
    assert missing.json()["error"]["code"] == "missing_prompt"
    assert unknown.status_code == 404
    assert unknown.json()["error"]["code"] == "prompt_not_found"


def test_all_decoding_controls_are_accepted_and_validated() -> None:
    full = {
        "text": "Every knob turned once.",
        "mode": "auto",
        "language": "en",
        "num_step": 16,
        "guidance_scale": 3.0,
        "t_shift": 0.3,
        "layer_penalty_factor": 2.5,
        "position_temperature": 3.0,
        "class_temperature": 0.4,
        "denoise": False,
        "preprocess_prompt": False,
        "postprocess_output": False,
        "audio_chunk_duration": 10.0,
        "audio_chunk_threshold": 20.0,
        "pad_duration": 0.05,
        "fade_duration": 0.2,
        "normalize_text": False,
        "speed": 1.2,
        "seed": 42,
    }
    with client() as http:
        ok = http.post("/tts", json=full)
        bad_cases = [
            ({**full, "num_step": 1}, "invalid_parameter"),
            ({**full, "guidance_scale": 99}, "invalid_parameter"),
            ({**full, "t_shift": 5}, "invalid_parameter"),
            ({**full, "speed": 9}, "invalid_parameter"),
            ({**full, "duration": 0.1}, "invalid_parameter"),
            ({**full, "pad_duration": -1}, "invalid_parameter"),
            ({**full, "audio_chunk_duration": 0}, "invalid_parameter"),
            ({**full, "seed": -1}, "invalid_parameter"),
            ({**full, "denoise": "yes please"}, "invalid_request"),
            ({**full, "mode": "other"}, "invalid_mode"),
            ({**full, "language": "xx-not-real"}, "unsupported_language"),
            ({**full, "text": "   "}, "empty_text"),
            ({**full, "response_format": "aiff"}, "unsupported_format"),
        ]
        failures = [(index, http.post("/tts", json=payload)) for index, (payload, _) in enumerate(bad_cases)]
    assert ok.status_code == 200, ok.text
    for (index, (payload, expected)), (_, response) in zip(enumerate(bad_cases), failures):
        body = response.json()
        assert response.status_code in (400, 422), (index, payload, response.text)
        if expected == "invalid_request":
            assert body["error"]["code"] == expected
        else:
            assert body["error"]["code"] == expected, (index, response.text)


def test_text_too_long_is_rejected() -> None:
    with client() as http:
        response = http.post("/tts", json={"text": "a" * 6001, "mode": "auto"})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "text_too_long"


def test_pcm_format_returns_raw_samples() -> None:
    with client() as http:
        response = http.post("/tts", json={"text": "Raw samples.", "mode": "auto", "response_format": "pcm"})
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("audio/pcm")
    assert len(response.content) % 2 == 0


# --------------------------------------------------------------------------- #
# Normalize
# --------------------------------------------------------------------------- #
def test_normalize_preview_passthrough_in_mock() -> None:
    with client() as http:
        response = http.post("/normalize", json={"text": "Pay ₹1,250 by 5 pm", "language": "en"})
        empty = http.post("/normalize", json={"text": "  ", "language": "en"})
    assert response.status_code == 200
    body = response.json()
    assert body["normalized"] == "Pay ₹1,250 by 5 pm"
    assert body["language"] == "en"
    assert body["mock"] is True
    assert empty.json()["error"]["code"] == "empty_text"


# --------------------------------------------------------------------------- #
# Progressive streaming
# --------------------------------------------------------------------------- #
def test_stream_is_pcm_and_splits_by_sentence() -> None:
    from backend.engine import split_stream_segments

    segments = split_stream_segments("First sentence here. Second sentence follows! Third one?")
    assert segments == ["First sentence here.", "Second sentence follows!", "Third one?"]

    with client() as http:
        response = http.post(
            "/tts/stream",
            json={"text": "First sentence here. Second sentence follows! Third one?", "mode": "auto", "language": "en"},
        )
    assert response.status_code == 200
    assert response.headers["x-omnivoice-stream-mode"] == "sentence-progressive"
    assert response.headers["x-sample-rate"] == "24000"
    assert len(response.content) % 2 == 0
    assert len(response.content) > 3000


def test_stream_validation_errors_are_json() -> None:
    with client() as http:
        response = http.post("/tts/stream", json={"text": "", "mode": "auto"})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "empty_text"


# --------------------------------------------------------------------------- #
# Prompt library
# --------------------------------------------------------------------------- #
def test_prompt_lifecycle_upload_list_download_delete() -> None:
    name = unique("narrator")
    with client() as http:
        created = make_prompt(http, name=name, ref_text="Exact transcript words.", lang="hi")
        prompt_id = created["id"]
        listed = http.get("/prompts").json()
        download = http.get(f"/prompts/{prompt_id}/download")
        deleted = http.delete(f"/prompts/{prompt_id}")
        after = http.get("/prompts").json()
        missing = http.delete(f"/prompts/{prompt_id}")
    assert created["mock"] is True
    assert created["ref_text"] == "Exact transcript words."
    assert created["language"] == "hi"
    assert any(item["id"] == prompt_id for item in listed["prompts"])
    assert download.status_code == 200
    assert download.headers["x-omnivoice-mock"] == "1"
    assert download.json()["id"] == prompt_id
    assert deleted.json()["deleted"] is True
    assert all(item["id"] != prompt_id for item in after["prompts"])
    assert missing.status_code == 404


def test_prompt_auto_transcript_when_ref_text_omitted() -> None:
    with client() as http:
        prompt = make_prompt(http, ref_text=None)
    assert "auto-transcript" in prompt["ref_text"].lower()


def test_clone_validation_rules() -> None:
    with client() as http:
        base = {"name": unique(), "ref_text": "words", "lang": "en", "consent": "true"}
        short = http.post("/clone", data=base, files={"audio": ("a.wav", wav(1.0), "audio/wav")})
        long = http.post("/clone", data=base, files={"audio": ("a.wav", wav(11.0), "audio/wav")})
        no_consent = http.post(
            "/clone", data={**base, "consent": "false"}, files={"audio": ("a.wav", wav(5.0), "audio/wav")}
        )
        garbage = http.post("/clone", data=base, files={"audio": ("a.wav", b"not a wav", "audio/wav")})
        empty = http.post("/clone", data=base, files={"audio": ("a.wav", b"", "audio/wav")})
        bad_name = http.post(
            "/clone", data={**base, "name": "bad name!"}, files={"audio": ("a.wav", wav(5.0), "audio/wav")}
        )
        bad_lang = http.post(
            "/clone", data={**base, "lang": "zzz"}, files={"audio": ("a.wav", wav(5.0), "audio/wav")}
        )
    assert short.json()["error"]["code"] == "invalid_duration"
    assert long.json()["error"]["code"] == "invalid_duration"
    assert no_consent.status_code == 403
    assert no_consent.json()["error"]["code"] == "consent_required"
    assert garbage.json()["error"]["code"] == "invalid_audio"
    assert empty.json()["error"]["code"] == "empty_audio"
    assert bad_name.json()["error"]["code"] == "invalid_prompt_name"
    assert bad_lang.json()["error"]["code"] == "unsupported_language"
    assert "traceback" not in garbage.text.lower()


def test_duplicate_prompt_name_is_rejected() -> None:
    name = unique("dupe")
    with client() as http:
        make_prompt(http, name=name)
        again = http.post(
            "/clone",
            data={"name": name, "ref_text": "words", "lang": "en", "consent": "true"},
            files={"audio": ("a.wav", wav(5.0), "audio/wav")},
        )
    assert again.status_code == 409
    assert again.json()["error"]["code"] == "prompt_name_taken"


def test_prompt_import_requires_consent_and_file() -> None:
    name = unique("imported")
    with client() as http:
        no_consent = http.post(
            "/prompts/import",
            data={"name": name, "consent": "false"},
            files={"file": ("voice.pt", b"fake-bytes", "application/octet-stream")},
        )
        empty = http.post(
            "/prompts/import",
            data={"name": name, "consent": "true"},
            files={"file": ("voice.pt", b"", "application/octet-stream")},
        )
        ok = http.post(
            "/prompts/import",
            data={"name": name, "consent": "true"},
            files={"file": ("voice.pt", b"fake-bytes", "application/octet-stream")},
        )
    assert no_consent.status_code == 403
    assert empty.json()["error"]["code"] == "empty_file"
    assert ok.status_code == 201
    assert ok.json()["prompt"]["source"] == "import"
    assert ok.json()["prompt"]["mock"] is True


# --------------------------------------------------------------------------- #
# Batch
# --------------------------------------------------------------------------- #
def test_batch_returns_zip_with_manifest_and_audio() -> None:
    with client() as http:
        prompt = make_prompt(http)
        response = http.post(
            "/tts/batch",
            json={
                "items": [
                    {"id": "row one", "text": "First batch row.", "mode": "auto", "language": "en"},
                    {"text": "Second row uses design.", "mode": "design", "instruct": "male, elderly", "language": "en", "response_format": "pcm"},
                    {"id": "cloned", "text": "Third row is cloned.", "mode": "clone", "prompt_id": prompt["id"]},
                    {"id": "row one", "text": "Duplicate id gets a suffix.", "mode": "auto"},
                ]
            },
        )
    assert response.status_code == 200, response.text
    assert response.headers["x-omnivoice-mock"] == "1"
    archive = zipfile.ZipFile(io.BytesIO(response.content))
    names = set(archive.namelist())
    assert {"row_one.wav", "item_002.pcm", "cloned.wav", "row_one_2.wav", "manifest.json"}.issubset(names)
    manifest = json.loads(archive.read("manifest.json"))
    assert manifest["mock"] is True
    assert len(manifest["items"]) == 4
    assert manifest["items"][1]["mode"] == "design"
    assert archive.read("row_one.wav")[:4] == b"RIFF"


def test_batch_errors_identify_the_row_and_reject_empty() -> None:
    with client() as http:
        bad_row = http.post(
            "/tts/batch",
            json={"items": [{"text": "ok", "mode": "auto"}, {"text": "broken", "mode": "design"}]},
        )
        empty = http.post("/tts/batch", json={"items": []})
        too_many = http.post("/tts/batch", json={"items": [{"text": "x", "mode": "auto"}] * 17})
    assert bad_row.status_code == 400
    assert "Row 2" in bad_row.json()["error"]["message"]
    assert empty.json()["error"]["code"] == "empty_batch"
    assert too_many.json()["error"]["code"] == "batch_too_large"
