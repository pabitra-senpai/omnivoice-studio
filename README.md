# OmniVoice Studio

[![Live site](https://img.shields.io/badge/live-pabitra--senpai.github.io%2Fomnivoice--studio-c8f560)](https://pabitra-senpai.github.io/omnivoice-studio/)
[![CI](https://github.com/pabitra-senpai/omnivoice-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/pabitra-senpai/omnivoice-studio/actions/workflows/ci.yml)
[![Deploy site](https://github.com/pabitra-senpai/omnivoice-studio/actions/workflows/deploy.yml/badge.svg)](https://github.com/pabitra-senpai/omnivoice-studio/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/code-MIT-5be4e8)](LICENSE)
[![Upstream code: Apache-2.0](https://img.shields.io/badge/upstream%20code-Apache--2.0-8e99ac)](https://github.com/k2-fsa/OmniVoice)
[![Weights: CC-BY-NC](https://img.shields.io/badge/weights-CC--BY--NC-ffd166)](https://huggingface.co/k2-fsa/OmniVoice)

**🌐 Live website:** <https://pabitra-senpai.github.io/omnivoice-studio/>

[![Open in Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/pabitra-senpai/omnivoice-studio/blob/main/notebooks/omnivoice_colab.ipynb)
[![Kaggle notebook](https://img.shields.io/badge/Kaggle-notebook-20BEFF?logo=kaggle&logoColor=white)](notebooks/omnivoice_kaggle.ipynb)

Both **Google Colab** and **Kaggle** are supported. Use whichever free T4 GPU you
can get; the notebooks start the same backend and print the same kind of tunnel URL.

A browser studio for **OmniVoice** — voice cloning, voice design and auto voice in
**646 languages** — with every decoding, sampling, timing and long-form control exposed.
The website is a static PWA; the model runs on a **free Colab or Kaggle T4 GPU** through a
small FastAPI wrapper that you start from the included notebooks.

> Independent project. Not affiliated with, sponsored by or endorsed by k2-fsa or Xiaomi.
> Upstream code is Apache-2.0; the pretrained weights are **CC-BY-NC (non-commercial)**.
> See [Licence and responsible use](#licence-and-responsible-use).

---

## Overview

**OmniVoice Studio** is a complete, free web studio for the open-weight OmniVoice
model. From the browser you can use voice cloning, voice design and auto voice in
646 languages. The hosted site is only a static frontend: run the notebook in your
own free Colab or Kaggle T4 runtime, then paste the public URL it prints into the
site's **Connect** dialog.

- **Three modes:** Voice Cloning (reference clip plus optional transcript/Whisper),
  Voice Design (gender, age, pitch, whisper, 10 English accents, 12 Chinese dialects)
  and Auto.
- **Full controls:** `num_step`, `guidance_scale`, `t_shift`, temperatures, layer
  penalty, denoise, pre/postprocessing, pad/fade, speed/duration, long-form chunking
  and seed — all in the settings drawer.
- **Inline tools:** 13 non-verbal tags, pinyin tone and CMU phoneme helpers, and a
  text-normalization preview.
- **Progressive streaming:** audio arrives once each sentence finishes decoding —
  honestly labelled **sentence-progressive**, not frame-level streaming.
- **Voice library:** use, download, import and delete saved prompts. The notebook
  disk is temporary, so download any prompts you want to keep.
- **Batch:** 1–16 JSONL rows → one ZIP with `manifest.json`. Any invalid row fails
  validation up front with a `Row N: …` error, and no partial ZIP is produced.
- **Developer API:** OpenAI-compatible `/v1/audio/speech` and `/v1/voices`, plus
  WebSocket `/v1/tts/stream`.
- **MOCK mode:** `MOCK=1` lets you test the UI without a GPU. Every audio response
  is a clearly labelled synthetic tone — never real speech.
- **Distinct design:** a “signal room” concept — deep ink surfaces, acid-lime and
  aqua accents, Space Grotesk / Inter / JetBrains Mono, a persistent sidebar shell,
  and a custom stage orb and waveform. It is not a reskin or copy of another voice
  studio.

**Verification:** the backend's 29 tests (MOCK mode), frontend lint, 85 tests and
production build were actually run in this repository. Real OmniVoice inference on
a GPU, running the Colab/Kaggle notebooks, Whisper auto-transcription,
MP3/FLAC/OGG encoding and manual browser interaction could not be verified here.
See [Verification status](#verification-status) for details.

---

## What you get

### Studio

- **Three voice routes**
  - **Clone** — upload a 3–10 s WAV reference clip, name it, optionally add its exact transcript
    (leave empty to let Whisper auto-transcribe in live mode). A consent checkbox is required.
  - **Design** — build an `instruct` string from official attributes or type your own, then
    combine with any language.
  - **Auto** — let the model choose a voice; no prompt or instruction is sent.
- **646 languages** from the official upstream table, selectable by search or name/code.
- **Inline script helpers** — 13 non-verbal tags (e.g. `[laughter]`, `[sigh]`), pinyin tone
  markers for Chinese, CMU phoneme overrides for English, and a server-side text-normalization
  preview (`POST /normalize`).
- **Full generation controls** — every exposed OmniVoice parameter in a tabbed settings drawer
  (Decode, Sampling, Timing, Long-form, Post, Output), with defaults/reset buttons, validation
  ranges and a random seed control.
- **Long-form chunking** — tune `audio_chunk_duration` and `audio_chunk_threshold` for long scripts.
- **Sentence-progressive streaming** — raw 24 kHz mono s16le PCM chunks played as each sentence
  finishes decoding. Not frame-level streaming; the UI says so.
- **Output stage** — real waveform/player, WAV download, metadata (mode, format, duration, seed),
  and local take history metadata (max 24; replay restores the draft, then press Generate).
- **Voice library** — saved prompts with use/download/import/delete (two-step confirm), stored on
  the notebook disk under `PROMPT_DIR` (max 128 prompts).
- **Batch view** — paste/upload JSONL (1–16 rows), validate, run, and download one ZIP with audio
  files plus `manifest.json`. Rows are validated first; any invalid row fails the whole request
  with a `Row N: …` message and **no partial ZIP** is produced.

### API

- **Studio API** — `/health`, `/languages`, `/design-options`, `/tts`, `/tts/stream`,
  `/tts/batch`, `/normalize`, `/clone`, `/prompts`, `/prompts/import`,
  `/prompts/{id}/download`, `DELETE /prompts/{id}`.
- **OpenAI-compatible API** — `GET /v1/models`, `POST /v1/audio/speech`,
  `GET/POST /v1/voices`, `DELETE /v1/voices/{voice_ref}`.
- **WebSocket** — `WS /v1/tts/stream` with `speak`, `cancel`, `ping`, JSON/base64 or binary
  audio frames, and up to 8 concurrent contexts.
- **Interface docs:** `GET /docs` (Swagger UI) and `/openapi.json`.
- **Optional `API_KEY`** — when set, every HTTP request and WebSocket handshake needs
  `X-API-Key`.

Full request/response details, limits and examples: [`docs/api.md`](docs/api.md).

### The “signal room” interface

A dedicated app-shell UI rather than a single hero page: persistent sidebar on desktop,
sticky header + bottom tab bar on mobile, hash routes `#studio`, `#library` and `#batch`.
Semantic colour tokens, light/dark themes, accessible tabs/dialogs/drawers, reduced-motion
support and a local service worker for the built PWA. Design rationale and token table:
[`web/DESIGN.md`](web/DESIGN.md).

---

## Run it on a free GPU

1. Open and run the notebook top to bottom:
   - **Google Colab:** <https://colab.research.google.com/github/pabitra-senpai/omnivoice-studio/blob/main/notebooks/omnivoice_colab.ipynb>
     — choose **Runtime ▸ Change runtime type ▸ T4 GPU**.
   - **Kaggle:** open [`notebooks/omnivoice_kaggle.ipynb`](notebooks/omnivoice_kaggle.ipynb)
     in a new Kaggle notebook with **Accelerator = GPU (T4)** and **Internet = On**.
2. The notebook clones this repository, installs PyTorch CUDA wheels, `omnivoice[tn]` and the
   backend requirements, starts the FastAPI server, and opens a `cloudflared` quick tunnel.
3. Copy the `https://….trycloudflare.com` URL printed by the tunnel cell.
4. Open <https://pabitra-senpai.github.io/omnivoice-studio/>, click **Connect**, paste the URL
   (and the same `API_KEY` if you set one), and verify `/health`.

**Free-tier honesty**

- The tunnel URL changes on **every run**; you must paste the new URL each session.
- Notebook sessions time out and GPU quota is limited. Keep the tab open while using the site.
- The first live run downloads several GB of wheels and model weights and can take several minutes.
- Saved prompts live on the notebook disk and disappear when the runtime is recycled — download
  the `.pt` files you want to keep from **Voice library** and re-import them later.
- **Colab persistence option:** set `MOUNT_DRIVE = True` in the Colab configuration cell to mount
  Google Drive and store prompts in `/content/drive/MyDrive/omnivoice-prompts` across runtime resets.
  Kaggle users can keep the repository output or download the `.pt` files.
- Only clone voices you own or have explicit permission to use; disclose synthetic speech.

---

## Local development

Requires Python 3.10+ (tested locally on Python 3.14) and Node 20+ (tested locally on Node 24).

### Backend (MOCK mode, no GPU needed)

From the repository root:

```bash
python -m pip install -r backend/requirements-dev.txt
MOCK=1 python -m uvicorn backend.server:app --host 0.0.0.0 --port 8000
# health check: http://127.0.0.1:8000/health
# interactive API docs: http://127.0.0.1:8000/docs
```

Run the backend test suite (forces `MOCK=1`, needs no GPU, torch, audio files or network):

```bash
python -m pytest backend/tests -q
```

`MOCK=1` returns a deterministic synthetic chord, marks every response with
`X-OmniVoice-Mock: 1`, and stores placeholder prompts (`.mock.json`). It is for UI development
and tests only — never speech.

### Frontend

```bash
cd web
npm install
npm run dev       # http://localhost:5173/omnivoice-studio/
npm run lint
npm test          # vitest run: 10 files, 85 tests
npm run build     # tsc -b && vite build → web/dist
npm run preview
```

The Vite base is `/omnivoice-studio/` for GitHub Pages. The dev server proxies nothing; connect
the UI to `http://127.0.0.1:8000` from the Connect dialog (CORS defaults to `*`).

### Connecting the website to a local MOCK server

Run both processes above, open the dev server URL, click **Connect**, enter
`http://127.0.0.1:8000`, and verify. A persistent amber **Mock** banner appears everywhere
because the server reports `mode: "mock"`.

---

## Configuration (backend environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `MOCK` | off | `1`/`true`/`yes`/`on` → clearly-labelled synthetic server; no model or GPU. |
| `OMNIVOICE_MODEL` | `k2-fsa/OmniVoice` | Hugging Face model id passed to `OmniVoice.from_pretrained`. |
| `DEVICE` | `auto` | `auto`, `cuda:N`, `cpu` or `mps`. `auto` prefers CUDA, then MPS, then CPU. |
| `DTYPE` | `auto` | `auto` (fp16 on CUDA, fp32 otherwise), `fp16`, `bf16` or `fp32`. |
| `ASR_MODEL_NAME` | upstream default | Whisper model used when a reference clip has no transcript. |
| `ASR_DEVICE` | upstream default | Device for Whisper, e.g. `cpu` or `cuda:1`. |
| `ENABLE_FLASHINFER` | off | Opt-in acceleration kernels **only if `flashinfer` is already installed**; not installed by the notebooks. |
| `HF_HUB_OFFLINE` | off | Reuse cached weights after the first successful run. |
| `API_KEY` | unset | When set, all HTTP requests and WebSocket handshakes require `X-API-Key: <key>`. |
| `ALLOWED_ORIGINS` | `*` | Comma-separated CORS origins (credentials disabled). |
| `PROMPT_DIR` | `<repo>/data/prompts` | Where saved prompts and metadata are stored. |

The notebooks set these through a clearly commented configuration cell. The backend image/loading
behaviour, payload details and live-vs-mock table are in [`backend/README.md`](backend/README.md).

### Live GPU requirements (upstream, not locally verified)

The notebooks install the stack documented by upstream OmniVoice:

```bash
# 1) PyTorch for CUDA 12.8
pip install torch==2.8.0+cu128 torchaudio==2.8.0+cu128 \
  --extra-index-url https://download.pytorch.org/whl/cu128
# 2) OmniVoice
pip install "omnivoice[tn]"
# 3) Replace any stale/mismatched torchvision with the exact wheel for torch 2.8.0+cu128
pip uninstall -y torchvision
pip install --force-reinstall --no-deps --no-cache-dir torchvision==0.23.0+cu128 \
  --extra-index-url https://download.pytorch.org/whl/cu128
```

**Troubleshooting `operator torchvision::nms does not exist`:** a preinstalled torchvision was
built for a different torch. `torchvision==0.23.0+cu128` is the matching wheel for
`torch==2.8.0+cu128`. Run the uninstall and force-reinstall commands above, then **restart the
runtime** (Colab: Runtime ▸ Restart session; Kaggle: restart kernel) and run from the top. The
notebooks do this automatically and verify `torchvision.ops.nms` plus
`from transformers import HiggsAudioV2TokenizerModel` in a fresh Python process before importing
into the notebook kernel.

The upstream README does **not** state a specific VRAM requirement; the notebooks target a
16 GB T4 because that is the common free GPU, not because a fit was verified here. Check peak
memory on your first live run. Upstream performance numbers (including RTF and FlashInfer
benchmarks) and all sources are recorded in [`docs/model-notes.md`](docs/model-notes.md).

---

## API cheat sheet

All errors use one JSON envelope:
`{"error": {"code": "...", "message": "...", "hint": "..."}}`. Generation routes return
`503 model_not_ready` while the model is loading.

```bash
BASE="https://your-tunnel.trycloudflare.com"
# Optional when API_KEY is set: -H "X-API-Key: $API_KEY"

# Health and capabilities
curl "$BASE/health"
curl "$BASE/languages" | head -c 400
curl "$BASE/design-options" | head -c 400

# Voice Design → WAV
curl -X POST "$BASE/tts" -H "Content-Type: application/json" -d '{
  "text": "Hello from the signal room.",
  "mode": "design",
  "instruct": "female, young adult, moderate pitch, british accent",
  "language": "en",
  "num_step": 32,
  "seed": 42,
  "response_format": "wav"
}' --output design.wav

# Save a reusable clone prompt (multipart; consent is mandatory)
curl -X POST "$BASE/clone" \
  -F "audio=@reference.wav" -F "name=Studio Narrator" -F "language=en" \
  -F "ref_text=Exact words spoken in the clip." -F "consent=true"

# Clone with the saved prompt
curl -X POST "$BASE/tts" -H "Content-Type: application/json" -d '{
  "text": "This is my cloned studio voice.",
  "mode": "clone",
  "prompt_id": "<prompt id from /clone>",
  "response_format": "wav"
}' --output clone.wav

# OpenAI-compatible speech (request WAV unless MP3 encoder is installed)
curl -X POST "$BASE/v1/audio/speech" -H "Content-Type: application/json" -d '{
  "model": "omnivoice",
  "input": "Hello from an OpenAI-compatible client.",
  "voice": "auto",
  "response_format": "wav",
  "language": "en"
}' --output openai.wav
```

Notes:

- Default OpenAI format is **`mp3`**; request `wav`/`pcm` (always available) or install an
  encoder for `mp3`/`flac`/`ogg`/`opus`. Check `GET /health → formats`.
- OpenAI voice resolution: `auto` → auto (or design with `instructions`), `design` → design,
  `clone` + `prompt_id` → clone, a saved prompt id/name → clone. Familiar OpenAI voice names
  (`alloy`, `nova`, …) are **aliases to auto**, flagged by `X-OmniVoice-Voice-Alias` — they are
  not distinct OmniVoice personas.
- `stream_format: "sse"` sends the complete audio base64 in one delta plus a done event; it is a
  client compatibility shape, not progressive streaming. Use `/tts/stream`, the WebSocket, or the
  studio's progressive toggle for per-sentence playback.
- Batch: `POST /tts/batch` with `{"items": [...]}` (1–16 `/tts`-shaped rows, optional `id`) returns
  an uncompressed ZIP containing audio files and `manifest.json`. Any invalid row → JSON error
  prefixed `Row N: …` and no ZIP.

Complete reference: [`docs/api.md`](docs/api.md). Model facts and parameter meanings:
[`docs/model-notes.md`](docs/model-notes.md). Swagger UI is served by the backend at `/docs`.

---

## Repository layout

```text
omnivoice-studio/
├── backend/                  FastAPI wrapper, validation, prompts, OpenAI + WS surfaces
│   ├── server.py             Studio API routes
│   ├── openai_api.py         OpenAI-compatible routes
│   ├── ws.py                 WebSocket /v1/tts/stream
│   ├── engine.py             Live OmniVoice loader vs labelled MOCK engine
│   ├── config.py             Official language table loading, ranges, defaults, tags
│   ├── languages.json        Official 646-language table
│   ├── tests/                pytest suite (MOCK mode)
│   └── README.md             Environment variables, limits, live/mock behaviour
├── web/                      React 19 + Vite 6 + TypeScript + Tailwind PWA
│   ├── src/                  App shell, features/{studio,library,batch,connect}, lib, styles
│   ├── DESIGN.md             Design system and honest-label rationale
│   └── public/               PWA manifest, service worker, icons, OG image
├── notebooks/
│   ├── omnivoice_colab.ipynb Free Colab T4 notebook + tunnel
│   └── omnivoice_kaggle.ipynb Free Kaggle T4 notebook + tunnel
├── docs/
│   ├── api.md                Complete API reference
│   └── model-notes.md        Verified model facts, sources, licensing, limits
├── .github/workflows/        CI (tests + build) and GitHub Pages deploy
├── LICENSE                   MIT (this project's own code)
└── NOTICE.md                 Third-party licences, disclaimers, responsible use
```

---

## Verification status

Verified locally on 2026-12-19 (Termux, Python 3.14, Node 24) in **MOCK mode**:

- `python -m pytest backend/tests -q` → **29 passed** — covers health, 646 languages, design
  options, `/tts` and validation, `/tts/stream`, `/normalize`, `/clone`, prompt lifecycle and
  import, `/tts/batch`, OpenAI `/v1/models`, `/v1/audio/speech`, `/v1/voices`, and WebSocket
  `speak`/`cancel`/`ping`/binary frames.
- `cd web && npm run lint` → clean.
- `cd web && npm test` → **10 files, 85 tests passed**.
- `cd web && npm run build` → TypeScript + Vite production build succeeded with base
  `/omnivoice-studio/`.
- Notebook JSON is valid and code cells compile after stripping notebook magic lines.

**Not verified here (honest gaps):**

- Installing `torch 2.8.0+cu128` / `torchvision 0.23.0+cu128` / `omnivoice[tn]`, loading real weights, or running GPU/CPU/MPS
  inference.
- Executing the Colab or Kaggle notebooks, the `cloudflared` tunnel, or live Whisper
  auto-transcription. Treat the first live notebook run as needing normal troubleshooting
  (read `/tmp/omnivoice_server.log`; `/health` exposes load errors).
- Whether a free 16 GB T4 fits the model, real audio quality, or output encoding through
  `soundfile` (locally only `wav` and `pcm` were available; MP3/FLAC/OGG/Opus require an
  installed encoder).
- Real-browser manual interaction; UI behaviour was covered by unit tests, type-checking, lint
  and the production build.
- GitHub Actions runs and live Pages deployment are checked after pushing; see the workflow
  badges and the repository's Actions tab for their actual status.

---

## Licence and responsible use

- **This repository's own code and documentation:** MIT — see [`LICENSE`](LICENSE).
- **Upstream OmniVoice code:** Apache-2.0 — <https://github.com/k2-fsa/OmniVoice>.
- **OmniVoice pretrained weights:** **CC-BY-NC** (non-commercial), per the upstream model card
  (`k2-fsa/OmniVoice`). They are downloaded from Hugging Face by the user at runtime and are not
  bundled or relicensed here.
- **Affiliation:** none — not affiliated with, sponsored by or endorsed by k2-fsa, Xiaomi or the
  OmniVoice authors.
- **No audio watermark** is added by OmniVoice or this studio. Disclose synthetic speech.
- **Consent is mandatory** for every clone/import in the UI and API, but it is the user's
  affirmation. Clone **only** voices you own or have explicit documented permission to use. Do
  not use this project for impersonation, fraud, scams, harassment or disinformation.
- `MOCK=1` audio is a synthetic tone and placeholder prompts are not loadable checkpoints; never
  present MOCK output as speech.

Full third-party notices and the upstream licence/disclaimer quotes:
[`NOTICE.md`](NOTICE.md) and [`docs/model-notes.md`](docs/model-notes.md).

---

## Links

- **Website:** <https://pabitra-senpai.github.io/omnivoice-studio/>
- **Colab notebook:** <https://colab.research.google.com/github/pabitra-senpai/omnivoice-studio/blob/main/notebooks/omnivoice_colab.ipynb>
- **Kaggle notebook:** [`notebooks/omnivoice_kaggle.ipynb`](notebooks/omnivoice_kaggle.ipynb)
- **API reference:** [`docs/api.md`](docs/api.md)
- **Model notes & verification record:** [`docs/model-notes.md`](docs/model-notes.md)
- **Backend guide:** [`backend/README.md`](backend/README.md)
- **Design notes:** [`web/DESIGN.md`](web/DESIGN.md)
- **Upstream model:** <https://huggingface.co/k2-fsa/OmniVoice>
- **Upstream code:** <https://github.com/k2-fsa/OmniVoice>
