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

## Experiment Studio · Milestone 2

The studio is independent of the earlier CLI. Leave the local server bound to 127.0.0.1. Existing owners can go straight to [the studio](http://127.0.0.1:8765/admin). For a fresh install use the environment setup above, set a private `ADMIN_PASSWORD` and a random `SESSION_SECRET` in .env, then start the server. Run one server process. No provider keys are needed for local mocks.

### Manual acceptance walkthrough

1. Sign in with `ADMIN_PASSWORD`. The heading should say **Local storage / Mock synthesis**. The password stays on the local server and in the login form. Sign out after testing.
2. Click **Try a sample sentence**, **Select all**, leave three takes and transcription checked. Verify 15 takes and zero speech or transcription calls. Choose **Generate mock takes**. Keep the tab open during the batch. Interrupted batches can have queued takes, which can be generated individually.
3. Open **Audio library**. Each of five emotion groups has three takes. Play two in succession to check that the earlier one stops. Test **Filters** with Happy, Mock and Ready. Clear filters before checking the full batch.
4. Open **Transcript & review**. For the sample, mock take 1 matches, take 2 omits the last word and take 3 adds a filler. The tones have no actual speech. Check **Unexpected sound**, type a note, mark reviewed and save. Reload to verify persistence. The pending count drops by one. The reviewed clip stays in the library and leaves **Review queue**.
5. Deactivate another take. Filter by inactive, then reactivate it. Filter by flagged to see automated cues and manual flags together.
6. Sign out. Visiting /api/admin/library should require sign-in. Back at the project root run `.venv/bin/python -m pytest -q` for authentication, retry, privacy, transcription, storage and playback API tests.

The original listening lab still plays the current local CLI batch. **Import latest local takes** explicitly copies that batch into the local library only. It does not upload or transcribe anything. Importing twice reuses the batch. Skip this action to keep a mock-only library.

### Provider switches

Both `STUDIO_LIVE_TTS` and `STUDIO_LIVE_STT` default to false independently of the CLI. Live use requires explicit opt-in, `MOCK_SARVAM=false`, the API key and, for synthesis, the private `TTS_MODEL` value. Restart after changing configuration. Optional comma-separated `STUDIO_EXTRA_VOICES` adds supported Tamil speaker IDs. The basic form defaults to mock each time the page loads. Live transcription sends audio to the provider and may cost credits. Leave it disabled during private testing.

### Optional hosted setup

Local storage uses ignored files under `experiments/studio/`. The hosted backend uses a **separate** library. No automatic data migration occurs.

1. Use a dedicated Supabase project. Set `DATABASE_URL` to its PostgreSQL connection URI with schema privileges, `SUPABASE_URL` to the project root, and `SUPABASE_SERVICE_KEY` to the server-side credential. Keep these out of Git. The service key alone cannot run SQL.
2. Set `STUDIO_BACKEND=supabase` and leave both live switches false. Run `.venv/bin/python -m app.store` once to apply the repeatable schema and provision/check the private bucket. Restart the server. The schema uses row-level security without public policies. Use a database role with server-side table access.
3. Check the hosted storage label and repeat the mock walkthrough. This writes mock data and tones to your hosted project. Only the server uses the signed audio links, which expire after 60 seconds. Local live import is disabled on this backend.
4. Set `STUDIO_BACKEND=local` and restart to return to the local library. For future HTTPS use set `COOKIE_SECURE=true`. The owner lab is still local-only, including its unauthenticated reveal route. Do not publish this server.

Testing explicitly excludes real provider calls. Automated storage tests use simulated private-bucket responses. Use the hosted walkthrough only after the project connection is available.
