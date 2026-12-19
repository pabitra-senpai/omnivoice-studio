# Design notes — OmniVoice Studio

## Concept: "the signal room"

OmniVoice Studio is deliberately **not** a copy of Maya Studio's "voice
instrument" look. There is no editorial serif display type, no warm paper-cream
palette, no single amber accent, no centered hero waveform as the whole product,
and no motion library. Instead the app is a **signal room**: a deep ink console
with a persistent sidebar for routing, one acid-lime signal colour for the
active route and primary action, aqua for cloned voices and the progressive
stream, and amber for mock/warning states.

Voice is presented as a signal chain rather than a boutique instrument:

- **Voice route** (Clone / Design / Auto) → **Script** → **Signal stage** →
  **Output stage** → **Session log**.
- The **app shell** is the differentiator: a fixed left sidebar on desktop
  (brand, Console nav, free-GPU notebook links, signal legend, live server
  card) and a sticky mobile header plus bottom tab bar. Views are hash-routed
  (`#studio`, `#library`, `#batch`) without a router dependency.
- Three views share the shell:
  - **Studio** — route tabs, clone-prompt picker or design builder, script
    editor with inline helpers, and the output stage + take history.
  - **Voice library** — saved reference prompts as cards, with use, download
    `.pt`, delete (two-step confirm) and import.
  - **Batch** — JSONL editor with client-side validation, sample loader,
    upload, run/stop, and a ZIP result card.
- The **output stage** is a dark gridded "stage" with a pulsing orb
  (concentric rings from CSS, no canvas), status badges (`Standing by`,
  `Preparing`, `Streaming`, `Finishing`, `Take ready`, `Needs attention`,
  `Stopped`) and a real waveform player whose peaks are computed from the
  decoded audio. While a progressive take plays, the waveform reflects stitched
  PCM once complete; during the stream a plain live meter and the phase line
  carry status.
- **Settings** open in a right-hand drawer over the page with six tabs:
  Decode, Sampling, Timing (speed / duration / seed), Long-form, Post,
  Output. Changed-from-default values are marked with a dot and each range has
  a reset button. The drawer closes on Escape or a backdrop click, locks page
  scroll, and moves focus to its close button when it opens.
- **Connection** is a dialog: normalise the URL (adds `https://`, trims
  `/docs`, `/health`, etc.), optional API key, verify `/health` first and then
  load `/design-options` and `/prompts` in parallel. `MOCK` servers show a
  persistent amber banner in both the sidebar card and the top of every view;
  nothing synthetic is ever presented as speech.

## Type, colour and tokens

All tokens live in `src/styles/tokens.css`; semantic Tailwind colours alias
those CSS variables so components never hard-code hex values (and never rely
on colour opacity modifiers such as `bg-accent/20`).

| Token | Dark (default) | Light | Role |
|---|---|---|---|
| `--bg` | `#07090d` | `#f1f0e9` | Page background |
| `--bg-2` | `#0a0e14` | `#f8f7f1` | Sidebar, mobile chrome |
| `--surface` | `#0f141d` | `#ffffff` | Panels |
| `--surface-2` / `--surface-3` | `#151c28` / `#1c2535` | `#f1f0e8` / `#e7e5db` | Inputs, raised chips |
| `--text` / `--muted` / `--faint` | `#eef0e8` / `#8e99ac` / `#5e6a7e` | `#131820` / `#5d6778` / `#8b94a3` | Copy hierarchy |
| `--accent` | `#c8f560` acid lime | `#476f00` | Active route, primary action, focus ring |
| `--accent-2` | `#5be4e8` aqua | `#047b82` | Cloned voice, progressive stream, info |
| `--violet` | `#a79bff` | `#5a4bd6` | Tertiary accent (tags) |
| `--good` / `--warn` / `--bad` | `#6ee7a8` / `#ffd166` / `#ff6b81` | `#0e7a4b` / `#966300` / `#bd2c45` | Status and notices |

- **Type:** Space Grotesk for display headings and card titles; Inter for body
  copy; JetBrains Mono for all telemetry, labels, counts, codes and the
  uppercase tracked "eyebrow"/"label-mono" captions. Fonts load from Google
  Fonts with system fallbacks; the UI is fully usable if they fail.
- **Texture:** a fixed ambient layer (two soft radial washes in the accent
  colours plus a 26 px dot grid) sits behind the shell at low opacity. The
  output stage and batch orb use a faint square grid. No grain filter over
  text.
- **Shape:** panels use a 22 px radius and hairline borders; inputs 12 px;
  badges are pills; chips are tactile rounded toggles. The accent appears on
  the active nav item, primary button, the orb and the live waveform — not
  everywhere.

## Honest labels (no fake streaming or personas)

