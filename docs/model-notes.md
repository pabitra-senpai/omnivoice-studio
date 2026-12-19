# OmniVoice — verified model notes

Everything below was read directly from the official upstream sources on
**2026-12-19** unless a row says "local verification". Nothing here is guessed.
Always re-check the model card before deployment — upstream may change.

## Sources

- Model card: <https://huggingface.co/k2-fsa/OmniVoice>
  (raw README: `https://huggingface.co/k2-fsa/OmniVoice/raw/main/README.md`)
- Upstream code and README: <https://github.com/k2-fsa/OmniVoice>
  (raw README: `https://raw.githubusercontent.com/k2-fsa/OmniVoice/master/README.md`)
- Upstream docs referenced by the README:
  - `docs/voice-design.md` — voice attributes (read 2026-12-19)
  - `docs/generation-parameters.md` — decoding, sampling, timing, long-form (read 2026-12-19)
  - `docs/languages.md` — official 646-language table; a copy is stored as
    `backend/languages.json` (646 entries with `code`, `name`, `iso`)
- This repository's backend (`backend/config.py`, `backend/protocol.py`,
  `backend/engine.py`, `backend/openai_api.py`, `backend/ws.py`) and tests —
  local verification in `MOCK=1` mode.

## 1. Identity and loader

| Field | Value |
|---|---|
| Model name | OmniVoice |
| Hugging Face model id | `k2-fsa/OmniVoice` |
| Python package | `omnivoice` |
| Loader | `from omnivoice import OmniVoice` → `OmniVoice.from_pretrained("k2-fsa/OmniVoice", device_map="cuda:0", dtype=torch.float16)` |
| Saved prompt class | `from omnivoice import VoiceClonePrompt` → `VoiceClonePrompt.load("my_voice.pt")` |
| Prompt creation | `model.create_voice_clone_prompt(ref_audio=..., ref_text=...)` → `prompt.save("my_voice.pt")` |
| Generation | `model.generate(text=..., ...)` → list of `np.ndarray`, shape `(T,)` at **24 kHz** |
| Language coverage | "over 600 languages" (upstream README); the official table contains **646** entries |
| Architecture | Diffusion language-model-style zero-shot TTS (upstream README) |

## 2. Installation (upstream README, read 2026-12-19)

```bash
# Step 1: PyTorch (NVIDIA CUDA 12.8 wheels as documented upstream)
pip install torch==2.8.0+cu128 torchaudio==2.8.0+cu128 --extra-index-url https://download.pytorch.org/whl/cu128
# Step 2: OmniVoice (stable release), or the source install
pip install omnivoice
# Optional text-normalization extra used by this studio's Normalize toggle/preview:
pip install "omnivoice[tn]"
```

**torchvision pairing (notebook fix, updated 2026-12-19):** a Colab run on Python 3.13
raised `RuntimeError: operator torchvision::nms does not exist`, followed by a
`transformers` import failure for `HiggsAudioV2TokenizerModel`. That error comes
from a preinstalled torchvision built against a different torch. Inspecting
`transformers 5.27.1` shows `processing_utils.py` → `image_utils.py` imports
torchvision whenever it is installed, while the OmniVoice wheel (0.2.1) and its
HiggsAudioV2 tokenizer path are audio-only and contain no torchvision references.
The matching wheel is `torchvision==0.23.0+cu128`, which requires `torch==2.8.0`
(cp313 manylinux wheel confirmed on the PyTorch cu128 index). Both notebooks now
remove any stale copy, force-install that exact wheel without dependencies, and
verify it in a fresh Python subprocess before importing into the kernel:

```bash
pip uninstall -y torchvision
pip install --force-reinstall --no-deps --no-cache-dir \
  torchvision==0.23.0+cu128 --extra-index-url https://download.pytorch.org/whl/cu128
# then in a fresh Python process:
# import torch, torchvision
# from torchvision.ops import nms; nms(...)
# from transformers import HiggsAudioV2TokenizerModel
```

