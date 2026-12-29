# Developer guide

Start with [local setup](../README.md#local-setup). The Python services serve plain HTML, CSS and JavaScript. Node.js is only needed for browser tests and formatting.

## Choose the right entry point

| Surface | Start reading here | Responsibility |
| --- | --- | --- |
| Local Studio | [app/main.py](../app/main.py) and [app/admin.py](../app/admin.py) | Owner sessions, the Library and the local blind player. Keep the local server on loopback. |
| Hosted Studio | [app/hosted.py](../app/hosted.py) and [hosted/package.py](../hosted/package.py) | Hosts the owner routes without the local lab. The configured guest host also mounts [Explore](../app/explore.py) and [guest research](../app/guest_research.py). |
| Public listening | [voter/main.py](../voter/main.py) and [voter/ballot.py](../voter/ballot.py) | Round discovery, admission, assignment, playback and answer submission. [Follow one vote](voting.md). |
| Private review | [review/main.py](../review/main.py) | Invitation-based review of wording, recordings and listening checks. |
| Dashboards | [dashboard/app.py](../dashboard/app.py) and [reporting.sql](../dashboard/reporting.sql) | Separate progress and results views with their own access rules. [Reporting guide](reporting.md). |

## Follow a recording

1. [Preparation](../app/preparation.py) tracks the original wording, English reference and revisions. The creation queue uses the approved revision. Editing a draft can invalidate an earlier plan.
2. [Studio](../app/studio.py) validates the plan and queues takes. [Scenes](../app/scenes.py) passes one transaction through every line, so an invalid line rolls back the entire script. Generation and transcription happen separately after confirmation. Check the saved take status before retrying a failed request.
3. [Storage](../app/store.py) handles local SQLite and private PostgreSQL connections. The local schema uses the portable part of each [migration](../migrations/). A new migration needs a matching entry in `LOCAL_MIGRATIONS` if it applies locally.
4. The owner reviews takes and prepares a round. Saving a private selection and publishing a public round are separate actions. [Listening checks](../app/listening.py) read invitations and their answers in one database snapshot.
5. [Reporting](../app/research.py) selects eligible responses. [Evidence](../app/evidence.py) calculates the counts used in the workbench. Explore receives a separate aggregate projection. Keep private recording details out of that projection.

## Find a Studio control

[studio.html](../app/static/studio.html) loads deferred scripts in document order. [studio.js](../app/static/studio.js) provides session, navigation and Library state, then opens Studio on `DOMContentLoaded`. Keep new scripts in the appropriate entry page. [Explore](../app/static/explore.html) loads its own smaller set.

| To change | Files under [app/static](../app/static/) |
| --- | --- |
| Voice choices, previews and generation | `create.js`, `creation-queue.js`, `scenes.js` |
| Audio playback, recording and dictation | `playback.js`, `check-recorder.js`, `check-capture.js`, `dictate.js` |
| Translation, invitations and language checks | `desk.js`, `listening-desk.js`, `check-editor.js` |
| Private pilots and public round status | `rounds.js` |
| Owner results and investigations | `results.js`, `report-tables.js`, `agent.js` |
| Guest controls and shared charts | `explore.js`, `explore-tools.js`, `emotion-charts.js` |

## Run the checks

Run commands from the Git checkout with the Python environment activated. The default tests use temporary storage and simulated provider responses. Two PostgreSQL-specific tests skip by default.

```sh
python -m pytest -q
```

For the PostgreSQL checks, install the optional local server package on a supported platform. This command also runs voter tests against disposable PostgreSQL databases.

```sh
python -m pip install pgserver
TEST_TEMP_PG=1 python -m pytest -q
```

To run all browser suites, install Playwright locally. If Chromium is already installed, set `CHROME_PATH` to the executable and skip the browser download.

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
python tests/run_browser.py
```

For a focused run, use `python tests/run_workbench.py` for the seeded Studio, `node tests/explore.cjs` for guest reports or `node tests/thanks.cjs` for the voter completion screen. The listener suites render the real HTML templates with [offline fixtures](../tests/fixtures/listener.py). Studio tests use a temporary Library and simulated microphone. No running deployment is required.

## Check a change

Ruff settings live in [ruff.toml](../ruff.toml). Prettier settings live in [.prettierrc.json](../.prettierrc.json). The following commands check formatting without rewriting files.

```sh
python -m pip install ruff
ruff check .
ruff format --check .
npx prettier@3 --check 'app/static/*.{html,css,js}' 'voter/listener/*.{html,css,js}' 'dashboard/static/*.{html,css,js}' 'tests/**/*.cjs'
git diff --check
```

For UI changes, check a narrow phone, tablet and desktop. Try the empty, loading, failed and populated states. Check keyboard focus after switching tabs, resizing a chart and closing a dialog. Confirm that an interrupted request preserves unsaved input and that a download reflects the selected filters.
