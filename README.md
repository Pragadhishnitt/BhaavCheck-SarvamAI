# BhaavCheck

Can Tamil listeners hear the emotion requested from Sarvam's latest TTS model? This local owner lab compares three AI performances of one sentence. The voice, sentence and requested emotion stay fixed. A, B and C are shuffled on each page load.

## Run locally

Use Python 3.11+ from the project root. On a fresh checkout, copy the example without overwriting existing credentials.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
test -f .env || cp .env.example .env
python -m pytest -q
python scripts/generate_takes.py --mock
python -m uvicorn app.main:app --host 127.0.0.1 --port 8765
```

Open [the listening lab](http://127.0.0.1:8765). The three mock sounds are calibration tones. Try starting B while A plays, seeking, and replaying. Finish each clip and select **Reveal experiment** to see which letter corresponds to each take. Refresh after generating more clips.

## Live credit checkpoint

Put one native-reviewed, emotionally neutral Tamil sentence in `sentence.txt` without tags. Set `SARVAM_API_KEY` and `MOCK_SARVAM=false` in `.env`. The default voice is `gokul_ta_narration`. In a second terminal, from the same directory, run once:

```sh
.venv/bin/python scripts/generate_takes.py --live --first-only
```

This starts a new batch with one Happy request, even if another batch exists. Listen to the preview and check credit usage. Only after confirming the spend, finish the latest live batch:

```sh
.venv/bin/python scripts/generate_takes.py --live --resume
```

Resume skips successful takes. Transient errors may cause up to three requests per remaining take. Check the provider dashboard before retrying any failed generation. Use one generator at a time. For another experiment use the same `--emotion` argument on both commands (happy, sad, angry, fear or neutral).

## Privacy and limits

Keep the server on loopback. The local reveal API is unauthenticated. Never deploy it as a public voting API. The local `experiments/` directory contains private WAVs, text and request metadata. Confirm beta sharing rules before distributing audio.

Milestone 1 collects no votes. A single owner's impressions cannot establish recognition rates. Later study limitations include small samples, self-selection and unverified listener identity.
