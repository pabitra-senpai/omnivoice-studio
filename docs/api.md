# OmniVoice Studio API reference

The backend is a FastAPI app (`backend.server:app`) that runs inside your own
Colab or Kaggle runtime (or locally). The website is a static page and talks
only to the base URL you connect.

- **Base URL:** the `https://<words>.trycloudflare.com` URL printed by the
  notebook, or `http://127.0.0.1:8000` when running locally.
- **Interactive docs:** `GET /docs` (Swagger UI) and `/openapi.json`.
- **Auth:** none by default. If the server was started with `API_KEY`, every
  HTTP request must send `X-API-Key: <key>` (the WebSocket handshake uses the
  same header). Missing/wrong key → `401 unauthorized`.
- **CORS:** controlled by `ALLOWED_ORIGINS` (default `*`), credentials off.
- **Limits:** `MOCK=1` is a clearly-labelled synthetic server; it returns
  `X-OmniVoice-Mock: 1` and `mock: true` and never real speech. See
  [`model-notes.md`](model-notes.md) for the live/mock differences.

## Errors

All API errors use one JSON envelope:

```json
{
  "error": {
    "code": "missing_instruct",
    "message": "Voice Design needs an instruction such as 'female, young adult, british accent'.",
    "hint": "Use the builder chips or type your own description."
  }
}
```

`hint` is `""` when there is no extra guidance. FastAPI/Pydantic schema
failures are wrapped into `422 invalid_request`; unexpected failures return
`500 internal_error` without a stack trace. Generation routes return `503
model_not_ready` while weights are loading or if loading failed. `GET /health`
is the exception: it returns 503 with its health payload (not the error
envelope) when degraded.

Common codes: `unauthorized`, `invalid_request`, `invalid_parameter`,
`unsupported_language`, `invalid_language`, `invalid_mode`, `invalid_instruct`,
`missing_instruct`, `missing_prompt`, `prompt_not_found`, `prompt_name_taken`,
`prompt_limit_reached`, `invalid_prompt_name`, `prompt_file_missing`,
`consent_required`, `empty_text`, `text_too_long`, `empty_input`,
`unsupported_format`, `unknown_voice`, `voice_not_found`, `empty_batch`,
`batch_too_large`, `empty_stream`, `model_not_ready`, `internal_error`.

## Limits and validation summary

| Rule | Value |
|---|---|
| `text` / `input` | trimmed; 1–6000 characters |
| `instruct` / `instructions` | trimmed; ≤ 500 characters; required in design mode |
| Reference clip (`/clone`, `/v1/voices`) | 16-bit PCM WAV (mono or stereo), **3–10 s**, ≤ 12 MB |
| Reference transcript (`ref_text`) | optional; ≤ 1000 characters |
| Imported prompt file | ≤ 25 MB; `VoiceClonePrompt.load`-readable in live mode |
| Saved prompts | ≤ 128; names 1–32 chars `[A-Za-z0-9][A-Za-z0-9 _-]*`, no trailing space/`_`/`-`, unique case-insensitively |
| Batch | 1–16 rows per request |
| Language | empty/`null` = language-agnostic; otherwise a code or full name from the official 646-entry roster |
| `response_format` | `wav`, `pcm`, `mp3`, `flac`, `ogg` — the last three only when the server's `soundfile` build supports them (`/health.formats`) |

Numeric controls (defaults / accepted range, inclusive):

| Field | Default | Range |
|---|---|---|
| `num_step` | `32` | integer 4–128 |
| `guidance_scale` | `2.0` | 0–10 |
| `t_shift` | `0.1` | 0.01–1 |
| `layer_penalty_factor` | `5.0` | 0–20 |
| `position_temperature` | `5.0` | 0.1–20 |
| `class_temperature` | `0.0` | 0–2 |
| `speed` | `null` | 0.5–2 (optional) |
| `duration` | `null` | 0.5–300 s (optional; overrides `speed`) |
| `pad_duration` | `0.1` | 0–2 s |
| `fade_duration` | `0.1` | 0–2 s |
| `audio_chunk_duration` | `15.0` | 2–120 s |
| `audio_chunk_threshold` | `30.0` | 1–600 s |
| `seed` | `null` | integer 0–(2^63−1), or null |

Booleans: `denoise=true`, `preprocess_prompt=true`, `postprocess_output=true`,
`normalize_text=false`. What each field means is documented in
[`model-notes.md`](model-notes.md) §6.

