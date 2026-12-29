# Hosted Studio and public exploration

Reserve owner sign-in for trusted operators. Anyone with the password can hear private recordings, read notes, spend enabled provider credits, review sessions and change study settings. Use a separate installation for another organization. Give general audiences the public guest link or [aggregate dashboards](reporting.md).

## Judge walkthrough

Open [Explore Studio](https://bhaavcheck-studio.vercel.app/explore) directly or choose **Explore Studio** above the admin password. Exploring the public reports requires no password.

1. Start with Tamil and select Sad. Open **Published evidence** to verify the numerator, denominator, contributing sessions and snapshot time. Switch languages using the selector or participation cards. Guest Studio includes all completed, cleared public sessions on published study languages. The [separate reporting site](reporting.md) still uses complete batches and stricter disclosure rules. Totals can differ. Different study languages are never pooled for emotion recognition.
2. Choose **Explore this result →**. For a public report, select **Counts only → Get counts and exports**. The server checks the snapshot and prepares the evidence without invoking a model. If you select Quick or Deep, choose **Use Counts only instead** in the sign-in dialog to stay in Explore.
3. Open the evidence references in a finding. Download the JSON or Markdown brief before refreshing. **Open draft in Create** starts a local plan. It does not run synthesis. All guest findings, review notes and scene drafts live only in the browser tab.
4. Visit **Library** after voting. The public audio selection reveals requested emotions. Compare the Tamil or Malayalam pairs with the same script and voice. The library illustrates delivery and cannot identify which individual clips contributed to a published rate. Type a review note and download it, or try the script in **Create** or **Scenes**. Guest notes never reach the real review queue.

### Compare, review and export as a judge

- Open **Emotions** to compare two published rates in one language. Select a ribbon or matrix cell to check its counts. The matrix shows the exact six response counts per requested emotion, including zeros. The flow shows the same six destinations, including “Can’t tell”. A language with no eligible votes stays empty. PNG and SVG include the snapshot. CSV contains counts.
- Choose **Investigate comparison**. **Counts only** prepares a descriptive report without a provider call. Quick and Deep require owner access. In Research or Findings, use **Verify counts** and **Cowork package**. Unzip the ten files and open START-HERE.md. Guest work is labeled separately from owner approvals.
- **Redacted JSON** supports read-only import into owner Findings. **Public reproduction file** includes the question settings, released counts and evidence. The private reproduction file stays restricted. Evidence JSON and the Markdown research brief remain available.
- In **Review**, listen to the curated samples, flag issues, type a note, and save or skip. Download completed reviews before reloading. Judges cannot modify owner reviews, voting eligibility or study data. These notes are excluded from research and Cowork exports.

### Continue as an owner

1. Save any guest findings, reviews or drafts that you need. These stay in the current page until navigation or reload.
2. In **Research**, choose a supported language and emotion, then **Quick** or **Deep → Continue as owner**. The dialog shows your selection. Sign in with the Studio owner password. An existing owner session goes straight to the Research Agent. Only share this password with people authorized to operate the full study.
3. Studio opens **Results → Research Agent** with the language, target and depth selected. A single target opens **Trace a mistaken emotion**. A pair opens **Compare requested emotions** with both rates shown for context. The owner analysis covers all five requested emotions. Studio fetches a current snapshot and applies the owner’s evidence settings. New votes can change the rates.
4. Choose **Preview investigation** to check support and the evidence allowed to leave Studio. Only separate confirmation starts a paid run. Quick uses one model request and Deep allows up to four. If the live switches are off, Studio opens in Offline mode. Sign out when finished.

## Guest operations

The guest routes are enabled on the canonical hackathon Studio host only. Studio calculates the matrix from the owner eligibility query with a fixed aggregate projection. The server returns no identifiers, profiles, request IDs or per-vote records. Counts include single-session groups. In very small groups, a reader may infer an individual’s answer. Public display and research eligibility are separate. Research still requires at least ten votes, five sessions with matches and five with other responses. Detailed cell splits stay outside redacted guest research exports. The sample library is an explicitly approved deployment asset outside the checkout. After staging the source, attach only the reviewed public manifest and stripped, sequentially named WAV copies under `app/static/samples/`. Removing a sample from voting does not retract a published copy. Replace the deployed assets separately.

The guest research endpoint accepts counts-only requests with a language, target, optional comparison emotion and snapshot. It rejects Quick and Deep before reading the study, including requests from older clients. The sign-in dialog uses the existing owner session, password checks and login limits. Only public selections pass to the fixed Results destination. The owner agent checks its own session, CSRF token, snapshot and call budget. The historical guest call count is available only to signed-in owners.

## Deployment boundaries

- The default checkout runs the local Studio. Keep `app.main` on loopback. The separate entry point [app.hosted](../app/hosted.py) omits the local CLI lab, anonymous experiment and reveal APIs, and the voter.
- Run `python3 hosted/package.py /path/to/empty-stage` with a new directory outside the repository. Inspect the staged files. The package includes Studio source, static UI, schema definitions and the voter modules imported for shared study rules. It excludes local data, environment files and the local server. Use a dedicated FastAPI project and HTTPS hostname. Never change the voting project's root, secrets or aliases to deploy Studio.
- Only the owner service gets the database login, storage credentials, provider configuration and voice catalogue. Use production-only protected environment variables. Keep credentials, access links, local archives and findings out of Git. Never point an untrusted preview or a fork at production.

## Database

After applying study migrations on a separate test database, review [hosted/studio.sql](../hosted/studio.sql) and run it once as the study owner in a transaction. It creates a private schema, restricted views and a non-login role. Provision the role with a unique password and login permission separately. Use the project's TLS PostgreSQL pooler and the dedicated login for `DATABASE_URL`. Keep the schema outside any public REST exposure. Verify denied direct table reads, vote writes, listener step updates and clip deletion. The script is separate from normal migrations.

The live study tables, audio bucket and review decisions are shared with Studio. Archive membership uses fingerprints in the hosted archive table. Saved findings use a separate private table. Both are independent of the local files after a reviewed copy. CLI-only batches stay local. Avoid confusing two browsers' cached views with different studies. Use Refresh to read the latest eligible data.

## Configuration and operations

1. Set `STUDIO_HOSTED=true`, `STUDIO_HOST` to the canonical hostname without scheme, `COOKIE_SECURE=true` and `STUDIO_BACKEND=supabase`. Set the dedicated database URL and private storage variables.
2. Use a unique high-entropy `STUDIO_SESSION_SIGNING_KEY` of at least 40 characters for hosted sessions. `SESSION_SECRET` is used to derive listening invitation links. Preserve the original for an existing study. Configure `HOSTED_PASSWORD_HASH` as a random 16-byte salt in hex, a dot, then a PBKDF2-HMAC-SHA256 digest in hex using the UTF-8 password, 600000 iterations and 32 output bytes. Never put the cleartext password on the server. When rotating access, replace the hash and hosted signing key, redeploy and invalidate prior sessions.
3. Set the authorized voice catalogue as `STUDIO_VOICE_JSON` using the private catalogue format. Configure provider settings, pilot keys, approved round digests and `VOTER_HOST` for this study. Follow the [Workbench guide](workbench.md) for paid feature controls.
4. After deployment, verify the canonical host, anonymous denial, wrong password, session revocation, cross-origin rejection, Library, audio, Languages, Scenes, Results and an offline investigation. Previewing Quick or Deep uses no model credits. Check the public voter and reporting projects independently.

Admin sign-in is rate limited. A hosted session lasts up to four hours. Sign out to revoke it. The server keeps a preview for five minutes and a completed run for one hour. Expired runs are removed during subsequent research activity. Only one investigation can run at once. A run stays in the executing request while the browser polls its status on a separate connection. Duplicate submissions cannot claim the same preview twice. Approved findings persist separately. If an operation is interrupted, check provider usage before retrying.

To withdraw access, disable the hosted project and revoke its dedicated database login. Keep voter, reporting and storage settings intact. Preserve the hosted archive and findings for owner recovery.