A kernel that already tried the failing import keeps old modules in memory, so
restart the runtime (Colab: Runtime ▸ Restart session; Kaggle: restart kernel)
before running from the top. Package metadata and the transformers/omnivoice
import chain were verified here, but the full Colab GPU run after this pin was
still not re-executed in this Termux environment.

Upstream also documents `pip install git+https://github.com/k2-fsa/OmniVoice.git`
and `uv sync`. Apple Silicon uses `device_map="mps"`; Intel Arc XPU uses
`device_map="xpu"` (FlashAttention is unavailable on XPU and falls back to SDPA).

> **Not verified by this project:** installing these packages and running the
> model on a GPU was not possible in the Termux environment. The install lines
> are copied from the upstream README, and the notebooks are built around them.
> Treat the first live notebook run as needing normal troubleshooting.

## 3. Inference modes

### Voice cloning (`mode: "clone"`)

- Uses a 3–10 second reference clip and optionally its exact transcript
  (`ref_text`). Omitting `ref_text` makes the model auto-transcribe with
  Whisper ASR (`asr_model_name=...` / `asr_device=...` can override the model
  and device passed to `from_pretrained`).
- Upstream tips: use a 3–10 s reference clip (longer audio slows inference and
  may degrade quality). For standard pronunciation, the reference audio should
  be in the same language as the target speech; cross-lingual cloning carries
  the reference language's accent.
- Prompts can be created once and reused: `create_voice_clone_prompt(...)` →
  `prompt.save("my_voice.pt")`; later `VoiceClonePrompt.load(...)` and
  `model.generate(text=..., voice_clone_prompt=prompt)`.
- Upstream states cloning is the most stable mode because the model is
  primarily trained on it.
- This studio's `/clone` forwards `instruct` only when the user adds optional
  delivery direction; the cloning prompt is always sent as
  `voice_clone_prompt`.

### Voice design (`mode: "design"`)

- `model.generate(text=..., instruct="female, young adult, high pitch, british accent")`.
- Attributes come in categories, one per category, freely combinable across
  categories; order is normalised internally; English or Chinese words or a
  mix are accepted; case-insensitive.
- Supported attributes from `docs/voice-design.md` (read 2026-12-19):
  - **Gender:** `male`, `female`
  - **Age:** `child`, `teenager`, `young adult`, `middle-aged`, `elderly`
  - **Pitch:** `very low pitch`, `low pitch`, `moderate pitch`, `high pitch`,
    `very high pitch`
  - **Style:** `whisper`
  - **English accent** (effective only for English speech): `american accent`,
    `british accent`, `australian accent`, `canadian accent`, `indian accent`,
    `chinese accent`, `korean accent`, `japanese accent`, `portuguese accent`,
    `russian accent`
  - **Chinese dialect** (effective only for Chinese speech): `河南话`, `陕西话`,
    `四川话`, `贵州话`, `云南话`, `桂林话`, `济南话`, `石家庄话`, `甘肃话`,
    `宁夏话`, `青岛话`, `东北话`
- Upstream caveats: the model is primarily trained for cloning; voice design
  was trained on Chinese and English data only, can generalise to other
  languages, but may be unstable for some low-resource languages or edge
  cases. Some attribute combinations may not work well.
- Unspecified attributes are filled in by the model; `"female"` alone is valid.

### Auto voice (`mode: "auto"`)

- `model.generate(text=...)` with no prompt and no `instruct`; the model
  chooses a voice. This is the only mode where the studio ignores `instruct`
  and `prompt_id`.

This studio does **not** ship a named persona roster. OmniVoice has no
built-in named voices; the Voice library only contains prompts the user
created or imported.

## 4. Inline controls: non-verbal tags and pronunciation

- **Non-verbal tags** (insert directly in `text`, upstream list): `[laughter]`,
  `[sigh]`, `[confirmation-en]`, `[question-en]`, `[question-ah]`,
  `[question-oh]`, `[question-ei]`, `[question-yi]`, `[surprise-ah]`,
  `[surprise-oh]`, `[surprise-wa]`, `[surprise-yo]`, `[dissatisfaction-hnn]`.
