# Separate reporting deployments

[Workbench](workbench.md) · [SQL installer](../dashboard/reporting.sql) · [Reporting application](../dashboard/app.py)

The owner Studio runs on loopback. Use two independent projects with **dashboard/** as their only application root if you want hosted reporting. The public listener uses its existing deployment. The reporting application has no admin routes, storage credentials, audio endpoint or provider client. Neither deployment is required for local results or voting.

## Configure the database

1. Have the database owner inspect and test `dashboard/reporting.sql` on an isolated copy of the schema. Install it once using a trusted, non-web owner with the required read permissions. It creates a separate schema, one private view, two fixed, read-only aggregate functions and two NOLOGIN roles. It does not update listener, vote, clip or publication rows. It is deliberately outside the normal application migrations.
2. Create separate, low-privilege database logins using your secret manager. Grant only `bc_progress_read` to the participation login and only `bc_research_read` to the results login. Neither login should own objects, bypass row security, inherit a service role or have direct table grants. Check existing PUBLIC grants separately. Use a TLS connection URL for each login.
3. As each login, test the intended function, then verify access to the other function, `bc_reporting.eligible`, raw votes, listeners, experiments, reviews and clips is denied. The app also rejects credentials with SELECT on votes or listeners, or EXECUTE on both functions. Never give either host Studio, voter or Supabase service credentials.

| Project | Environment | Expected response |
| --- | --- | --- |
| Participation | `DASHBOARD_MODE=progress`, restricted `REPORTING_URL` | Overall sessions and votes per published language. No emotion or recording data. |
| Public results | `DASHBOARD_MODE=public_results`, restricted results `REPORTING_URL` | Anyone can read and export the suppressed language and target aggregates. No invitation or historical findings. |
| Invited judges | `DASHBOARD_MODE=judge`, different `REPORTING_URL`, `JUDGE_INVITE_HASHES` | Unauthenticated requests receive 401. Valid invitations return supported language and target aggregates. |

Choose one results mode per installation. Use `public_results` only when publication of the live aggregates has been authorized. It uses the same database function and release thresholds as `judge`. It ignores invitation hashes and private historical findings. Switching back to `judge` requires configured invitation hashes and a new deployment. Previously downloaded public results cannot be withdrawn.

## Invitations and historical findings for private mode

Generate an independent high-entropy code for each judge on a trusted computer. The first line below is the code to deliver privately. Store only the second line in the project's comma-separated hash list. Do not put either value in Git, screenshots or query strings.

```sh
python -c "import hashlib,secrets; k=secrets.token_urlsafe(32); print(k); print(hashlib.sha256(k.encode()).hexdigest())"
```

Require HTTPS and restrict the entire judge project, including previews, to invited identities using your hosting access controls. Use an ingress request limit and redact Authorization headers in logs. At **Judge access**, paste the complete code and select **Open results**. **Show** reveals the code on screen, so leave it hidden during screen sharing. A short code is rejected locally. The page clears the field after submission and keeps the invitation in memory while unlocked. Lock or reload to discard it. Revoke access by removing the corresponding hash and rolling out the configuration. Also revoke access at the host. No invitation can revoke copies already downloaded.

The optional judge-only `APPROVED_RESULTS` value is a JSON array of separately authorized **redacted** finding exports. Include only whole-audience, single-language findings with a releasable confusion count and no sensitive details. The application projects a fixed subset. These dated findings may have different denominators from live batches. They are never merged into live values. Leave the variable unset until individual disclosures have been approved.

## Validate before publishing

From `dashboard/`, install `requirements.txt` in its own environment and run `python -m uvicorn app:app --host 127.0.0.1 --port 8780` with the appropriate reporting configuration. Use a different port for the second project. The FastAPI entry point is `app.py`. The application serves its own static files. For Vercel, prepare independent projects using only the dashboard directory. Verify routing, access protection, TLS database connectivity and responses in an isolated preview before assigning any production domain. Keep the voter project configuration unchanged.

Check the participation JSON directly. Verify a signed-out browser can read public results without a Lock button, or verify an invalid invitation fails in private mode. Inspect a supported group, test an empty language and simulate loss of connectivity. Verify that responses are private and uncached by browsers. The server reuses safe aggregates for up to 25 seconds per process. Visible tabs poll every 30 seconds, preserve the language selection and identify stale results on failure. A judge's export contains only the selected language.

The judge calculation takes complete blocks of five eligible sessions per language ordered by completion. Session exclusions or changes to clip eligibility can revise previously shown batches. Each displayed group needs ten judgments and five sessions. Recognition requires five sessions on each side. Response counts appear only when each observed cell has five sessions. Suppression reduces disclosure risk and is not a guarantee against inference from repeated releases. If exposure is a concern, use approved static snapshots or pause reporting.

To withdraw access, take the reporting projects offline and revoke their dedicated logins. Voting and local Studio do not call these functions. No voting migration or rollback is required.
