<p align="center">
  <a href="https://bhaavcheck-voting.vercel.app/"><img src="voter/listener/listener.svg" width="190" alt="Open the BhaavCheck listening game"></a>
</p>

<h1 align="center">BhaavCheck</h1>
<p align="center"><strong>Can you hear the feeling in an AI voice?</strong><br>
Listen to a voice without seeing the intended emotion. What do you hear?</p>

<p align="center">
  <a href="https://bhaavcheck-voting.vercel.app/languages"><strong>🎧 Start listening</strong></a> &nbsp; · &nbsp;
  <a href="#local-setup">Local setup</a> &nbsp; · &nbsp;
  <a href="docs/studio.md">Studio guide</a> &nbsp; · &nbsp;
  <a href="docs/voting.md">How voting works</a>
</p>

---

BhaavCheck tests how well Sarvam’s latest TTS model conveys emotion. Listeners hear a recording without seeing the requested emotion. Their votes show which feelings come through consistently and which ones get mistaken for each other.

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

## What the votes tell us

| Mode | What listeners hear | How votes are used |
| --- | --- | --- |
| **Study** | Lines with open or emotionally suggestive wording performed with different emotions | Measure recognition and compare repeated takes |
| **Scene** | Dialogue from a short script | Support a separate scene workflow when configured |

If 7 of 10 eligible votes match the requested emotion, recognition is **70%**, even if the other three listeners chose **Can’t tell**. Only completed, cleared public study rounds count. [See how to interpret the results](docs/studio.md#read-the-results).

[Follow one vote through the code](docs/voting.md) to see how the player avoids repeated takes, delivers private audio and recovers from a dropped connection.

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
| Change the owner tools | [Studio API](app/admin.py) · [Interface](app/static/) · [Database migrations](migrations/) |
| Understand the original design and roadmap | [Build specification](BhaavCheck_BUILD_SPEC.md) |

Run `python -m pytest -q` from the activated environment. The [tests](tests/) use temporary data and simulated provider responses. [See additional checks and troubleshooting](docs/studio.md#troubleshooting).