- **Pinyin pronunciation control (Chinese):** uppercase pinyin with a tone
  number after the syllable. Upstream example:
  `这批货物打ZHE2出售后他严重SHE2本了，再也经不起ZHE1腾了。`
- **CMU phoneme control (English):** bracket-wrapped ARPAbet tokens with
  stress digits, e.g. `He plays the [B EY1 S] guitar while catching a [B AE1 S] fish.`
  (the helper in the studio inserts bracketed tokens of the form `[B EY1 S]`).
- These inline forms are passed through unchanged, including by the text
  normalizer (upstream: "Inline control syntax (`[laughter]`, `[B EY1 S]`,
  pinyin tone markers) is preserved").

## 5. Text normalization

- Opt-in: `normalize_text=True` on `generate()` / `/tts`.
- Requires the optional extra: `pip install "omnivoice[tn]"` (pulls in
  WeTextProcessing).
- Upstream: Chinese and English use WeTextProcessing; other languages fall
  back to `num2words` for integers. Example benefit: "I have 2345 apples." is
  read correctly instead of digit-by-digit.
- On macOS (Apple Silicon) `pynini` has no wheel; upstream suggests
  `conda install -c conda-forge pynini`.
- This studio exposes the same normalizer as a read-only preview via
  `POST /normalize` (not available in `MOCK=1` — it is a labelled passthrough).

## 6. Generation parameters

Values below were read from `docs/generation-parameters.md` and the upstream
`OmniVoiceGenerationConfig` defaults (2026-12-19). The **accepted ranges** are
this studio's validation bounds (`backend/config.py: RANGES`); upstream may
accept wider inputs. Out-of-range values are rejected with `400
invalid_parameter` and a hint.

| API field | Default | This studio's range | Upstream meaning |
|---|---|---|---|
| `num_step` | `32` | 4–128 integer | Iterative unmasking steps. Higher can improve quality but is slower; upstream suggests 16 for faster inference. |
| `guidance_scale` | `2.0` | 0–10 | Classifier-free guidance scale. |
| `t_shift` | `0.1` | 0.01–1 | Time-step shift for the noise schedule; smaller values emphasise earlier steps. |
| `denoise` | `true` | boolean | Prepends the `<\|denoise\|>` token, signalling the model to produce cleaner speech. |
| `position_temperature` | `5.0` | 0.1–20 | Temperature for mask-position selection. Upstream docs call `0` greedy; this UI's slider minimum is `0.1`. |
| `class_temperature` | `0.0` | 0–2 | Temperature for token sampling at each step; `0` is greedy. |
| `layer_penalty_factor` | `5.0` | 0–20 | Penalty on deeper codebook layers, encouraging lower layers to unmask first. |
| `preprocess_prompt` | `true` | boolean | Preprocess the voice-clone prompt audio (remove long silences in the reference; add punctuation at the end of the reference text). |
| `postprocess_output` | `true` | boolean | Post-process generated audio (remove long silences). |
| `pad_duration` | `0.1` | 0–2 s | Silence padding per side, in seconds; `0` disables. |
| `fade_duration` | `0.1` | 0–2 s | Fade-in/out duration in seconds; `0` disables. |
| `duration` | `null` | 0.5–300 s | Fixed output duration in seconds. Overrides `speed`. |
| `speed` | `null` | 0.5–2 | Speed factor; `>1.0` faster/shorter, `<1.0` slower/longer. Ignored when `duration` is set. Defaults to `1.0` when both are null. |
| `audio_chunk_duration` | `15.0` | 2–120 s | Target segment duration when long-form chunking is active. |
| `audio_chunk_threshold` | `30.0` | 1–600 s | Estimated speech duration above which long-form chunking activates. |
| `seed` | `null` | integer `0..2^63-1` or null | Studio extension for reproducibility. Applied best-effort before generation with `torch.manual_seed`, `torch.cuda.manual_seed_all` and NumPy seeding. Upstream `generate()` has no `seed` keyword; true determinism also depends on device/kernels. |
| `normalize_text` | `false` | boolean | Opt-in normalization (see §5). |
| `instruct` | `null` | ≤ 500 chars | Design instruction (design mode), optional delivery direction (clone mode), ignored in auto mode. |