---

## Studio API

### `GET /`

Service card.

```json
{"name": "OmniVoice Studio API", "version": "1.0.0", "docs": "/docs", "health": "/health", "model": "k2-fsa/OmniVoice"}
```

### `GET /health`

Readiness and capability report. **200** when the engine is loaded (or in
MOCK mode), **503** while loading or after a load failure (with `detail`).

```json
{
  "status": "ok",
  "model_loaded": true,
  "device": "Tesla T4",
  "dtype": "float16",
  "mode": "live",
  "model": "k2-fsa/OmniVoice",
  "sample_rate": 24000,
  "version": "1.0.0",
  "formats": ["wav", "pcm", "mp3", "flac", "ogg"],
  "capabilities": ["clone", "design", "auto", "prompt-library", "stream-progressive",
                   "websocket", "batch", "normalize", "full-decoding-controls", "openai-compatible"],
  "languages_count": 646,
  "prompts_count": 3,
  "asr_model": "whisper auto (not loaded until needed)",
  "flashinfer": false,
  "limits": {"max_text_chars": 6000, "max_batch_items": 16, "min_ref_seconds": 3,
             "max_ref_seconds": 10, "max_audio_mb": 12}
}
```

In MOCK mode `mode` is `"mock"`, `device`/`dtype` are `"mock"`, and `asr_model`
is `"not used in mock"`. When loading fails in live mode, `status` is
`"degraded"`, `model_loaded` is `false` and `detail` holds the load error.

### `GET /languages`

The official 646-entry OmniVoice language table.

```json
{"languages": [{"code": "en", "name": "English", "iso": "eng"}, "…646 total"], "count": 646}
```

### `GET /design-options`

Voice-design vocabulary plus defaults, validation ranges, formats and the
honest streaming description.

```json
{
  "categories": [
    {"key": "gender", "label": "Gender", "hint": "Speaker gender",
     "options": [{"value": "male", "label": "Male", "zh": "男"},
                 {"value": "female", "label": "Female", "zh": "女"}]}
  ],
  "nonverbal_tags": ["[laughter]", "[sigh]", "…13 total"],
  "defaults": {"num_step": 32, "guidance_scale": 2.0, "t_shift": 0.1, "…": "…"},
  "ranges": {"num_step": [4, 128], "guidance_scale": [0, 10], "…": "…"},
  "formats": ["wav", "pcm"],
  "streaming": {"mode": "sentence-progressive", "frame_level": false},
  "sample_rate": 24000
}
```

Category keys: `gender`, `age`, `pitch`, `style` (whisper), `accent`
(10 English accents), `dialect` (12 Chinese dialects). Option values are the
exact strings to put in `instruct`.

### Saved voice prompts

Prompt metadata object (returned inside `prompt`, in `/prompts`, and in
`/v1/voices`):

```json
{
  "id": "9f2c1ab34cd5",
  "name": "Studio Narrator",
  "language": "en",
  "ref_text": "Exact words spoken in the reference clip.",
  "duration": 5.02,
  "created_at": 1787123456.78,
  "mock": false,
  "source": "upload",
  "instruct": ""
}
```

`id` is 12 lowercase hex characters. `source` is `upload` (`/clone`),
`import` (`/prompts/import`) or `openai-api` (`/v1/voices`). In live mode the
audio is a real `VoiceClonePrompt` saved as `<PROMPT_DIR>/<id>.pt`; in MOCK
mode it is `<id>.mock.json`, not a loadable checkpoint.

#### `GET /prompts`

```json
{
  "prompts": ["…PromptMeta, newest first…"],
  "count": 1,
  "mock": false,
  "note": "Prompts live on this notebook's disk. Download .pt files to keep them across sessions."
}
```

#### `POST /clone`

Multipart form:

| Field | Required | Notes |
|---|---|---|
| `audio` | yes | 3–10 s, ≤ 12 MB, 16-bit PCM WAV file |
| `name` | no | 1–32 chars, must start alphanumeric; default `voice_<HHMMSS>` |
| `ref_text` | no | exact transcript ≤ 1000 chars; **omit to let Whisper auto-transcribe** in live mode |
| `language` / `lang` | no | language code/name for library metadata (either name is accepted) |
| `consent` | **yes** | must be true/`1`/`on`; otherwise `403 consent_required` |

