# Password-protected Studio

Use this service only for trusted operators. Anyone with the password can hear private recordings, read notes, spend enabled provider credits, review sessions and change study settings. Use a separate installation for another organization. Give general audiences the [aggregate dashboards](reporting.md).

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
