<p align="center">
  <a href="https://bhaavcheck-voting.vercel.app/"><img src="voter/listener/listener.svg" width="190" alt="Open the BhaavCheck listening game"></a>
</p>

<h1 align="center">BhaavCheck</h1>
<p align="center"><strong>Can you hear the feeling in an AI voice?</strong><br>
Listen to a voice without seeing the intended emotion. What do you hear?</p>

<p align="center">
  <a href="https://bhaavcheck-voting.vercel.app/languages"><strong>🎧 Start listening</strong></a> &nbsp; · &nbsp;
  <a href="https://bhaavcheck-studio.vercel.app/explore"><strong>Explore Studio</strong></a> &nbsp; · &nbsp;
  <a href="#how-bhaavcheck-uses-sarvam">Sarvam tools</a> &nbsp; · &nbsp;
  <a href="#local-setup">Local setup</a> &nbsp; · &nbsp;
  <a href="docs/studio.md">Studio guide</a> &nbsp; · &nbsp;
  <a href="docs/voting.md">How voting works</a>
</p>

---

BhaavCheck tests how well Sarvam’s latest TTS model conveys emotion. Listeners hear a recording without seeing the requested emotion. Their votes show which feelings come through consistently and which ones get mistaken for each other.

**[Explore the live study](https://bhaavcheck-studio.vercel.app/explore#emotions)** without signing in. Select Hindi, open the emotion matrix and follow the Sad row to the Fear column. Compare recognition rates, try a review and export a research package. To contribute a blind vote, do that before seeing the labeled examples. [Judge walkthrough](docs/hosted-studio.md#judge-walkthrough)

## Try a round

[English](https://bhaavcheck-voting.vercel.app/vote?lang=v7cs4r) · [Hindi](https://bhaavcheck-voting.vercel.app/vote?lang=h8q5wn) · [Tamil](https://bhaavcheck-voting.vercel.app/vote?lang=m7k4px) · [Telugu](https://bhaavcheck-voting.vercel.app/vote?lang=b3z6vt) · [Malayalam](https://bhaavcheck-voting.vercel.app/vote?lang=p4r9gy) · [Kannada](https://bhaavcheck-voting.vercel.app/vote?lang=j6xs3f)

These six rounds start with two listening questions.

[Bengali](https://bhaavcheck-voting.vercel.app/vote?lang=z2q7md) · [Marathi](https://bhaavcheck-voting.vercel.app/vote?lang=n8vw2y) · [Gujarati](https://bhaavcheck-voting.vercel.app/vote?lang=k9fg4t) · [Punjabi](https://bhaavcheck-voting.vercel.app/vote?lang=w3yx8c) · [Odia](https://bhaavcheck-voting.vercel.app/vote?lang=d5sn6j)

In these five exploratory rounds, listeners confirm they understand the spoken language. We report their results separately. The recordings were selected using automated audio checks and balanced sampling. Fluent speakers have yet to verify pronunciation.

Each round has **15 different recordings**. You may hear the same words more than once, spoken in different ways.

1. **[Choose a language](https://bhaavcheck-voting.vercel.app/languages)** you understand well. Headphones help. You won’t need an account or a microphone.
2. **Confirm your language.** In a checked round, enter the number or time you hear in each of two human recordings. In a self-report round, confirm your understanding before starting.
3. **Vote by ear.** Audio starts automatically when your browser allows it. Tap **Play** if needed. Choose an emotion or **Can’t tell** once you hear enough. You can replay a clip or turn off autoplay. You can also flag a robotic sound or a wrong word.

Know another language? Select **Try another language** after your last vote. If you helped prepare or review a language, please skip its public round.

## How BhaavCheck uses Sarvam

Imagine asking a voice to say “I’m really happy today” with sadness. **Prism** checks what the words suggest. **Saaras** helps check whether the voice said those words. **Listeners** tell us which emotion they heard. These are three different measurements.

The table follows the owner Studio workflow. Each tool name links to its implementation.

**Token Factory** hosts Sarvam 105B and other models on Sarvam’s infrastructure. BhaavCheck calls 105B directly through the Sarvam SDK’s Chat Completions API for Scenes and Research. Token Factory also offers OpenAI-compatible endpoints so teams can use existing clients and switch between supported models through the same API. [Sarvam Token Factory documentation](https://docs.sarvam.ai/api/token-factory)

| Sarvam tool | Where to find it | What it does |
| --- | --- | --- |
| [Dictate](app/dictate.py) | **Create** or **Languages → Translate → Dictate** | Detects the spoken language and returns editable text. Studio checks the script before insertion. In **Review** and **Results → Research Agent**, Dictate also captures private reviewer notes. |
| [Mayura / Sarvam Translate](app/preparation.py#L88) | **Languages → Translate** | Creates an English reference for a non-English source. After approval, translates the reference into selected languages and back into English so reviewers can spot changes in meaning. |
| [Sarvam Prism](app/preparation.py#L335) | **Create → Study controls → Check wording with Prism** | Estimates which emotion the sentence alone suggests. The check uses the words without the audio or requested emotion, so a tester can spot wording that may influence listeners. |
| [Sarvam’s latest TTS model](app/studio.py#L434) | **Create → Preview speech requests → Review &amp; generate** | Generates repeated takes with the chosen voices, emotions and cue placement. Each take keeps its request trace in the private Library. [Scenes](app/scenes.py) also uses speech generation for dialogue. |
| [Saaras v4](app/studio.py#L538) | **Create → Transcribe each take** or **Review → Transcript &amp; recording details → Transcribe** | Transcribes a generated clip verbatim. Studio compares the transcript with the script and flags possible missing or extra words for a reviewer to check by ear. |
| [Sarvam 105B for scenes](app/scenes.py#L41) | **Scenes → Suggest speakers &amp; emotions** | Proposes speakers and emotions for each line. The owner can edit the plan, choose voices and stitch selected takes. Scene responses stay outside the listening study. |
| [Sarvam 105B for research](app/research_agent/harness.py) | **Results → Emotions → Investigate this pattern** | Uses [evidence calculated by Studio](app/evidence.py) to propose explanations and a controlled follow-up. Quick allows one model call and Deep up to four. **Verify counts** opens the evidence behind a finding. |
| [Cowork handoff](app/research_agent/routes.py#L373) | **Results → Findings → Use this finding → Cowork package** | Exports a ZIP with evidence tables, methodology, a proposed experiment and review instructions. Extract it and open `START-HERE.md`. You decide which reviewed files to share with Cowork. Downloading the ZIP sends nothing. |

**Try it without signing in.** In [Explore Studio](https://bhaavcheck-studio.vercel.app/explore#emotions), compare two emotions in one language, choose **Investigate comparison** and use **Counts only** for a report and Cowork export without an AI call. The [public research endpoint](app/guest_research.py) only prepares counts and exports. **Quick** and **Deep** prompt for owner sign-in and open **Results → Research Agent**. The owner reviews the evidence and confirms the cost before a live call. Save guest drafts and reviews before leaving Explore.

For your own installation, see [voice input](docs/studio.md#dictate-a-sentence), [live generation](docs/studio.md#generate-real-speech) and [research controls](docs/workbench.md#provider-and-privacy-controls).

## What the votes tell us

| Mode | What listeners hear | How votes are used |
| --- | --- | --- |
| **Study** | Lines with open or emotionally suggestive wording performed with different emotions | Measure recognition and compare repeated takes |
| **Scene** | Dialogue from a short script | Support a separate scene workflow when configured |

If 7 of 10 eligible votes match the requested emotion, recognition is **70%**, even if the other three listeners chose **Can’t tell**. Only completed, cleared public study rounds count. [See how to interpret the results](docs/studio.md#read-the-results).

[Follow one vote through the code](docs/voting.md) to see how the player avoids repeated takes, delivers private audio and recovers from a dropped connection.

## Speak a study sentence

In the owner Studio, open **Create** or **Languages → Translate** and choose **Dictate**. Speak for up to 30 seconds, stop and listen back. Choose **Transcribe** and confirm one paid [Sarvam Dictate](https://docs.sarvam.ai/api-reference/dictate/clip) request. Automatic detection covers the 11 study languages.

For example, speak Malayalam even if the form currently shows Tamil. Check for **Detected Malayalam · മലയാളം** and review the words, such as **ഇന്ന് എനിക്ക് ഒരുപാട് സന്തോഷമുണ്ട്.** Choose **Insert Malayalam text** to update the language and wording together. You can edit the transcript first. If the language is wrong, choose the spoken language and confirm a retry on the same audio. Each retry costs one call.

The microphone only captures wording. Translation, speech generation and publication are separate actions. A fresh owner installation needs a private Sarvam API key, live Dictate enabled and browser microphone access. [Setup and privacy](docs/studio.md#dictate-a-sentence)

## V4 research workbench

Open [Results](http://127.0.0.1:8765/results) in a running owner Studio. Start with a language, follow a response from a chart to its contributing recordings, then test a possible explanation. [Workbench walkthrough](docs/workbench.md) · [Independent dashboards](docs/reporting.md)

## Local setup

For a fresh checkout with Python 3.11+, run **`python3 scripts/start_studio.py`** on Linux or macOS, or **`py -3 scripts/start_studio.py`** on Windows. Find the new sign-in password in the local `.env`. Keep it private. The launcher preserves existing settings. See [handoff and privacy](docs/workbench.md#independent-studio) before using real data.

### Manual setup

Run the private owner Studio with **Python 3.11+**. The default local setup needs no API key, database, or frontend build.

### 1. Get the project

```sh
git clone https://github.com/Pragadhishnitt/BhaavCheck-SarvamAI.git
cd BhaavCheck-SarvamAI
```

### 2. Install dependencies

On macOS or Linux, run these commands from the repository root.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
test -f .env || cp .env.example .env
```

<details>
<summary>Windows PowerShell commands</summary>

```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

</details>

### 3. Configure sign-in

Open `.env` and set **`ADMIN_PASSWORD`** to a private password. Generate a separate random value for **`SESSION_SECRET`** and paste the output after the equals sign.

```sh
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

Keep `STUDIO_BACKEND=local`, `MOCK_SARVAM=true` and the live switches off. Restart the server after editing `.env`.

### 4. Start the Studio

```sh
python -m uvicorn app.main:app --host 127.0.0.1 --port 8765
```

Open **[Studio → Sign in](http://127.0.0.1:8765/admin)** with your admin password. An empty Library is expected on a fresh install. The [health check](http://127.0.0.1:8765/health) should return `{"ready":true}`.

> [!WARNING]
> Keep the Studio on `127.0.0.1`. The local lab can reveal experiment details without signing in. The [voter and review project](vercel.json) remains separate. For a trusted operator deployment use the [dedicated hosted Studio](docs/hosted-studio.md).

### 5. Try the player without spending credits

In a second terminal, activate the same virtual environment from the project root and run the mock generator.

```sh
python scripts/generate_takes.py --mock
```

Open the **[blind player](http://127.0.0.1:8765/lab)**. You should see **Mock audio** and three placeholder clips. The player follows the latest CLI batch. Mock clips stay out of the Studio Library.

## Explore the project

| If you want to… | Start here |
| --- | --- |
| Review takes, prepare a language or build a scene | [Studio guide](docs/studio.md) |
| Generate real speech or configure private storage | [Live generation](docs/studio.md#generate-real-speech) · [Supabase setup](docs/studio.md#use-supabase-storage) |
| Work on the listening experience | [Public voter](voter/) · [Private review service](review/) |
| Trace the data flow or run the full test suite | [Developer guide](docs/development.md) |
| Change the owner tools | [Studio API](app/admin.py) · [Interface](app/static/) · [Database migrations](migrations/) |
| Understand the original design and roadmap | [Build specification](BhaavCheck_BUILD_SPEC.md) |

Run `python -m pytest -q` in the activated environment. The [tests](tests/) use temporary data and simulated providers. See [PostgreSQL and browser checks](docs/development.md#run-the-checks) and [troubleshooting](docs/studio.md#troubleshooting).