Returns **200** `{"prompt": PromptMeta, "registered": true, "mock": false}`.
Errors: `400 invalid_audio` / `invalid_duration` / `empty_audio` /
`invalid_prompt_name` / `transcript_too_long` / `unsupported_language`,
`403 consent_required`, `409 prompt_name_taken` / `prompt_limit_reached`,
`413 audio_too_large`, `500 reference_processing_failed` (live Whisper or model
failure — check the notebook log). In MOCK mode the transcript defaults to
`"Mock auto-transcript (MOCK mode does not run Whisper)."`.

```bash
curl -X POST "$BASE/clone" \
  -F "audio=@reference.wav" -F "name=Studio Narrator" -F "language=en" \
  -F "ref_text=Exact words in the clip." -F "consent=true"
```

#### `POST /prompts/import`

Multipart: `file` (a `.pt` saved by `VoiceClonePrompt.save()`), optional
`name`, and required `consent`. Returns **201** with the same shape as
`/clone`. In live mode the file is validated with `VoiceClonePrompt.load`
before it is stored (`400 invalid_prompt_file` if unreadable). The imported
prompt's `language` is `null`, `duration` is `0.0` and `ref_text` is read from
the object when available. Other errors: `empty_file`, `file_too_large`
(413), `consent_required` (403), name errors.

#### `GET /prompts/{prompt_id}/download`

- Live: raw `.pt` bytes, `application/octet-stream`, `Content-Disposition:
  attachment; filename="<sanitised-name>.pt"`, `X-OmniVoice-Mock: 0`.
- MOCK: the placeholder JSON, `application/json`, filename
  `"<sanitised-name>.mock.json"`, `X-OmniVoice-Mock: 1`. It is **not** a
  loadable PyTorch checkpoint.
- `404 prompt_not_found`; `410 prompt_file_missing` if the `.pt` disappeared
  from disk.

#### `DELETE /prompts/{prompt_id}`

Returns `{"id": "9f2c1ab34cd5", "deleted": true}` or `404 prompt_not_found`.
Removes the metadata and the `.pt` / placeholder file.

### `POST /normalize`

Preview the opt-in upstream text normalizer (numbers, dates, currency, …).
Body: `{"text": "Pay ₹1,250 by 5 pm", "language": "en"}` (`lang` accepted as an
alias; language may be null). Returns:

```json
{"text": "Pay ₹1,250 by 5 pm", "language": "en", "normalized": "Pay ₹1,250 by 5 pm", "mock": true}
```

In MOCK mode `normalized` equals the input and `mock` is `true` (no
normalization is performed). In live mode the upstream normalizer requires
`omnivoice[tn]` and errors return `400 normalization_unavailable` (for
example `pynini`/WeTextProcessing missing). Empty text → `422 empty_text`;
over 6000 chars → `422 text_too_long`; unknown language → `400
unsupported_language`.

### `POST /tts`

Synthesize speech from JSON. Body fields:

| Field | Type | Default | Notes |
|---|---|---|---|
| `text` | string | — | required, 1–6000 chars after trimming |
| `mode` | string | `"auto"` | `auto`, `design` or `clone` |
| `language` | string \| null | `null` | code or full name; empty/null = language-agnostic |
| `instruct` | string \| null | `null` | required for `design` (non-empty, ≤ 500); optional extra delivery direction for `clone`; ignored for `auto` |
| `prompt_id` | string \| null | `null` | required for `clone`; must name a saved prompt; ignored otherwise |
| `normalize_text` | bool | `false` | normalize `text` before generation (`omnivoice[tn]`) |
| decoding / sampling / timing / long-form / output controls | see table above | | |
| `response_format` | string | `"wav"` | `wav`, `pcm`, `mp3`, `flac`, `ogg` (installed ones only) |

Mode rules:

- **auto** — `instruct` is cleared and `prompt_id` is ignored; the model picks
  a voice.
- **design** — needs a non-empty `instruct` (`400 missing_instruct`);
  `prompt_id` is ignored.
- **clone** — needs an existing saved `prompt_id` (`400 missing_prompt`,
  `404 prompt_not_found`); the saved prompt is loaded as `voice_clone_prompt`
  and optional `instruct` is passed along with it.

Response is the encoded audio with `Content-Type` from the format
(`audio/wav`, `audio/pcm`, `audio/mpeg`, `audio/flac`,
`audio/ogg; codecs=opus`) and headers:

