# BhaavCheck: build specification

You are a coding agent building this from an empty folder. Build in the milestone order in section 11. After each milestone, run the tests, commit, and report what works before continuing.

## 1. Context and goal
Solo entry for the Sarvam Year-End Hackathon, Beta Testers track. Submission closes at midnight IST at the end of 29 Dec 2026.

BhaavCheck answers: **do native listeners hear the emotion that Sarvam's latest TTS model was told to perform?** It collects blind votes, reports findings, and stitches the best-voted takes into one audio scene.

Start with Tamil (`ta-IN`). Adding Hindi (`hi-IN`) must need only new config and content.

## 2. Two modes
- **study**: neutral sentences whose words do not reveal the emotion. Feeds the findings.
- **scene**: a short story script. Takes are voted on, and winners are stitched. Excluded from study statistics.

## 3. Stack
- Python 3.11+, FastAPI, Uvicorn
- Plain HTML, CSS and JavaScript (no build step), mobile first
- Supabase: Postgres plus a private storage bucket for audio
- Deploy on Render
- Python `wave` module for stitching
- `pytest`

## 4. Sarvam products
| Product | Model | Use |
|---|---|---|
| Text to speech | `Sarvam's latest TTS model` | Generate takes |
| Speech to text | `saaras:v4` | Transcribe takes to flag possible missing words |
| Chat | `sarvam-105b` | Split a scene by speaker and suggest tags |

Install `sarvamai==0.1.54a1` (exact version). Check method signatures and model names for speech to text and chat against https://docs.sarvam.ai and the installed SDK. Do not guess them.

### Sarvam's latest TTS model rules (limited beta)
```python
client = SarvamAI(api_subscription_key=KEY, timeout=90)
response = client.text_to_speech.convert(
    text="<happy>...", language_code="ta-IN",
    model=os.environ["TTS_MODEL"], speaker="gokul_ta_narration",
)
```
- Use REST. Maximum 500 characters per request, tags included.
- Emotion tags used here: `<happy>`, `<sad>`, `<angry>`, `<fear>`. Neutral means no tag.
- Always set `speaker`. Some newer Tamil voices are incompatible, so make the voice list configurable.
- `temperature` has no effect on this model.
- Write Tamil in Tamil script.
- Store `request_id` and `warnings`.
- For 422, inspect the response and check access, speaker and input. After the one-request credit checkpoint, retry 429, 503 and 504 with backoff, honouring `Retry-After`.

