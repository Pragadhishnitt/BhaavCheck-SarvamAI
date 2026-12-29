[BhaavCheck](../README.md) / Owner Studio

# Studio guide

[Local setup](../README.md#local-setup) · [Generate speech](#generate-real-speech) · [Prepare a pilot](#prepare-a-pilot) · [Voting walkthrough](voting.md) · [Results](#read-the-results) · [Storage](#use-supabase-storage)

Open the [local Studio](http://127.0.0.1:8765/admin) and sign in. The Library groups real recordings by experiment, including the latest local live CLI batch when using local storage.

## Archived auditions

**Library → Archived / Unselected** holds private, unreviewed auditions that were set aside during selection. The Library header includes these recordings in its totals. Search all archived experiments by wording, voice or request ID and filter by language or emotion. The list adds cards in groups of 40 as you scroll. Search runs across the full selection.

**Restore to Review** returns one take to the review queue. It keeps the original audio, request ID, review flags and notes. It does not publish the take. **Review** counts only active, ready, unreviewed recordings outside this archive. A zero badge is hidden. **Pending creation** is a separate queue for approved text.

Archive membership is local to this installation. If an operator has configured a private `BHAAVCHECK_ARCHIVE_PATH`, back up the index outside the checkout. A new Studio starts with an empty archive. Avoid transferring the index to independent installations.

## Loading and refresh

The remote Library can reuse an authenticated in-memory snapshot for 45 seconds. Studio writes invalidate it. Set `STUDIO_PRELOAD_LIBRARY=true` to start one private read on remote Studio startup. Results navigation can reuse the selected snapshot in this tab for 30 seconds. Opening a remote Library also starts one read of the default overview. These reads never call a generation provider.

Use the Library refresh arrow or **Results → Refresh** for an immediate new read. Investigations recheck the snapshot before launch. Exports query the current data and can include votes received since the visible snapshot. Refresh first when checking counts. Browser storage does not persist these caches.

## Review a batch

In **Library → Recordings**, open **All languages** to filter by the language of the text. A Malayalam recording using a Hindi voice appears under Malayalam. The menu lists languages present in the Library. Combine it with search, emotion and status. Refreshing the list keeps your selection if that language is still present. **Pending creation** has its own filter.

1. In **Library**, select an experiment and an emotion. Choose **Play all** to compare performances. Click the waveform to seek.
2. Open **Review** for the next active, unreviewed take. Flag wording or pronunciation problems separately from weak emotion. A flat performance can be useful evidence.
3. Add notes and choose **Save & next**. Search the Library by sentence or voice to revisit a take. Deactivated takes leave the queue and can be restored from **Inactive**.

## Dictate a sentence

Dictate converts speech into editable text. Use **Create** for an experiment or **Languages → Translate** for a source. In a private owner installation configure your own `SARVAM_API_KEY`, `MOCK_SARVAM=false` and `STUDIO_LIVE_DICTATE=true`, then restart Studio. Use localhost or HTTPS and grant microphone access. The public guest experience has no owner Dictate access.

1. Choose **Dictate** and speak a single line in any study language. Stop within 30 seconds and listen to the local preview. **Discard** before sending uses no credits. Switching tabs or leaving this view can clear an unfinished recording.
2. Leave **Auto-detect language** selected or choose the language yourself. **Transcribe → Transcribe recording** sends only the new audio for one paid call. Studio keeps a request receipt. The recording does not become a library take, study response or human listening check.
3. Check the detected language, wording, numbers and names. For Malayalam look for **മലയാളം**. Open **Raw transcript** to compare the recognition with the finished text. If detection is wrong, select the language and confirm **Transcribe again**. The same local recording can be reused until discarded or inserted. There are no automatic retries.
4. Insert the edited line. Studio changes the destination language on insertion and refreshes the Create voice choices and request preview. Existing wording in the same language receives an append. If the destination contains another language, preserve or clear it first. A locked translation must be edited through the language desk.
5. In **Translate**, an English source can be saved directly. Other source languages need a separately confirmed Mayura call to create the English reference. Review it before selecting translation targets. Dictation support is independent of whether a synthesis voice is configured.

[Dictate language codes](https://docs.sarvam.ai/api/api-guides-tutorials/dictate/how-to/audio-and-languages) differ for Odia. Studio uses `od-IN` internally and sends `or-IN` to Dictate. Auto-detection can make mistakes, especially on short or mixed-language recordings. Studio checks letters against the expected writing system before insertion. Hindi and Marathi both use Devanagari, so only a fluent review can confirm the actual language and meaning.

## Generate real speech

> [!CAUTION]
> Live requests can spend credits. Check provider usage before retrying a failed or interrupted batch. Keep API keys, private model names and recordings out of Git.

Set `SARVAM_API_KEY`, the private `TTS_MODEL` value and `MOCK_SARVAM=false` in `.env`. Restart the Studio. Choose one of the following workflows.

### From the Studio

Enable `STUDIO_LIVE_TTS=true` and restart. Transcription has its own switch and stays off by default. You can add comma-separated Tamil speaker IDs with `STUDIO_EXTRA_VOICES`.

For text you already have, open **Create** or **Reuse settings** and enter the sentence in the target script. For a translation, start in **Languages → Translate**. Compare the English back-translation with the reference, then select **Approve English comparison**. Open **Library → Pending creation** to configure the approved text. Approval alone spends no synthesis credits.

You can generate a private audition while native review is pending. A request for changes blocks that revision. After editing, check the new back-translation and approve it again. A translated line needs native approval of its current wording before it can enter a ballot.

| Voice plan | When to use it |
| --- | --- |
| **Single voice** | Audition pronunciation with one take before a larger batch. |
| **Compare two voices** | Give both speakers the same text, emotions and take count. |
| **Pairs by emotion** | Choose a different pair for each emotion. Compare the voices within each pair because changing speakers can also change how an emotion sounds. |

Open **Preview speech requests** to check the tags and the 500-character limit, including tags. Two voices × five emotions × three takes means **30 synthesis calls** for one sentence. **Transcribe each take** adds up to 30 speech-to-text calls. Listen to flagged words before treating them as errors.

**Review & generate** shows the cost confirmation. Cancel there to keep the preview free. After confirming, keep the tab open until generation finishes. If interrupted, refresh the Library before retrying any paid request.

### From the command line

Put one neutral Tamil sentence checked by a fluent speaker in `sentence.txt` without tags. The default voice is `gokul_ta_narration`. In an activated environment, start a new batch with one Happy take.

```sh
python scripts/generate_takes.py --live --first-only
```

Listen in the [blind player](http://127.0.0.1:8765/lab) and check credit usage. Running the first command again starts another batch. To finish the latest live batch, run this once.

```sh
python scripts/generate_takes.py --live --resume
```

Resume skips successful takes. Transient errors may cause up to three requests per remaining take. Run one generator at a time. To change the emotion, append the same option to both commands, such as `--emotion sad`. Choices are `happy`, `sad`, `angry`, `fear` and `neutral`.

## Prepare a pilot

Use **Languages** to review translations and English back-translations with a fluent speaker. Check pronunciation and run a phone pilot before opening each language.

### Which approval do I need?

| Decision | What it establishes |
| --- | --- |
| Owner audio review | The owner assessed a take or marked it reviewed. A reviewed, active direct entry can be considered for a private test. |
| Native wording or audio review | A fluent reviewer assessed the assigned revision or recording. Editing a translation reopens its checks. |
| Listening-check verification | A fluent reviewer checked the separate human comprehension material. This says nothing about the quality of generated clips. |
| Save private selection | Stores the pool, checks and draw size. Phone access still needs a configured invitation and a compatible hosted service. |
| Public release | A separate authorization and deployment makes the registered selection available to eligible listeners. |

For a language with verified hosted checks, choose **Use the four verified hosted listening checks** when preparing the round. Reuse the reviewed recordings. For an already published language, use its **Test on phone** button. Its selection is locked.

### Self-reported rounds

For Bengali, Marathi, Gujarati, Punjabi and Odia, **Prepare pilot** supports a separate exploratory study. Listeners explicitly confirm their understanding. No listening questions are scored. A pending review can continue independently. The **Bulk approved** label records owner permission after technical validation. It does not certify that anyone listened to the clip.

Each of the five initial pools has 72 recordings from 12 scripts. A 15-clip round uses each script before repeating three in different emotions. Some voices speak across languages. Check pronunciation with fluent listeners and interpret any differences in the context of the voice mix.

### Record listening checks

In the local owner Studio, open **Languages → Prepare pilot** and select the language. Load a private question sheet or enter the lines and questions manually. Include a whole number or clock time as the private answer. Use **Record**, **Stop** and playback on each card. Retake a line as needed. The browser creates a mono PCM WAV and stops at 30 seconds. Existing WAV uploads still work. Voters and invited reviewers never need microphone access.

Before a pool is ready, **Download private draft** saves the questions, answer key and recordings together on your device. Keep this file private and outside the repository. Restore it through the same file picker. To check a returned recording set, select the owner sheet and speaker draft together. Matching answers still need a fluent audio review. **Save private selection** sends the reviewed set to private storage and leaves release settings unchanged.

### Licensed listening checks

The project supports [Google FLEURS](https://huggingface.co/datasets/google/fleurs) human speech under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Conneau et al.](https://arxiv.org/abs/2205.12446) describe the collection. Selected files are converted to mono PCM WAV and level adjusted. Each licensed check needs a fluent review matched to the recording, question and answer. The listener sees the credit on the check. The study excludes these clips from emotion recognition scores.

### Test and manage a round

Open **Languages → Prepare pilot**. A private selection stores the recordings and checks for a language. Publishing a round requires a separate release step. Registered rounds appear under **Public voting**.

| Action | What happens |
| --- | --- |
| **Test on phone** | Opens a private QR code and copy option when testing is configured. Scan it to exercise the full round. Test votes stay out of public results. |
| **Copy link** | Copies the public ballot URL. Share it with eligible listeners. |
| **Pause** | Removes that language from the picker and blocks new public answers, including those from sessions in progress. Saved answers are kept. |
| **Resume** | Rechecks eligibility and reopens the same link with the same recordings. Listeners with a valid session can refresh to continue. |
| **Refresh status** | Reloads the round status and private pilot counts. Use it if another tab changed the round. |

For a phone test, confirm your understanding or complete both checks as prompted. Try autoplay on and off, submit an emotion before the clip ends, replay another clip and refresh mid-round to check that your progress survives. Finish and verify the private pilot count. **Try another language** returns to the public picker. To test a second language privately, open its own **Test on phone** invitation in Studio.

Pausing keeps the published selection locked. Prepare a separate release if you need to change the recordings or round size.

## Read the results

[V4 workbench](workbench.md) covers interactive charts, eligibility, citations, voice notes, approvals and reproducible exports. [Reporting setup](reporting.md) covers separate progress and invited-judge applications. Existing moderation and tables are under **Data & Exports**.

Open [Results](http://127.0.0.1:8765/results) and select a **Study language** and **Listener group**. Study rounds contain 12 or 15 distinct recordings, so one completed session contributes several votes. Completed, cleared public sessions count within their own study. **All · Listening checks** includes sessions that passed both questions. **All · Self-reported** shows the five exploratory languages. Selecting a single language opens its corresponding study. The CSV and findings exports identify the method. Keep the two sets of estimates separate. Private pilots, owner reviews and scene votes stay separate.

1. **Read the counts first.** Check both listeners and votes for the group you are comparing. Treat groups with fewer than ten votes as too small for conclusions. First language and professional experience are self-reported and can overlap.
2. **Read across a row of Intended emotion → heard emotion.** The matching column counts correct identifications. Divide it by all votes in that row to get recognition. **Can’t tell** contributes to the denominator. Robotic and wrong-word flags can accompany any answer and add no extra votes.
3. **Investigate a take.** The shortlist highlights recordings with at least ten votes and a disagreement or feedback flag. Use **Per-take evidence** to find the request ID, search for it in **Library**, then replay the recording alongside another take of the same line.
4. **Check what changed.** Compare takes with the same wording, voice and intended emotion. For passage length, use matched groups. A **Long** badge means the recording is at least ten seconds long. Duration alone cannot establish that an emotion faded.

### Recognition and confusion answer different questions

The offline analysis in Results uses the same filtered votes. Choose one language. Use **Evidence settings** to choose the minimum for each target. The exploratory default is three votes from two sessions. The standard preset is ten votes from five sessions. A confused answer is a choice of another named emotion, including Neutral. **Can’t tell** counts in the denominator but is neither a match nor a named alternative. If ten responses contain seven matches, two other emotions and one uncertain answer, recognition is 70% and confusion is 20%. The remaining 10% is uncertainty. A tie can have multiple leaders.

Results defaults to all playback versions. Use the Playback filter to separate them. Older long-clip questions asked about the ending. New study sessions allow earlier answers and ask about the overall impression. Separate those versions before investigating fading. For cross-language comparisons, also account for wording, voice and the mix of listeners.

**CSV** and **Findings** use the current filters. Generation metrics and public session quality cover all listener groups for the selected language. Keep detailed exports private and remove identifiers before sharing findings.

In **Scenes**, edit dialogue manually or request speaker suggestions. Shorter rounds use the available takes. The editor joins compatible winning recordings with a 300 ms pause between lines.

## Use Supabase storage

Local storage uses ignored files under `experiments/studio/`. The hosted backend uses a **separate** library. No automatic data migration occurs.

1. Use a dedicated Supabase project. Set `DATABASE_URL` to its PostgreSQL connection URI with schema privileges, `SUPABASE_URL` to the project root, and `SUPABASE_SERVICE_KEY` to the server-side credential. Keep these out of Git. The service key alone cannot run SQL.
2. Set `STUDIO_BACKEND=supabase` and keep paid features disabled during setup. On a fresh project, run `python -m app.store` from the repository root. It applies [001 · Studio](../migrations/001_studio.sql) and creates or checks the private audio bucket. The success message covers only this first step.
3. In the Supabase SQL editor, apply the remaining migrations in order. For an existing project, check which migrations are already present and apply only the missing ones.

   | Migration | What it adds |
   | --- | --- |
   | [002 · Voting](../migrations/002_voting.sql) | Listener sessions, votes and rate limits |
   | [003 · Research](../migrations/003_research.sql) | Translations, review assignments, scenes, request tracking and saved selections |
   | [004 · Listening reviews](../migrations/004_listening_reviews.sql) | Human recording banks, invitations and reviewer answers |
   | [005 · Publication](../migrations/005_publication.sql) | Availability and version checks for published rounds |

4. Restart Studio. Open **Library**, **Languages → Listening checks** and **Languages → Prepare pilot** to verify that the corresponding tables load. A new project starts empty. The migrations enable row-level security. Configure access for the server roles separately and keep the bucket private.
5. To return to the local library, set `STUDIO_BACKEND=local` and restart. Local live import is disabled while using Supabase. The owner lab includes an unauthenticated reveal route, so keep the owner server on loopback.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| No clips appear in Prepare pilot | Check language, pool, active status, audio review, duration up to 30 seconds and approval of the exact translated revision. A verified question bank alone does not qualify study takes. |
| Selection saved but no phone test | Check private phone configuration and the active hosted release. Published rounds have their own card. |
| Next clip feels slow | Compare the [complete playback transition](voting.md#measuring-the-wait). The latency recorded at generation time measures different work. |
| Sign-in returns 503 | Set both `ADMIN_PASSWORD` and `SESSION_SECRET` in the root `.env`, then restart. |
| Sign-in returns 429 | Wait one minute before trying again. |
| Session disappears over local HTTP | Keep `COOKIE_SECURE=false` on loopback and use the same hostname throughout. |
| The player reports no experiment | [Generate a mock batch](../README.md#5-try-the-player-without-spending-credits) and reload the player. |
| Library is empty after a mock run | Open [the lab](http://127.0.0.1:8765/lab) for placeholders. The Library shows real takes only. |

Run `python -m pytest -q` from a Git checkout. The confidentiality test inspects tracked files. Storage tests simulate private bucket responses.

For an isolated microphone test, run `node tests/recorder.cjs` with Playwright and Chromium installed. Optionally set `CHROME_PATH` to a local Chrome executable. The test uses a simulated microphone on a disposable loopback server and never accesses the working library.