| Header | Example | Meaning |
|---|---|---|
| `X-OmniVoice-Mock` | `0` / `1` | `1` = synthetic MOCK tone |
| `X-OmniVoice-Mode` | `design` | Resolved mode |
| `X-OmniVoice-Format` | `wav` | Returned container |
| `X-OmniVoice-Seconds` | `3.210` | PCM duration |
| `X-OmniVoice-Sample-Rate` | `24000` | Samples per second |
| `X-OmniVoice-Language` | `en` | Present only when a language was set |
| `Content-Disposition` | `inline; filename="omnivoice-design.wav"` | Suggested filename |
| `Cache-Control` | `no-store` | Responses are never cached |

`pcm` responses are raw `s16le` mono 24 kHz with no header.

```bash
curl -X POST "$BASE/tts" -H "Content-Type: application/json" -d '{
  "text": "Hello from the signal room.",
  "mode": "design",
  "instruct": "female, young adult, moderate pitch, british accent",
  "language": "en",
  "num_step": 32,
  "seed": 42,
  "response_format": "wav"
}' --output take.wav
```

### `POST /tts/stream` — sentence-progressive PCM

Same JSON body as `/tts` (the `response_format` field is validated but the
stream is always raw PCM). If the engine is not ready the request fails with
`503 model_not_ready` **before** streaming starts; ordinary validation errors
are JSON too.

On success the response is `Content-Type: audio/pcm` with:

| Header | Value |
|---|---|
| `X-Sample-Rate` | `24000` |
| `X-Channels` | `1` |
| `X-Sample-Width` | `2` (bytes, signed little-endian) |
| `X-OmniVoice-Stream-Mode` | `sentence-progressive` |
| `X-OmniVoice-Mock` | `0` / `1` |
| `X-OmniVoice-Mode` | resolved mode |
| `Cache-Control` | `no-store` |

The body is raw `s16le` mono PCM. The server splits the text into
sentence/paragraph segments, decodes **each segment in full**, then emits it
(sliced into ~250 ms pieces) before decoding the next segment. Playback can
therefore begin once the first sentence is decoded — **this is not
frame-level streaming**, and there is no partial audio before the first
sentence finishes. Bytes may end on odd boundaries between network reads;
clients must align to 2-byte samples. See the WebSocket section if you need
contexts, cancellation or binary framing.

### `POST /tts/batch`

Renders 1–16 rows sequentially and returns one ZIP only after all rows finish.
Body: `{"items": [BatchItem, …]}` where each item is a `/tts` body plus an
optional string `id`. Each row may use a different mode; clone rows need an
existing `prompt_id`.

Response: `application/zip` (`X-OmniVoice-Mock`, `Content-Disposition:
attachment; filename="omnivoice-batch.zip"`). The archive is stored
uncompressed and contains one audio file per row plus `manifest.json`:

```json
{
  "model": "k2-fsa/OmniVoice",
  "mock": true,
  "items": [
    {
      "id": "welcome",
      "file": "welcome.wav",
      "mode": "auto",
      "language": "en",
      "text": "Welcome to OmniVoice Studio. One model, every voice.",
      "prompt_id": null,
      "format": "wav",
      "seconds": 3.6,
      "mock": true
    }
  ]
}
```

File names come from `id` sanitised to `[A-Za-z0-9._-]` (max 64 chars, empty →
`row_<N>` with N = row position), with `_2`, `_3`, … appended for duplicates
(case-insensitive). `manifest.json` records the final `id` and `file` name.

Whole-batch validation happens before rendering: an invalid row returns a JSON
error whose message starts with `Row <N>: ` (for example `Row 2: Voice Design
needs an instruction…`) and **no ZIP is produced**. Pydantic schema errors on
an item return `422 invalid_request` naming the field (e.g.
`items.1.text`). Empty `items` → `400 empty_batch`; more than 16 rows → `400
batch_too_large`. This is not progressive streaming; nothing downloads until
the last row is encoded.

---

## OpenAI-compatible API

These routes accept the OpenAI speech-client shapes and are authenticated by
the same optional `X-API-Key` header.

### `GET /v1/models`

```json
{"object": "list", "data": [{"id": "omnivoice", "object": "model", "owned_by": "k2-fsa",
  "created": 0, "metadata": {"version": "1.0.0", "license": "weights CC-BY-NC; code Apache-2.0"}}]}
```