- The progressive toggle is labelled **"Sentence-progressive stream"** with
  helper copy that each sentence is decoded in full and plays as soon as it
  arrives. The engine header is `X-OmniVoice-Stream-Mode:
  sentence-progressive`; the UI displays "sentence-progressive" and adds
  "not frame-level" in the phase text. Progressive playback is only offered
  while the server supports it and always finalises to **WAV**; while it is
  enabled the Output tab locks the single-pass format to WAV so the controls
  cannot disagree.
- **No invented voice roster.** OmniVoice has no built-in named personas, so
  the studio never shows fake voices. Auto and Design are generated per take;
  cloned voices are only the prompts the user recorded or imported. The
  library copy says prompts live on the notebook disk and must be downloaded
  as `.pt` to survive a session.
- **MOCK mode** is surfaced at four levels: connect toast, sidebar server
  card, a persistent top banner on every view, and per-prompt/per-output
  `Mock` badges plus copy stating that every tone is synthetic and prompts are
  placeholders.
- **Consent** is a required checkbox before recording, uploading or importing
  a reference voice, with copy that the user must own the voice or have
  explicit permission.
- **Always-visible footer/legal line:** this site is MIT, upstream code is
  Apache-2.0, the pretrained weights are CC-BY-NC (non-commercial), not
  affiliated with k2-fsa or Xiaomi, and only clone voices you have rights to.
- **Batch notes** state that rows are validated first, an invalid row fails
  the whole request with a `Row N` message and no partial ZIP, and the ZIP is
  not streaming.

## Layout and responsiveness

- Shell: fixed 268 px sidebar at `lg` (≥ 1024 px); fluid content column with
  `min-w-0` on every grid child. Below `lg` the sidebar is replaced by a
  sticky header (brand, connection status dot, connect and theme buttons) and
  a fixed bottom tab bar with three 54 px targets and safe-area padding.
- Studio uses a two-column split from `xl`: composer (route, voice, script) on
  the left and the output stage + take history on the right; on narrower
  screens they stack in that order. The batch view uses a 7/5 split at `xl`.
- Long values (URLs, errors, prompts) are wrapped or truncated with `title`
  attributes; the page avoids fixed widths below 320 px. Viewport meta
  includes `viewport-fit=cover`, and the bottom nav respects
  `env(safe-area-inset-bottom)`.
- The `Select` component (language roster, clone prompt, format, model
  settings where used) renders a portaled listbox: desktop popover with
  keyboard navigation (arrows, Enter, Escape, type-to-search), and a mobile
  bottom sheet. All interactive controls keep visible focus rings.
- Toasts live in a fixed viewport (bottom-right on desktop, above the mobile
  tab bar otherwise), use `role="alert"` for errors and `aria-live="polite"`
  containers, and never steal focus.

## Motion and accessibility

- CSS only, no animation library. The orb pulses and its rings expand only
  while a request is active (`data-active="true"`); the live meter has a soft
  wave; the drawer slides in from the right (260 ms) and the backdrop fades.
- `prefers-reduced-motion: reduce` removes all keyframe animations globally
  and for the drawer, toasts, orb, live wave and skeletons specifically.
- Semantic landmarks (`aside`, `header`, `main`, `nav`, `footer`, `section`
  with `aria-label` or headings), `aria-current="page"` on the active nav
  item, `aria-pressed` on chips, `role="tablist"`/`role="tab"` on the
  settings tabs and inline helper tabs, `aria-live` status badges, and
  labelled icon-only buttons.
- Colour is never the only signal: status badges include text; the "changed"
  dot in the settings tabs also has an `aria-label`; errors carry icons,
  titles and hints; the signal legend explains the palette in words.

## Engineering choices

- React 19 + Vite 6 + TypeScript strict + Tailwind 3; only `react` and
  `react-dom` are runtime dependencies. State lives in `App` (connection,
  prompts, design options) and `StudioView` (draft, active run, output,
  history).
- All network access is in `src/lib/api.ts`. It normalises server URLs,
  raises typed `ApiRequestError`s parsed from the backend's error envelope,
  aligns odd-byte PCM chunks to 16-bit boundaries while streaming, reads
  download filenames and mock flags from headers, and preserves `AbortError`.
- Persistence is browser-local under the `omnivoice-studio:` namespace:
  `theme`, `connection`, `studio-draft`, `batch-draft` and `take-history`.
  Drafts are defensively merged; history is metadata only (max 24 takes) and
  never stores audio blobs. Replay restores settings and script but requires
  pressing Generate again.
- Voices and outputs are never uploaded to this static site; every file stays
  in browser memory/object URLs or goes directly to the user's own notebook
  backend. Object URLs are revoked when replaced or when the view unmounts.
- The production build is a PWA: manifest, inline-style SVG favicon/OG image
  and a small service worker that caches the shell and falls back to
  `index.html` offline (registered only in production).
