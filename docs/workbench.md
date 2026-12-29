# BhaavCheck V4 · Research workbench

[Studio](studio.md) · [Run locally](../README.md#local-setup) · [Separate dashboards](reporting.md)

## Follow a result to its source

1. Open [Results](http://127.0.0.1:8765/results). **Overview** lists all 11 languages. Selecting a language card resets the other filters. The cards use overall counts. The metrics underneath reflect the current filters. An empty language stays visible with no recognition estimate.
2. Choose the audience, playback version and round. The short round code identifies a cohort. **Refresh** takes a new snapshot. The active report stays fixed while voting continues.
3. In **Emotions**, read across a requested emotion to see what listeners chose. Select a heatmap cell, response flow or recognition bar. Check the numerator, denominator and contributing takes. Expand one to listen, verify placement and request ID, or open that exact take in **Library**. The heatmap switches between counts and row percentages. Both charts offer tables, PNG and SVG. The caption shows language, listener group and vote count. Expand **Source details** for playback version, round and snapshot ID. Both image formats retain the caption and snapshot ID even if the details are collapsed.
4. Choose **Investigate this pattern**. The local question matcher suggests a topic, target and response. Verify those choices. Free text stays in the browser. Review limitations and the allowed outgoing evidence before confirming a run. Use **Verify counts** and individual citation buttons to inspect frozen values, contributing clips and what the model saw. An evidence code such as E3.1 is local to its snapshot and tool.
5. Separate the observation, possible explanation and proposed experiment. A listener selecting another emotion is evidence about perception. It cannot by itself establish why the delivery sounded that way. **Open draft in Create** copies a starting configuration. Review the script, voices, placement, repetitions and any new translations. Generation requires separate confirmation. No study is published by creating a draft.
6. Approve the finding only after checking the evidence. **Findings** searches approved work across scopes. A historical snapshot keeps its counts if new votes arrive. Audio playback still needs access to the original stored file. A missing original cannot be restored from a report.

## Reading the numbers

| View | What to check |
| --- | --- |
| Overview | Eligible judgments and sessions, current selection coverage, exposure deficits and activity by completed session date in India. A deficit is additional judgments needed to reach ten per selected take in the chosen slice. It is not a recruitment estimate. |
| Emotions | Recognition equals matches divided by every eligible judgment. Confusion means a different named emotion. “Can’t tell” is separate and remains in the denominator. A dash means absent or suppressed evidence. |
| Voices & Takes | Match voice comparisons on wording, language, target, configuration and playback. Repetitions also share an experiment and voice. Matched translations require a linked source. Compare within each set. Voice ID language markers do not establish accent or fluency. |
| Quality | Listener flags, device, generation errors, average generation latency, wording and duration. An owner review is separate from a listener response. Prism cues describe text. A Saaras discrepancy is a prompt to listen. Generation time does not measure playback delay. |
| Research Agent | Inspect support, competing explanations and a proposed controlled test. A result can abstain or fall back to local analysis. |
| Findings | Search, reopen and export approved evidence. Import a redacted JSON file for read-only inspection. |
| Data & Exports | Original tables, owner CSV and Markdown, session quality review. Moderation changes eligibility. Keep raw owner exports private. |

Eligible votes come from completed, cleared public studies with real, active, ready recordings in the study language. Pilots, scenes, owner notes and held sessions are excluded. Six languages require scored listening checks. Five use self-reported understanding. Each pooled view uses one method, weighting by judgment count. First-language matching and voice-professional status overlap. A browser session can contain repeated judgments and is not proof of a unique participant.

Open **Results → Evidence settings**. **Explore** uses 3 votes and 2 distinct sessions per group. **Standard** uses 10 votes and 5 sessions. Pick a preset or enter both numbers, then choose **Apply settings**. Each browser remembers its own choice. A vote minimum of 3–10,000 and a session minimum of 2 up to the vote minimum are accepted. The check applies independently to every group. The same two sessions can contribute several votes.

The scope, snapshot, research previews and new findings record the effective settings. Earlier snapshots without settings use the original 10/5 rule. Changing the minimum does not change the votes, relax public reporting or remove the small-cell suppression used for provider evidence and redacted files. Preview the allowed evidence before paying. A small group may disclose only sample sizes. A comparison can require multiple supported groups, matched controls or all five targets. This is a descriptive screening rule, not a statistical significance test. Bulk approvals do not demonstrate individual review. Check fluent pronunciation independently. A ten-second clip alone does not demonstrate emotion fading. A separate matched, end-of-clip study is required.

## Reading a comparison

- **Text W11** is the eleventh distinct language and text pair in the sorted, filtered snapshot. Changing filters can renumber it. Search by W code in **Voices & Takes**, then expand the take to check the sentence, voice, generation request ID and Library link.
- **Take 3** is the third rendition of that emotion in its experiment. A matched set holds relevant conditions fixed. **Blind compare** shuffles the recordings and hides their identities until you reveal them. Use the labeled rows for counts.
- **5 votes from 4 sessions** means five judgments across four distinct study sessions. A session can include multiple recordings. The study does not verify unique humans.
- **Quality** uses the selected requested emotion. The bar gives the share of votes that recognized it. A robotic flag, for example, groups votes by whether listeners flagged the sound. A full bar on five flagged votes means five matches among those five votes. A missing group means no corresponding votes in that selection. Owner annotations and generation failures are separate.
- **Preliminary** shows the shortfall in votes and sessions for that row. The same new vote can help meet both minimums. A single recording can have too few votes even when the pooled emotion has enough. In a drill-down, the headline counts only the selected group, while each take displays its full counts under the page filters.

**Research Agent** checks eligibility before using Sarvam 105B. Most questions need one study language. A group comparison needs at least two comparable groups, with every group meeting both minimums. The model can receive at most 12 comparison groups. The full matrix requires all five targets to qualify. For a narrower question choose **Trace a mistaken emotion** with a single language and an observed target and response. This investigates the emotion alone. It does not answer a blocked voice comparison. Previewing is free. Confirm the displayed budget separately.

## Provider and privacy controls

Set credentials in a private local `.env` and restart Studio. Keep `MOCK_SARVAM=false` and your own `SARVAM_API_KEY` for paid work. No key is needed to inspect existing results. Each new paid feature has a separate switch.

| Mode | Setup | Limit |
| --- | --- | --- |
| Offline | Default | Local calculations only |
| Quick · Sarvam 105B | `STUDIO_LIVE_CHAT=true` and `STUDIO_LIVE_RESEARCH=true` | One model request |
| Deep · Sarvam 105B | Same switches | Up to four requests and eight model-selected tool calls, with a 90-second run deadline |
| Dictate | `STUDIO_LIVE_DICTATE=true` | One confirmed upload of a recording, up to 30 seconds |

The 17 read-only analyses are defined in [evidence.py](../app/evidence.py). Python calculates measurements from one transaction. Previews expire after five minutes. Studio rechecks the scope and snapshot at launch. It permits one concurrent investigation per process. Each model request has a 1,200-output-token limit and retries disabled. Stop prevents further requests after any in-flight call. A failed call may incur provider charges. The model chooses from bounded hypotheses and designs. Studio rejects unissued evidence codes, invalid tools, malformed decisions and extra fields. Studio displays the counts itself.

Only allowlisted aggregates, group codes, methodological caveats and selected study filters are eligible for research prompts. Small cells and complements are suppressed. Never pass raw owner exports to a model. The private mapping includes wording, voice, request IDs and per-take counts. The model has no voting, generation, moderation, storage or publication tool.

Open **Research Agent → Private review notes** before previewing or running an investigation. Notes work even when the review queue is empty or the evidence check blocks a finding. **Download private note** saves a text file locally. Approval attaches the note to an eligible private finding. Download any unsaved draft before changing tabs, filters or reloading.

For study wording, see [Dictate a sentence](studio.md#dictate-a-sentence). Review notes use their own mixed-language transcription workflow.

For voice notes, choose **Dictate a note** here or in Review, allow microphone access, speak, choose **Stop**, play the local recording and explicitly confirm **Transcribe note → Send note**. Only the new note goes to Dictate. Compare the raw transcript to the edited text, correct it, append and save manually. A degraded response can be edited. Discarding locally cannot recall audio already sent to the provider. Listening-check recordings stay on their original workflow.

## Three exports from one approved finding

Open **Results → Findings**, expand an approved finding and choose **Use this finding**.

| Download | Workflow |
| --- | --- |
| Redacted JSON | Inspect the summary, then share it with an authorized reviewer. In another Studio choose **Findings → Explore redacted JSON** to open a read-only report. Hidden cells are unknown. |
| Private reproduction file | Open locally in a JSON viewer. Use the scope, snapshot, recorded evidence, citations, notes and request IDs to trace the corresponding takes in Library. It contains private data and no embedded audio. This is an audit file, not a restorable database backup. |
| Cowork package | Extract the ZIP and read `START-HERE.md`. After review, attach the approved evidence and instructions to a private Cowork workspace that supports file uploads. Follow `cowork/SKILL.md` and check the output against the template and validation checklist. No automatic uploads or skill installation occur. |

Suggested Cowork prompt

> Read the methodology and supplied skill. Draft one product issue, a controlled follow-up and a prioritized testing backlog. Cite each snapshot, language, vote total and session count. Separate observations from hypotheses. Leave suppressed counts unknown, list missing controls and return drafts for human review only.

## Independent Studio

Use a fresh checkout and a dedicated operating-system account. Run the [launcher](../scripts/start_studio.py) with `--check` to install and verify without opening a server. Omit that flag to start on loopback, or specify `--port`. A new install creates a private sign-in and empty local storage. Existing `.env` files are preserved. Use your own approved voice catalogue, model access and credentials for creation. [Configure a separate Supabase project](studio.md#use-supabase-storage) only when you need shared storage or voting. Keep its database and storage credentials separate from any invited dashboard.

Owner-approved files live under `~/.local/share/bhaavcheck/research` by default. Set `BHAAVCHECK_RESEARCH_HOME` to a private directory outside the checkout for each independent installation. Back up the directory with access controls. Never copy another operator’s environment or data into a handoff.

- **Private reproduction file** includes notes, source settings, exact aggregate evidence, recording references and tool history. It contains no audio. Keep it in the owner environment.
- **Redacted JSON** carries a versioned aggregate summary. Inspect it before transfer. Import does not merge it into the active study, create votes or authorize generation. Validate provenance with the sender separately.
- **Cowork package** contains ten files including the approved snapshot, evidence and coverage CSVs, proposed tests, product feedback, methodology and a reusable skill. Unpack in an authorized private workspace. Follow START-HERE.md and cowork/SKILL.md. Ask for an issue backlog with snapshot citations and a next sprint. Check every claim against the CSV and retain human approval. Downloading the package never submits it to Cowork.

## Reproduce checks

Run from the repository root with dependencies installed. The PostgreSQL option requires the optional `pgserver` package. Browser checks require Playwright and Chromium. Set `CHROME_PATH` if the browser is installed separately.

```sh
python -m pytest -q
TEST_TEMP_PG=1 python -m pytest -q
python tests/run_workbench.py
node tests/dashboard.cjs
```

The browser runner uses temporary SQLite, an isolated loopback server and a test microphone. Provider responses in automated tests are isolated from the working application. Run [all browser checks](development.md#run-the-checks) with `python tests/run_browser.py`. The runner starts the workbench server automatically.