Duration note from upstream docs: when `duration` is set, the default output
post-processing may trim trailing silence, so the actual audio can be slightly
shorter than requested; set `postprocess_output=false` for an exact duration.

Long-form: upstream splits long text into segments when estimated speech
duration exceeds `audio_chunk_threshold`, each producing roughly
`audio_chunk_duration` seconds, allowing long scripts with near-constant VRAM.

## 7. Audio, output formats and streaming

- Model output sample rate: **24 kHz**, mono waveforms. Raw samples are
  converted to signed 16-bit little-endian PCM (`s16le`) by the backend.
- Always available: `wav` (44-byte canonical header) and `pcm` (raw s16le).
- `mp3`, `flac` and `ogg` (Opus) are offered only when the installed
  `soundfile` build reports support. In this repo's local Termux environment
  they were unavailable and the backend reported only `wav` and `pcm`. The
  notebooks install the upstream `omnivoice` package into a full Linux CUDA
  runtime; whichever encoders its `soundfile` build exposes appear in
  `GET /health` → `formats`.
- `/v1/audio/speech` defaults to `mp3` and additionally accepts `opus`
  (mapped to Ogg/Opus) — an installed encoder is required.

### Streaming honesty — sentence-progressive, not frame-level

OmniVoice is a diffusion language-model-style model: `generate()` returns
audio only after a full decode. Upstream documents no frame-level streaming
output. Therefore this studio implements **sentence-progressive** streaming:

1. `POST /tts/stream` splits the text into sentence/paragraph segments
   (newline or `. ! ? 。 ！ ？ ； ; … । ॥` boundaries; long segments are
   hard-split at natural boundaries without cutting inside `[bracket]`
   syntax).
2. Each segment is generated in full; its PCM is sent as raw s16le mono
   chunks (sliced into ~250 ms pieces) as soon as it is decoded.
3. The client schedules chunks back-to-back on a Web Audio timeline, so
   playback begins after the **first sentence** is decoded while later
   sentences are still generating.
4. Fixed `duration` is divided equally across segments so every piece gets a
   share (minimum 0.5 s per segment).
5. The response headers say `X-OmniVoice-Stream-Mode: sentence-progressive`;
   the UI labels it the same way and states "not frame-level". The finished
   stream is stitched into a WAV for download/history.

Consequences to state honestly: time-to-first-audio equals the time to decode
the first segment (it scales with segment length), not audio frame latency.
The WebSocket protocol delivers the same per-segment chunks.

## 8. Hardware and performance claims

- The upstream README read on 2026-12-19 does **not** state a specific VRAM
  requirement. The notebooks in this repo target a 16 GB T4 because that is the
  common free Colab/Kaggle GPU, **not** because a fit was verified. Check
  peak memory on your first live run; `DEVICE=cpu` is very slow.
- Upstream claims RTF as low as **0.025** (≈40× faster than real time) and
  FlashInfer kernels giving ~2–2.9× lossless acceleration. Its README benchmark
  is measured on a single H100 (seed-tts zh, 2020 samples/3.3 h, voice cloning,
  fp16, `num_step=32`), batch 1: baseline RTF 0.0899 vs FlashInfer 0.0430
  (~2.1×). These are upstream benchmark figures, **not** measured by this
  project and not a promise for free T4 tiers.
- FlashInfer is optional and not installed by the notebooks. Set
  `ENABLE_FLASHINFER=1` only after installing it; the backend logs a warning
  and continues if unavailable.
- On CPU, fp16/bf16 are unsupported; the backend forces fp32 and logs a
  warning.

## 9. Licensing (verified quote)

From the model card README, section `## License` (lines 781–787, fetched
2026-12-19):

> Our code is released under the Apache 2.0 License. The pre-trained model is
> licensed under the CC-BY-NC due to constraints from its training data
> (e.g., Emilia).