### `POST /v1/audio/speech`

JSON body:

| Field | Type | Default | Notes |
|---|---|---|---|
| `model` | string | `"omnivoice"` | accepted for client compatibility |
| `input` | string | — | required, non-empty |
| `voice` | string | `"auto"` | see resolution below |
| `response_format` | string | **`"mp3"`** | `wav`, `pcm`, `mp3`, `flac`, `ogg`, `opus` (mapped to Ogg/Opus); the encoder must be installed |
| `stream_format` | string | `"audio"` | `audio` or `sse` |
| `speed` | float | `1.0` | 0.5–2 |
| `instructions` / `instruct` | string \| null | `null` | design instruction or extra clone direction |
| `prompt_id` | string \| null | `null` | forces clone mode with that saved prompt |
| `language` / `lang` | string \| null | `null` | language code/name |
| `normalize_text`, `num_step`, `guidance_scale`, `t_shift`, `layer_penalty_factor`, `position_temperature`, `class_temperature`, `denoise`, `preprocess_prompt`, `postprocess_output`, `audio_chunk_duration`, `audio_chunk_threshold`, `pad_duration`, `fade_duration`, `duration`, `seed` | | same defaults/ranges as `/tts` | OmniVoice extensions |

Voice resolution, in order:

1. `prompt_id` is set → **clone** with that saved prompt; `instructions` is
   forwarded as optional delivery direction. Unknown id → `404
   prompt_not_found`.
2. `voice: "design"` → **design**; `instructions`/`instruct` must be non-empty
   (`400 missing_instruct`).
