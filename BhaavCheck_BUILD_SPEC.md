# BhaavCheck: build specification

You are a coding agent building this from an empty folder. Build in the milestone order in section 11. After each milestone, run the tests, commit, and report what works before continuing.

## 1. Context and goal
Solo entry for the Sarvam Year-End Hackathon, Beta Testers track. Submission closes at midnight IST at the end of 29 Dec 2026.

BhaavCheck answers: **do native listeners hear the emotion that Sarvam's latest TTS model was told to perform?** It collects blind votes, reports findings, and stitches the best-voted takes into one audio scene.

Start with Tamil (`ta-IN`). Plan for Telugu (`te-IN`), Hindi (`hi-IN`), Malayalam (`ml-IN`) and Kannada (`kn-IN`) using language configuration and reviewed content. Verify voice compatibility per language before collecting votes.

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
| Sarvam Prism | Decisions API, choice | Screen untagged sentences for emotional cues (planned) |
| Mayura | `mayura:v1` | Prepare editable study text from English or Tamil for five languages (planned) |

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

For hosted Milestone 2 verification, set `DATABASE_URL` to the private PostgreSQL URI for the same project as Storage. Use Direct connection on port 5432 when reachable, otherwise the shared Session pooler on 5432. Keep the current Psycopg adapter off the shared Transaction pooler. Enable `STUDIO_BACKEND=supabase` only for the hosted library and keep both studio live switches false for mock verification.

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

Share a form link per language (`ta`, `te`, `hi`, `ml`, `kn`). Serve only reviewed, active, non-mock clips in the selected language. Enable each language once its content and check are ready.

1. Consent line: AI-generated voices; we store a nickname and your answers.
2. Nickname, first language, device.
3. Language check: play a human-recorded sentence in the selected language (file supplied by the owner) and ask its meaning, four choices. Keep listeners who fail out of the results.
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
| 28 Dec | Results, fading, scene mode with 105B, scene voting, Prism and Mayura study pilot (§15) | Findings render and paired drafts can be reviewed |
| 29 Dec | Stitching, export, README, polish | Full demo runs on the live URL |

If behind, drop 105B suggestions first, then fading. Never drop voting, results or the blind rule.

## 12. Owner tasks (ask, don't invent)
- Confirm access and check credit use after the first calls.
- Arrange native review of each language and supply its language-check recording and answers.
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
- Simulated transcription is confined to automated tests. Live transcription uses verbatim mode. Discrepancies are prompts for human review. Owner flags and notes, including unexpected sounds, never enter listener statistics.
- Live STT, live TTS, local import and remote storage are separate choices. Keep owner review endpoints private and remove them from any future public voting deployment. No external submission or sharing in Milestone 2.


## 15. Milestone 4 study pilot — Prism and Mayura

These are planned integrations. Milestone 2 completion remains independent of both. Preserve the existing Tamil-only flow.

- **Mayura** — Admin translation drafts only. Support English or Tamil input and any subset of the five study languages. Translate untagged English directly into each selected language. Preserve Tamil input verbatim. If other languages are selected, translate Tamil to English once, review the reference, then translate it into each selected non-Tamil language. Both full workflows require five translation calls per sentence before retries. Native text entry bypasses translation. Cache approved drafts across emotions and takes.
- **Review and generation** — Let a native speaker edit and approve each draft for meaning, naturalness and emotional neutrality. Keep the source, reference, language, approved text and shared group ID. Apply emotion tags only during synthesis. Allow different sentences and emotions per language. Compare languages on matched content only. No translation calls during voting.
- **Prism** — Check each distinct language and final sentence once before synthesis. Send only the untagged text and language, without audio, intended emotion or listener answers. Ask which cue the words alone suggest using happy, sad, angry, fear or no clear cue. Save the choice and option probabilities. Surface emotional cues for human review. Editing a sentence invalidates its check and approval.
- **Admin and privacy** — Show separate per-product call counts and require explicit confirmation before external requests. Use offline fixtures in mock mode. Verify current API contracts before implementation. Keep these outputs out of voting payloads. Failed checks remain visibly unchecked and can be retried independently.
- **Results** — Show the text cue beside the requested performance and listener distribution for approved pairs, split by language and voice. Keep model predictions out of vote counts and recognition rates. Report small samples and possible translation or voice effects.
- **Acceptance** — Test both input paths across all five languages, Tamil-only bypass, language-specific voting links, a flagged draft, an edited translation, unavailable services and an unchanged sentence reused across takes. Verify no duplicate screening, no unapproved translations entering study generation and no leaks to blind listeners.

Public references: [Prism](https://docs.sarvam.ai/api/token-factory/models/sarvam-prism) and [Mayura](https://docs.sarvam.ai/api/api-guides-tutorials/models/mayura).


## 16. Owner studio workflow update

The owner studio opens at / and /admin. Show only real speech. Keep test fixtures isolated from the working library and review queue. The original blind player remains at /lab. Display the latest real CLI batch alongside hosted experiments, with local-only playback and review files. Never upload local recordings automatically.

After explicit credit confirmation, open the new experiment and show each take as it becomes available. Compare one emotion at a time and reuse settings for additional batches. Review one active, unreviewed take at a time. Saving a review advances to the next take. No owner action counts as a listener vote.
