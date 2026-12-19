# NOTICE

## OmniVoice Studio

OmniVoice Studio is an independent, free, open-source web interface that makes
the open-weight **OmniVoice** multilingual text-to-speech model easier to use
from a browser. Its own code is licensed under the MIT License (see `LICENSE`).

**This project is not affiliated with, sponsored by, or endorsed by k2-fsa,
Xiaomi, or the OmniVoice authors.** The name "OmniVoice Studio" is descriptive
only and does not imply any relationship with the upstream project.

## OmniVoice (third-party model and code)

- Model card: [k2-fsa/OmniVoice](https://huggingface.co/k2-fsa/OmniVoice)
- Upstream code: [k2-fsa/OmniVoice](https://github.com/k2-fsa/OmniVoice) —
  **Apache License, Version 2.0**
  (https://www.apache.org/licenses/LICENSE-2.0)
- Python package: `omnivoice` (PyPI / GitHub), installed by the user in their
  own Colab or Kaggle runtime.

### Weight licensing — important

Per the Hugging Face model card (read 2026-12-19, `## License` section):

> Our code is released under the Apache 2.0 License. The pre-trained model is
> licensed under the CC-BY-NC due to constraints from its training data
> (e.g., Emilia).

So:

- The **upstream inference code is Apache-2.0**.
- The **pretrained model weights are CC-BY-NC** (non-commercial). They are
  **not** covered by this repository's MIT license, and they are **not**
  redistributed in this repository — the notebooks download them from the
  upstream project, and users remain responsible for complying with CC-BY-NC
  and all applicable terms.
- OmniVoice Studio is intended for personal, research, evaluation and other
  non-commercial use. Check the model card before any commercial deployment.

### Responsible use

The upstream model card's disclaimer prohibits using the model for
unauthorized voice cloning, voice impersonation, fraud, scams, or any other
illegal or unethical activity. In addition:

- Clone **only** voices you own or have explicit, documented permission to use.
  The studio requires a consent confirmation for every reference clip and
  imported prompt, but consent is an affirmation by the user.
- Disclose synthetic speech to listeners. Neither OmniVoice nor this studio
  adds an audio watermark.
- Do not use the studio to impersonate real people, mislead, harass or commit
  fraud.
- `MOCK=1` is a clearly-labelled synthetic tone generator for UI development
  and tests. It is never speech and must not be presented as speech.

See `docs/model-notes.md` for the full verification record.

## Other third-party components

The frontend and backend depend on open-source packages (React, Vite, Tailwind
CSS, FastAPI, Uvicorn, Pydantic and others) that remain under their own
licenses. Fonts (Space Grotesk, Inter, JetBrains Mono) are loaded from Google
Fonts under the SIL Open Font License. `cloudflared`, Colab, Kaggle, GitHub and
Hugging Face are separate services with their own terms.
