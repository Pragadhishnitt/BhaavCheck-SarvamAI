[BhaavCheck](../README.md) / [Studio](studio.md) / Voting

# How a listening round works

**What happens between tapping Next and hearing the next voice?** The server saves one judgment, chooses an eligible recording and delivers it to the player. The speech was generated before the round. Voting makes no speech generation or transcription calls.

## The moving parts

| Component | Responsibility | Where to read |
| --- | --- | --- |
| Local Studio | Create recordings, review them and save selections | [Studio](../app/studio.py) and [preparation](../app/preparation.py) |
| Listener | Show the current step, play audio, recover after a lost response | [Page](../voter/listener/index.html) and [player](../voter/listener/vote.js) |
| Voter service | Check access, assign clips, accept answers and serve private audio | [Routes](../voter/main.py) and [ballot helpers](../voter/ballot.py) |
| Review service | Collect invited feedback separately from blind voting | [Review](../review/main.py) |
| PostgreSQL and private storage | Keep selections, sessions and votes in tables and WAVs in object storage | [Migrations](../migrations/) and [storage setup](studio.md#use-supabase-storage) |
| Local Results | Filter eligible votes and calculate distributions | [Reports](../app/research.py) and [confusion analysis](../app/insights.py) |

A **take** is one generated recording. Several takes can share an experiment, wording and requested emotion. A **selection** is the saved pool of eligible recordings and any required human checks for one round. Each listener hears a subset. A **session** represents one attempt in a browser. Session counts cannot establish unique human identity.

Self-reported rounds have a separate session identity. They leave the comprehension flag false, even after completion. A missing check never switches a checked round to self-report. Study settings and the exact selection are fixed for each publication.

## From opening a link to saving a vote

1. **Open the round.** The language picker lists available public rounds. Opening a link checks the current release. A returning listener with a valid session can resume the assigned step. The public share code identifies the language.
2. **Join.** The server requires consent and a browser challenge in both studies. In a self-reported round, it also requires explicit confirmation that the listener understands the language. It then assigns the first study clip. In a checked round, the server assigns two different human prompts. Each requires a number or time. Both answers must be correct. The listener gets no per-question feedback that reveals the answer key.
3. **Listen.** The page offers Happy, Sad, Angry, Fear, Neutral and Can’t tell. The requested emotion, script, voice settings, take number and provider trace stay off the ballot. A replay plays the same recording. Optional quality flags accompany the answer.
4. **Submit.** The server locks the session, checks the current step, verifies audio delivery and checks elapsed time. It records one vote for that session and clip. A second submission for the same step cannot create another vote.
5. **Continue or finish.** The server saves the next assignment in the same transaction as the vote. After the last answer it marks the session complete and checks whether it needs quality review. [Results](studio.md#read-the-results) applies additional eligibility filters.

## How the next recording is chosen

In [the voter service](../voter/main.py), `candidates` filters out recordings that are unavailable, ineligible or already answered by this listener. `choose` ranks what remains. For new study sessions it compares these criteria in order. An earlier criterion takes precedence over all later ones.

1. How often has this listener heard this wording with this requested emotion?
2. Has the listener already heard this experiment with this emotion? Prefer another batch when a combination has to recur.
3. How often has this wording appeared, and was it the last line played?
4. How many cleared, completed votes has this take received in the same cohort?
5. How often has this target appeared for this listener? After two long clips, favor shorter clips when otherwise tied.

The database randomizes ties. This makes the draw varied while still considering coverage. It does not guarantee equal exposure, exactly three clips per emotion or a different speaker every time. If a pool has 14 wording–emotion combinations for 15 slots, at least one combination must repeat. A different recording can still fill that slot.

## Playback and recovery

New study sessions use the whole-clip question. The player attempts autoplay in a visible tab. Listeners can turn it off, pause or replay. If the browser blocks sound, tap **Play**. The listener can select an emotion once playback starts and submit after one second or half the clip, whichever is shorter. The two human checks still require full playback in the interface. Elapsed time is a safeguard, and cannot prove attention.

Older sessions keep the rules assigned when they joined. In particular, older long recordings can still ask about the ending. Treat those responses separately when studying how emotion changes over time.

### Two delivery paths

| Situation | What happens |
| --- | --- |
| A compatible player joins, advances to another check, passes the last check or submits a nonfinal vote | The server commits the assignment, reads the newly assigned WAV and rechecks the current step before sending the audio and blind step information together. |
| Refresh, older players or an inline storage failure | The player receives the current step with a short-lived ticket and fetches that recording separately. The ticket is bound to the session and step. |
| Connection drops during submission | The player checks the saved state. If the server advanced, it resumes that step. A retry cannot add another vote for the same clip. |
| A clip becomes ineligible during retrieval | The delivery check blocks the audio. A failed fetch does not undo an already committed vote. |

The player never receives a future unassigned recording. The voter verifies that storage is private, reads the object with server credentials and rebuilds the WAV without ancillary metadata. It reuses network connections and sends private, non-cacheable responses. Waveform drawing runs separately from playback.

The player requests lossless FLAC when the browser advertises support. The server can encode validated 16-bit mono or stereo PCM with the same sample rate and channels, keeping WAV for small files, unsupported formats, missing encoders or a larger encoding. Neither the source recording nor the study timing changes. If FLAC decoding fails before playback, the browser switches to WAV for the current page and retries the same step using its audio ticket. No answer is resubmitted.

The next question can appear while audio downloads. Controls remain gated on playback. The browser still buffers the entire file before playback, so slow connections can cause a noticeable wait.

## Measuring the wait

Separate three clocks when investigating latency.

- **Generation** measures the earlier synthesis and save operation shown in Studio.
- **Server delivery** includes authorization, database work, storage and WAV processing. The response exposes stage durations in `Server-Timing`.
- **Perceived wait** runs from pressing Next until the new sound plays. Device, network, autoplay policy and decoding all matter.

With inline delivery, a vote response includes the audio work that previously took another request. Compare the complete transition across paths. Comparing only the duration of the vote request can make a faster transition look slower. Use a private pilot to check playback. Never publish network captures containing cookies, tickets, private links or audio.

The server measures lossless encoding separately as `encode`. The browser sends three durations in milliseconds with the next answer using `X-Clip-Ms`. They cover the audio request through response headers, the response body through completed download, and local preparation through the first `canplay` event. On the separate ticket path these exclude the preceding state or vote request. Readiness can precede audible playback. These optional client measurements are untrusted diagnostics, never inputs to scoring or moderation. They omit abandoned steps and never require a separate request.

## Verify locally

From the repository root, use the activated Python environment. The browser test requires Node.js, Playwright and Chromium. The tests use isolated data.

```sh
python -m pytest -q tests/test_voter.py
node tests/playback.cjs
```

[Server tests](../tests/test_voter.py) exercise timing, duplicate and stale submissions, storage failure, withdrawal and resume. [Browser tests](../tests/playback.cjs) check autoplay, early answers, fallback and the number of audio fetches. These tests cannot establish how a specific phone or mobile network will behave.
