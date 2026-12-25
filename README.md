# BhaavCheck

**Can listeners hear the emotion requested from Sarvam's latest TTS model?** BhaavCheck compares repeated performances of the same line. The Tamil study is first. Each language opens independently after review and a phone pilot.

[Open the Tamil listening page](https://bhaavcheck-voting.vercel.app/vote?lang=ta) · A closed page means the round is unavailable.

## How the study works

1. A fluent reviewer checks the wording and pronunciation. Weak emotion is valuable evidence and can be noted separately.
2. The listener enters a number or time for each of two randomly selected human recordings, then hears 12 or 15 distinct AI recordings, as chosen by the study owner. Shorter scene rounds use the available takes. Listeners can replay, select an emotion or choose “Can’t tell”, and flag a robotic sound or a wrong word.
3. Recognition is the share of eligible votes matching the requested emotion. Uncertain responses stay in the denominator. The report includes counts, confusion patterns, differences between takes and examples for follow-up.
4. The scene editor uses separate votes to select performances. It joins compatible recordings with a 300 ms pause between lines.

Only completed, cleared public study rounds count. Owner reviews, private pilots and scenes are separate. First language and professional experience are self-reported and can overlap. Listeners are self-selected, and neither identity nor attention can be guaranteed. Groups with fewer than ten votes are too small for conclusions. Compare matched text and voices before attributing differences to language or passage length.

## Explore the studio

The Library groups recordings by experiment. Review tracks quality issues. Create supports direct native text. Languages manages translation, English back-translation and fluent review. Results shows study findings. Scenes supports manual editing and optional speaker suggestions. External model operations require individual cost confirmation.

### Record language checks

In the local owner Studio, open **Languages → Prepare pilot** and select the language. Load a private question sheet or enter the lines and questions manually. Include a whole number or clock time as the private answer. Use **Record**, **Stop** and playback on each card. Retake a line as needed. The browser creates a mono PCM WAV and stops at 30 seconds. Existing WAV uploads still work. Voters and invited reviewers never need microphone access.

Before a pool is ready, **Download private draft** saves the questions, answer key and recordings together on your device. Keep this file private and outside the repository. Restore it through the same file picker. To check a returned recording set, select the owner sheet and speaker draft together. Matching answers still need a fluent audio review. **Save private selection** sends the reviewed set to private storage and leaves release settings unchanged.

### Licensed listening checks

The project supports [Google FLEURS](https://huggingface.co/datasets/google/fleurs) human speech under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Conneau et al.](https://arxiv.org/abs/2205.12446) describe the collection. Selected files are converted to mono PCM WAV and level adjusted. Each licensed check needs a fluent review matched to the recording, question and answer. The listener sees the credit on the check. The study excludes these clips from emotion recognition scores.

## Run locally

Use Python 3.11+ from the project root. On a fresh checkout, copy the example without overwriting existing credentials.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
test -f .env || cp .env.example .env
python -m pytest -q
python -m uvicorn app.main:app --host 127.0.0.1 --port 8765
```

Open [the studio](http://127.0.0.1:8765/admin). The [original blind player](http://127.0.0.1:8765/lab) plays the current local command-line batch and never fetches hosted audio.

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

## Experiment Studio · Milestone 2

Set a private `ADMIN_PASSWORD` and random `SESSION_SECRET` in .env. Use one server process bound to loopback. Sign in at / or /admin. The Library shows real recordings only, including the latest local CLI speech batch. Its audio and review notes stay on the computer. Supabase batches remain private.

### Manual walkthrough

1. Choose an experiment, then an emotion. Press **Play all** to compare performances. Use the waveform to seek. Search by sentence or voice and filter by review status.
2. Open **Review** for the next active, unreviewed take. Listen, add optional flags and notes, then **Save & next**. Reopen reviewed takes in the Library. Deactivating a take removes it from Review. Reactivate it from the Inactive filter.
3. To create a paid batch, set `MOCK_SARVAM=false`, `STUDIO_LIVE_TTS=true`, `SARVAM_API_KEY` and the private `TTS_MODEL` value in .env. Restart after changes. Transcription is separate and off by default. Optional `STUDIO_EXTRA_VOICES` adds comma-separated Tamil speaker IDs.
4. Click **Create** or **Reuse settings**. Enter a Tamil sentence, select emotions and take count. Inspect the credit confirmation. Cancel to test without spending. Confirming sends real requests and saves the recordings in the configured library. Keep the tab open. If interrupted, refresh the library and check credits before generating queued or failed takes.
5. Run `.venv/bin/python -m pytest -q` to test in isolation. Tests use temporary files and simulated provider responses. They do not seed the studio or call paid APIs.

For an isolated microphone test, run `node tests/recorder.cjs` with Playwright and Chromium installed. Optionally set `CHROME_PATH` to a local Chrome executable. The test uses a simulated microphone on a disposable loopback server and never accesses the working library.

### Optional hosted setup

Local storage uses ignored files under `experiments/studio/`. The hosted backend uses a **separate** library. No automatic data migration occurs.

1. Use a dedicated Supabase project. Set `DATABASE_URL` to its PostgreSQL connection URI with schema privileges, `SUPABASE_URL` to the project root, and `SUPABASE_SERVICE_KEY` to the server-side credential. Keep these out of Git. The service key alone cannot run SQL.
2. Set `STUDIO_BACKEND=supabase` and leave both live switches false. Run `.venv/bin/python -m app.store` once to apply the repeatable schema and provision/check the private bucket. Restart the server. The schema uses row-level security without public policies. Use a database role with server-side table access.
3. Verify that the hosted library opens. No data is seeded. Only the server uses the signed audio links, which expire after 60 seconds. Local live import is disabled on this backend.
4. Set `STUDIO_BACKEND=local` and restart to return to the local library. For future HTTPS use set `COOKIE_SECURE=true`. The owner lab is still local-only, including its unauthenticated reveal route. Do not publish this server.

Testing explicitly excludes real provider calls. Automated storage tests use simulated private-bucket responses. Use the hosted walkthrough only after the project connection is available.