And the `## Disclaimer`:

> Users are strictly prohibited from using this model for unauthorized voice
> cloning, voice impersonation, fraud, scams, or any other illegal or
> unethical activities. All users shall ensure full compliance with applicable
> local laws, regulations, and ethical standards. The developers assume no
> liability for any misuse of this model and advocate for responsible AI
> development and use, encouraging the community to uphold safety and ethical
> principles in AI research and applications.

Implications for this repository:

- **Upstream inference code:** Apache-2.0.
- **Pretrained weights:** **CC-BY-NC** (non-commercial), downloaded by the
  user at runtime; not bundled here.
- **This repository's own code:** MIT (`LICENSE`).
- **Affiliation:** none — not affiliated with k2-fsa, Xiaomi, or the OmniVoice
  authors. See `NOTICE.md`.
- The notebooks and repository add no audio watermark; users must disclose
  synthetic speech and only clone voices they own or have permission to use.

## 10. MOCK mode vs live mode

| | Live | MOCK (`MOCK=1`) |
|---|---|---|
| Requirements | torch + CUDA (or MPS/CPU) + `omnivoice` + model weights | FastAPI stack only |
| Startup | Loads `k2-fsa/OmniVoice` once; `/health` 503 until ready | Ready immediately with `mode: "mock"` |
| Audio | Real speech at model sample rate (24 kHz) | Deterministic soft synthetic chord (`tone_waveform`), 1.2–8 s typical (≤12 s) |
| Clone | `create_voice_clone_prompt` + Whisper auto-transcribe if no `ref_text`; stored `.pt` | Validates WAV, stores `.mock.json` placeholder + fixed mock transcript |
| Import `.pt` | `VoiceClonePrompt.load` validation | Stores bytes, no parsing |
| Normalize | Upstream normalizer (`omnivoice[tn]`) | Passthrough, flagged `mock: true` |
| Signals | `X-OmniVoice-Mock: 0`, `mock: false` | `X-OmniVoice-Mock: 1`, `mock: true`, visible UI banner everywhere |
| Tests in this repo | **Not runnable here** | 29 backend tests cover every API surface |

MOCK audio is generated with a sine-chord envelope whose pitch depends on the
text hash, mode and instruction; it is intentionally tonal, never speech-like.

## 11. Verification record

Locally executed and passing on 2026-12-19 (Termux, Python 3.14, Node 24):

- `python -m pytest backend/tests -q -W ignore` → **29 passed** in MOCK mode.
  Covers `/health`, `/languages` (646), `/design-options`, `/tts` all
  parameters and validation, `/tts/stream`, `/normalize`, `/clone`,
  `/prompts` lifecycle, `/prompts/import`, `/tts/batch`, OpenAI
  `/v1/models`, `/v1/audio/speech`, `/v1/voices`, and WebSocket
  `speak`/`cancel`/`ping`/binary frames.
- `cd web && npm run lint` → clean.
- `cd web && npm test` → **10 files, 85 tests passed**.
- `cd web && npm run build` → `tsc -b` + Vite production build succeeded with
  base `/omnivoice-studio/`.

Not verified by this project (honest gaps):

- Installing `torch 2.8.0+cu128`, `torchvision 0.23.0+cu128`, `omnivoice[tn]` and running real GPU/CPU/MPS
  inference.
- Running the Colab or Kaggle notebooks, the cloudflared tunnel, or Whisper
  auto-transcription.
- Real audio quality, reference-clip duration handling by the upstream
  `VoiceClonePrompt` API, output encoding through `soundfile` (the local
  Termux environment lacked MP3/FLAC/OGG encoders).
- Browser interaction tests (no headless browser was available in the build
  environment); UI behaviour was verified through unit tests, type-checking,
  lint and the production build.
- Peak GPU memory / whether a free T4 fits the model.

If the live path fails on the first real run, read `/tmp/omnivoice_server.log`
in the notebook; `/health` returns the recorded load error in `detail`.