3. `voice: "clone"` with no `prompt_id` → `400 missing_prompt` ("voice=clone
   needs prompt_id").
4. `voice: ""` or `"auto"` → **design** if `instructions` is non-empty,
   otherwise **auto**.
5. `voice` equals a saved prompt **id** or **name** (case-insensitive) →
   **clone** with that prompt; `instructions` is optional.
6. `voice` is a familiar OpenAI alias (`alloy`, `ash`, `ballad`, `coral`,
   `echo`, `fable`, `onyx`, `nova`, `sage`, `shimmer`, `verse`, `marin`,
   `cedar`) → mapped to **auto** (or **design** when `instructions` is
   given). These are **not** distinct OmniVoice personas.
7. Anything else → `404 unknown_voice`.

For steps 4 and 6 the response carries `X-OmniVoice-Voice-Alias: <voice> ->
auto` so clients can see that the name was an alias, not a persona.

Output formats: default is `mp3`, so an installed MP3 encoder is required
unless you ask for `wav` or `pcm`. Unknown formats → `400
unsupported_format`; known-but-uninstalled formats → `400 unsupported_format`
with the installed list in `hint`.

Response when `stream_format: "audio"`: the encoded audio bytes with the
format's `Content-Type` and headers `X-OmniVoice-Mode`, `X-OmniVoice-Format`,
`X-OmniVoice-Seconds`, `X-OmniVoice-Sample-Rate`, `X-OmniVoice-Mock`,
`X-OmniVoice-Language` (if set) and `X-OmniVoice-Voice-Alias` (if aliased).

When `stream_format: "sse"`: `text/event-stream` with **one** base64 audio
payload for the whole take, followed by a done event:

```
data: {"type": "speech.audio.delta", "audio": "<base64 of the full encoded audio>"}

data: {"type": "speech.audio.done"}

```

This SSE shape is an OpenAI-client compatibility mode — it sends the complete
audio in one event and is not frame-level streaming. For progressive audio use
`POST /tts/stream` or the WebSocket below.

```bash
curl -X POST "$BASE/v1/audio/speech" -H "Content-Type: application/json" -d '{
  "model": "omnivoice",
  "input": "Hello from an OpenAI-compatible client.",
  "voice": "auto",
  "response_format": "wav",
  "language": "en"
}' --output openai.wav
```

### `GET /v1/voices`

Returns `{"object": "list", "voices": [...]}` containing two fixed entries

```json
{"id": "auto", "object": "voice", "mode": "auto", "note": "Language-agnostic automatic voice"}
{"id": "design", "object": "voice", "mode": "design", "note": "Use with instructions for voice design"}
```

followed by every saved prompt:

```json
{
  "id": "9f2c1ab34cd5", "object": "voice", "name": "Studio Narrator", "mode": "clone",
  "language": "en", "transcript": "…", "seconds": 5.02, "mock": false,
  "meta": {"…full PromptMeta…"}
}
```

### `POST /v1/voices`

Multipart upload that creates a saved prompt (same storage as `/clone`).
Fields: `ref_audio` (file, required), `voice_id` or `name` (optional; falls
back to the uploaded filename stem), `ref_text` (optional), `language` /
`lang` (optional), `consent` (required true). Returns **201**:

```json
{"id": "9f2c1ab34cd5", "object": "voice", "name": "Studio Narrator",
 "mode": "clone", "language": "en", "registered": true, "mock": false}
```

Validation, consent and naming errors match `/clone`.

### `DELETE /v1/voices/{voice_ref}`

`voice_ref` may be a saved prompt id or its name (case-insensitive). Returns
`{"id": "9f2c1ab34cd5", "deleted": true}` or `404 voice_not_found`.

---

## WebSocket `WS /v1/tts/stream`

Low-latency sentence-progressive streaming for adapters that want context ids,
cancellation and ping/pong. If `API_KEY` is set, the handshake must include
`X-API-Key: <key>`; otherwise it is rejected.

Connect to `wss://<host>/v1/tts/stream` (or `ws://127.0.0.1:8000/...`). The
first message from the server is always `metadata`:

```json
{
  "type": "metadata",
  "sample_rate": 24000,
  "encoding": "pcm_s16le",
  "channels": 1,
  "stream_mode": "sentence-progressive",
  "streaming_note": "Audio arrives per sentence/chunk after full decode; not frame-level.",
  "mock": false,
  "max_contexts": 8,
  "max_text_chars": 6000,
  "capabilities": ["…"]
}
```

Client messages are JSON objects:

| `type` | Fields | Meaning |
|---|---|---|
| `speak` | `context_id` (required, non-empty, unique while active), `binary` (optional bool, default `false`), plus any `/tts` fields (`text`, `mode`, `language`, `instruct`, `prompt_id`, controls…) | Validate and start generating in the background. `mode` defaults to `auto`. |
| `cancel` | `context_id` | Mark that context cancelled; its pump stops at the next chunk boundary and ends with `reason: "cancelled"`. |
| `ping` | optional `context_id` | Server replies `pong` (echoing `context_id` if it was a string). |

Server messages:

| `type` | Shape | Notes |
|---|---|---|
| `audio` (JSON, default) | `{"type":"audio","context_id":"c1","audio":"<base64 s16le PCM>"}` | ~250 ms PCM pieces, sent as each sentence is decoded |
| binary frame (`binary: true`) | 4-byte little-endian context-id byte length, UTF-8 context id, then raw s16le PCM bytes | One binary frame per PCM piece |
| `end` | `{"type":"end","context_id":"c1","reason":"eos"\|"cancelled","frames":12,"audio_s":2.4}` | One per `speak`; `frames` counts complete nominal 80 ms frames (2000 samples each), rounded down. The context is released. |
| `pong` | `{"type":"pong", "context_id"?: "…"}` | Reply to `ping` |
| `error` | `{"type":"error","context_id": "…"\|null,"code":"…","error":"…","hint"?: "…"}` | Invalid JSON / non-object / unknown type / invalid `speak` fields |

Limits: up to **8** active contexts per socket (a ninth returns `429
too_many_contexts`); reusing an active `context_id` returns `400
invalid_request`. Speak payloads are validated with exactly the same rules as
`POST /tts`; errors arrive as an `error` message rather than closing the
socket. Message types are case-sensitive and binary client messages are
rejected with an `invalid_request` error. Closing the socket cancels all
active contexts.

Example exchange:

```json
→ {"type":"speak","context_id":"c1","text":"Hello there. This is the second sentence.","mode":"auto","language":"en"}
← {"type":"audio","context_id":"c1","audio":"…base64…"}
← {"type":"audio","context_id":"c1","audio":"…base64…"}
← {"type":"end","context_id":"c1","reason":"eos","frames":58,"audio_s":4.83}
→ {"type":"ping","context_id":"c1"}
← {"type":"pong","context_id":"c1"}
```

Audio still arrives **after each sentence is fully decoded** — the WebSocket
adds context management and cancellation, not frame-level streaming.