## 5. Configuration
`.env` (never committed; provide `.env.example`): `SARVAM_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `MOCK_SARVAM`.

With `MOCK_SARVAM=true`, return placeholder WAV files and fake transcripts so everything can be built and tested without credits. Mark mock rows and exclude them from results.

## 6. Data model
- **clips**: id (random UUID), mode, scene_id, line_order, pair_group, speaker_label, language, text, tagged_text, intended_emotion, voice, take_no, sentence_count, char_count, model, sdk_version, settings (JSON), request_id, warnings (JSON), error, latency_ms, transcript, missing_words_flag, audio_path, active, is_mock, created_at
- **listeners**: id, nickname, first_language, device (headphones or speaker), passed_check, created_at
- **votes**: id, listener_id, clip_id, heard_emotion, flag_robotic, flag_wrong_word, created_at. Unique on (listener_id, clip_id).

Save failed generations too, with the error.

## 7. Pages
### `/admin` (password protected)
- Study form: sentence, language, voice, emotion, takes (default 3).
- Scene form: paste script, get 105B suggestions as an editable table, then generate only after confirmation.
- Clip list: play, transcript, warning and missing-word flags, deactivate.
- Show the number of API calls before generating.

### `/vote?lang=ta`
1. Consent line: AI-generated voices; we store a nickname and your answers.
2. Nickname, first language, device.
3. Language check: play a human-recorded Tamil sentence (file supplied by the owner) and ask its meaning, four choices. Keep listeners who fail out of the results.
4. 12 clips, fewest votes first, shuffled. One at a time, replay allowed.
5. Options: Happy, Sad, Angry, Fear, Neutral or can't tell. Optional flags: robotic, wrong word.
6. For long clips ask: "What emotion do you hear at the END?"

**Blind rule:** the page and its API responses must never expose intended emotion, tags, text, take number or mode. Use opaque file names and signed URLs.

### `/results`
- Listener count and vote count beside every figure.
- Recognition rate = votes matching the intended emotion / all votes on those clips.
- Confusion table: intended against heard.
- Take spread: recognition rate per take of each line.
- Comparison by voice and language.
- Fading: recognition at 1, 2, 4 and 6 sentences (same pair_group).
- Errors, warnings, latency, missing-word flags.
- Mark groups with under 10 votes "too few to conclude".
- CSV download and a Markdown findings export with request IDs.

### `/scene/{id}`
- Lines in order, with each take's score.
- Winner = highest share for the intended emotion, minimum 5 votes, manual override allowed. Neutral lines default to take 1.
- **Stitch best takes** button: join WAV files with 300 ms silence between lines, checking that sample rate, channels and width match. Play and download.
- Disable the button, with a reason, while any line lacks a winner.

## 8. Missing-word check
Normalize both strings (Unicode NFC, strip tags and punctuation, collapse spaces), then compare words. Treat differences as **flags for a human to hear**, not proof of failure, since transcripts can differ in spelling and numbers.

## 9. Scene suggestion prompt
Ask `sarvam-105b` for JSON only: `[{"speaker": "", "text": "", "emotion": "happy|sad|angry|fear|neutral"}]`. It must keep the original words unchanged. Validate the JSON, check the text matches the script, retry once, then fall back to manual entry.

## 10. Security and quality
- Server-side API calls only. No keys in the browser or repo (it will be public).
- Rate limit the voting endpoints and validate all input.
- Escape user text.
- Tests: blind rule, duplicate votes, recognition and confusion maths, winner selection, stitching, 500-character limit.
- README: setup, screenshots, method, limitations (small sample, unverified listener identity, self-selected listeners), and that voices are AI-generated.

## 11. Milestones
| Date | Milestone | Done when |
|---|---|---|
| 25 Dec | Scaffold, config, mock mode, one script generating 3 real Tamil takes | Owner has listened to them |
| 26 Dec | Database, storage, admin, study generation, transcript check | Clips saved with metadata |
| 27 Dec | Voting page and deploy | A phone vote is recorded |
| 28 Dec | Results, fading, scene mode with 105B, scene voting | Findings render |
| 29 Dec | Stitching, export, README, polish | Full demo runs on the live URL |

If behind, drop 105B suggestions first, then fading. Never drop voting, results or the blind rule.

## 12. Owner tasks (ask, don't invent)
- Confirm access and check credit use after the first calls.
- Supply Tamil sentences checked by a native speaker, and the language-check recording and answers.
- Create Supabase and Render accounts and set secrets.
- Check the hackathon's beta rules before sharing generated clips publicly.
- Commit daily, post twice, send the product feedback form, submit.

## 13. Milestone 1 owner listening lab

- Generate three separate performances with the same reviewed sentence, voice, language and emotion. Start with Happy on all three. Leave SDK response caching off and flag byte-identical WAVs. Later, compare emotion recognition per take using blind votes. Owner impressions do not count as study votes.
- Require an explicit live command. Run one request without retries, then pause for owner credit review. Resume only with owner confirmation and unchanged settings. Preserve failed attempts and completed takes.
- Keep WAVs and JSON manifests private under ignored local experiment folders, separated by mock/live. Record duration, SHA-256, attempts and the generation metadata from section 6. Mock audio uses test tones with simulated transcript text.
- Serve the owner lab on loopback only. Shuffle A/B/C, show actual waveforms, allow replay and seeking, and pause other players. Unlock the reveal after all available recordings end. A single take is a preview. The reveal endpoint is for local review only and must be excluded from public deployment.
- Use a warm ivory background, indigo controls, orange accents, Tamil text support, keyboard controls and a mobile-first layout. Clearly distinguish placeholder tones from AI speech.
- Verify offline playback, metadata isolation, live checkpoint and recovery tests before the owner reviews three real takes. Do not publish beta audio.
- For later findings, include reproducible examples with request IDs, warnings and vote distributions where listeners disagree.

## 14. Experiment Studio and confidentiality

- Milestone 1 owner listening review is complete. The existing three WAVs stay local. Do not infer take numbers from shuffled A/B/C labels.
- Refer to the speech generator only as **Sarvam's latest TTS model**. Supply its identifier via private server configuration (`TTS_MODEL`). Exclude private guide URLs and identifiers from tracked code, documentation, browser output, exports and logs.
- Milestone 2 uses a session-protected local owner studio at /admin. One neutral sentence and one voice per experiment, one or more emotions, three takes per emotion by default. Confirm visible maximum synthesis and transcription call counts before a live batch. A failed studio synthesis requires deliberate retry. No automatic paid batches.
- Keep a separate experiment record for shared settings. Join it to clips and owner reviews. Use opaque WAV filenames and private storage. Local SQLite and files are the default. Hosted PostgreSQL and private object storage require explicit configuration.
- Simulated transcription can demonstrate missing and additional words. Live transcription uses verbatim mode. Discrepancies are prompts for human review. Owner flags and notes, including unexpected sounds, never enter listener statistics.
- Live STT, live TTS, local import and remote storage are separate choices. Keep owner review endpoints private and remove them from any future public voting deployment. No external submission or sharing in Milestone 2.
