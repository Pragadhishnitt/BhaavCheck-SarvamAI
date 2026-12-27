[BhaavCheck](README.md) / Design notes

# BhaavCheck build specification

This document records the original build plan and later milestone decisions. Some sections describe planned features. For the current workflow, start with [local setup](README.md#local-setup) or the [Studio guide](docs/studio.md).

[Data model](#6-data-model) · [Security and quality](#10-security-and-quality) · [Milestones](#11-milestones) · [Owner workflow](#16-owner-studio-workflow-update)

> **Historical design.** Later releases changed the sample size, selection order, playback timing and audio delivery. See [current voting behavior](docs/voting.md) and [operator instructions](docs/studio.md) before using the original milestones as a checklist.

## 1. Context and goal
Solo entry for the Sarvam Year-End Hackathon, Beta Testers track. Submission closes at midnight IST at the end of 29 Dec 2026.

BhaavCheck answers: **do native listeners hear the emotion that Sarvam's latest TTS model was told to perform?** It collects blind votes, reports findings, and stitches the best-voted takes into one audio scene.

Start with Tamil. Target ten Indian languages in Milestone 3B (§17). Open each independently after verifying the voice, translations, reviewed takes and human comprehension recording. A language listed in configuration is not yet a live study.

## 2. Two modes
- **study**: neutral sentences whose words do not reveal the emotion. Feeds the findings.
- **scene**: a short story script. Takes are voted on, and winners are stitched. Excluded from study statistics.

## 3. Stack
- Python 3.11+, FastAPI, Uvicorn
- Plain HTML, CSS and JavaScript (no build step), mobile first
- Supabase: Postgres plus a private storage bucket for audio
- Deploy the voter and internal native-review services together. Keep the owner studio local. Use PostgreSQL for durable sessions, assignments and limits, and private Supabase Storage with signed audio access for recordings and stitched WAVs.
- Python `wave` module for stitching
- `pytest`

## 4. Sarvam products
| Product | Model | Use |
|---|---|---|
| Text to speech | `Sarvam's latest TTS model` | Generate takes |
| Speech to text | `saaras:v4` | Transcribe takes to flag possible missing words |
| Chat | `sarvam-105b` | Split a scene by speaker and suggest tags |
| Sarvam Prism | Decisions API, choice | Screen untagged sentences for emotional cues (planned) |
| Mayura | `mayura:v1` | Draft study text for ten Indian languages and back-translate each draft into English for review (planned) |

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
- **listeners**: id, nickname, first_language, study_language, voice_professional (self-reported), device (headphones or speaker), passed_check, quality_status, created_at
- **votes**: id, listener_id, clip_id, heard_emotion, flag_robotic, flag_wrong_word, created_at. Unique on (listener_id, clip_id).

Save failed generations too, with the error.

## 7. Pages
### `/admin` (password protected)
- Study form: sentence, language, voice, emotion, takes (default 3).
- Scene form: paste script, get 105B suggestions as an editable table, then generate only after confirmation.
- Clip list: play, transcript, warning and missing-word flags, deactivate.
- Show the number of API calls before generating.

### `/vote?lang=ta`

Use a dedicated Join link for each language in §17. Serve only reviewed, active, non-mock clips in the selected language. Enable each language once its content and check are ready.

1. Consent line: AI-generated voices; we store a nickname and your answers.
2. Nickname, first language, device and whether the listener works professionally with voices. Someone may be both a native speaker and a professional.
3. Language check: draw two distinct human recordings in the selected language from four to eight verified prompts. Ask for a number or clock time after each. Keep listeners who fail out of the results.
4. Target 12 short clips, fewest eligible votes first, shuffled. One at a time, replay allowed.
5. Options: Happy, Sad, Angry, Fear, Neutral or can't tell. Optional flags: robotic, wrong word.
6. For long clips ask: "What emotion do you hear at the END?"

**Blind rule:** the page and its API responses must never expose intended emotion, tags, text, take number or mode. Use opaque file names and signed URLs.

### `/results`
- Apply the eligibility and quality rules in §17 before calculating any figures. Report native listeners separately from other fluent participants. Professional status is an overlapping attribute, so never add these counts together.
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
| 27 Dec | 3A · Protected Tamil voting pilot and deployment | Verified, blind phone session completes and abuse checks pass (§17) |
| 27–28 Dec | 3B · Ten-language rollout and recruitment (§17), with Mayura drafts and English back-translation (§15) | Each open language passes its own launch checks. Track outstanding languages separately. |
| 28 Dec | 4 · Results, fading, scene mode with 105B, scene voting and Prism (§15) | Findings render for eligible votes by language |
| 29 Dec | Stitching, export, README, polish | Full demo runs on the live URL |

If behind, drop 105B suggestions first, then fading. Never drop voting, results or the blind rule. Begin collecting language-check recordings during 3A. Do not delay results for late languages or bypass a missing check to meet a posting date.

## 12. Owner tasks (ask, don't invent)
- Confirm access and check credit use after the first calls.
- Arrange native review of each language and supply its language-check recording and answers.
- Create Supabase and Vercel accounts and set secrets.
- Check the hackathon's beta rules before sharing generated clips publicly.
- Commit daily, follow the staged posting plan (§17), send the product feedback form, submit.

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


## 15. Study preparation — Mayura (3B) and Prism (4)

These are planned integrations. Milestone 2 completion remains independent of both. Preserve the existing Tamil-only flow.

- **Mayura drafts** — In the owner studio, accept English or Tamil input and any subset of the ten study languages. Use English input as the reference. Preserve Tamil input verbatim. For other targets, translate Tamil to English once and have the owner review that reference before generating drafts. Direct native entry, including Tamil-only input, still bypasses translation.
- **English back-translation** — Translate each generated draft back into English using only its current untagged wording and language. Show the original source, English reference, editable target draft and English back-translation together. Let the owner compare meaning, names, numbers, negation and emotional cues before spending synthesis credits. An English match alone cannot establish accuracy or naturalness.
- **Edits and approval** — When a draft changes, mark its back-translation stale and clear its approval. If the reference changes, reopen review for all dependent drafts. Retry failed or stale translations individually after confirmation. Owner approval of the current English back-translation permits private synthesis. Mark native wording approval with a checkmark only after a fluent reviewer approves that revision. Address explicit requests for changes before generating. Require current native approval of meaning, naturalness and emotional neutrality before a translated draft enters voting. Keep other approved languages usable.
- **Call estimates** — Show reference, forward and back-translation calls separately before confirmation. For all ten languages from scratch, English input needs 20 Mayura calls (10 forward + 10 back). Tamil input needs 19 (1 English reference + 9 forward + 9 back). The original Tamil needs no round trip. Reuse unchanged translations across emotions and takes. Rechecking just one edited target costs one back-translation call.
- **Study records** — Keep the source, English reference, target language, exact draft version, English back-translation, review status and shared group ID. Apply emotion tags only during synthesis. Allow different sentences and emotions per language. Compare languages on matched content only. No translation calls during voting.
- **Prism** — Check each distinct language and final sentence once before synthesis. Send only the untagged text and language, without audio, intended emotion or listener answers. Ask which cue the words alone suggest using happy, sad, angry, fear or no clear cue. Save the choice and option probabilities. Surface emotional cues for human review. Editing a sentence invalidates its check and approval.
- **Admin and privacy** — Show separate per-product call counts and require explicit confirmation before external requests. Use offline fixtures in mock mode. Verify current API contracts before implementation. Keep these outputs out of voting payloads. Failed checks remain visibly unchecked and can be retried independently.
- **Results** — Show the text cue beside the requested performance and listener distribution for approved pairs, split by language and voice. Keep model predictions out of vote counts and recognition rates. Report small samples and possible translation or voice effects.
- **Acceptance** — Test both input paths across all ten languages, Tamil-only bypass, language-specific voting links, a flagged draft, an edited translation, unavailable services and an unchanged sentence reused across takes. Verify the 20/19 call estimates, stale and failed back-translation handling, single-language retries and reuse across takes. Verify private generation with English approval alone, block stale or disputed wording, and keep translations without native approval and all review text out of blind voting.

Public references: [Prism](https://docs.sarvam.ai/api/token-factory/models/sarvam-prism) and [Mayura](https://docs.sarvam.ai/api/api-guides-tutorials/models/mayura).


## 16. Owner studio workflow update

The owner studio opens at / and /admin. Show only real speech. Keep test fixtures isolated from the working library and review queue. The original blind player remains at /lab. Display the latest real CLI batch alongside hosted experiments, with local-only playback and review files. Never upload local recordings automatically.

After explicit credit confirmation, open the new experiment and show each take as it becomes available. Compare one emotion at a time and reuse settings for additional batches. Review one active, unreviewed take at a time. Saving a review advances to the next take. No owner action counts as a listener vote.


## 17. Protected voting and ten-language recruitment (planned)

### 3A · Protect the first ballot before recruiting

- Build a mobile-first Join page. Show the language, estimated time, AI disclosure and what is stored. No account or microphone required. Keep owner, local recording and reveal routes off the public service.
- Validate a managed bot challenge server-side at join (for example Cloudflare Turnstile). Check hostname, action and single-use token. Reject expired or replayed tokens. Offer retry on verification outages. Rate-limit joins, failed checks and votes per session and network. Never disqualify a shared network solely by IP.
- Require human-recorded comprehension clips in the selected language, separate from the study. Use owner contributions or credited, fluently reviewed FLEURS speech. Verify both typed answers server-side without disclosing a per-question result. Never use synthetic speech as a fallback. Failed checks cannot reach scored clips. Limit repeated attempts.
- Use a signed, secure, HTTP-only session cookie and server-side language-bound assignments. Resume an existing session after refresh. Offer only its current clip, through short-lived opaque audio access. Accept one answer per issued step and enforce listener/clip uniqueness atomically. Reject guesses for unassigned clips, cross-language submissions and repeated requests.
- Enable answers after playback ends. Check elapsed time on the server from audio delivery, allow replays and accommodate slow connections. This is a deterrent, not proof of attention. Hold repeated suspicious patterns for review. A single repeated label, a replay, “can't tell” or a mismatch with the intended emotion is never by itself a reason for exclusion.
- Count only completed, comprehension-passed sessions cleared for analysis. Record exclusions and reasons separately. Avoid persistent device fingerprinting. Report that identity and attentiveness cannot be guaranteed.
- Test a genuine session, failed comprehension, challenge replay, duplicate submissions, concurrent tabs, impossible timing, switching languages, shared networks and dropped connections. Verify the blind rule in every browser response. Use isolated fixtures only.

### 3B · Open each language independently

| Target window (IST) | Languages and Join query codes |
|---|---|
| Day 3 · 27 Dec | Tamil (ta), Telugu (te), Hindi (hi), Malayalam (ml), Kannada (kn) |
| Day 4 · 28 Dec | Bengali (bn), Marathi (mr), Gujarati (gu), Punjabi (pa), Odia (od) |

- Use `/vote?lang=<code>` and the corresponding `<code>-IN` API locale. Validate language-specific script, voice support and natural pronunciation before batch generation. Review localized instructions, answer labels and translated study lines with fluent speakers. Keep native-written content available alongside Mayura drafts.
- Keep every language closed by default. Require owner confirmation of public sharing permission, four to eight reviewed human recordings with private answer keys, sufficient active reviewed real clips, and a successful end-to-end phone pilot. Never substitute another language or expose unfinished ballots. Show missing prerequisites privately to the owner.
- Time the full flow including join and comprehension. Advertise “about two minutes” only if supported by phone trials. Otherwise shorten the round consistently or adjust the invitation. Test the actual public link before posting. Report only languages that work end to end.

### Recruitment and posting

- Keep the five Day 1 build updates unchanged. Reserve one later X post per ready language, up to five per day. The windows above are targets, not an automatic schedule. Swap in a ready language or postpone if a recording or pilot is missing.
- Give each post its own hook and a native-script graphic. Invite native speakers and voice professionals to give about two minutes. Use a direct language-specific Join link in the first reply. Avoid disclosing study sentences, target emotions, private names, guide links or beta recordings.
- Put @SarvamAI, @SarvamForDevs and #SarvamYearEndHackathon at the end. Manually submit each published post for review. No automatic posting. Track language readiness, link testing, publication and approval separately.
