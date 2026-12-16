# Changelog

## [0.6.7] - 2026-12-16

- **Fixed (hide usernames):** report files that cannot be coded by column are no longer passed through as they are. TSV files are coded by column, a list of names under a user key in JSON is coded, and `.txt`, `.log`, `.xml`, `.plist`, `.yaml`, `.mobileconfig` and JSON that does not parse have every learned name replaced by its code.
- **Fixed (hide usernames):** names are saved to the private names file before any report file is rewritten, so a failed save no longer loses the real names.
- **Fixed (hide usernames):** with hiding on and `MCP_HIDE_USERNAMES_FILES` off, no signed download links or archive are handed out, because they pointed at files with real names.
- **Fixed (hide usernames):** a write tool given a username code this server did not issue is refused instead of sending the code to ITAM/DEX.
- **Changed (hide usernames):** a learned name inside an error message, or in the `error`, `message`, `stderr` or `stdout` fields of a result, is replaced by its code. This changes the old rule that free text in an error was left alone.

## [0.6.6] - 2026-12-16

- **Fixed (hide usernames):** a CSV cell that spans several lines (a quoted cell with a line break) no longer shifts the coded column, so a username next to one is coded. CSV is now read record by record, and cells that are not coded are written back unchanged.

## [0.6.5] - 2026-12-16

- **Changed (hide usernames):** only user fields and user columns are coded now (username, login, email, full name, owner and so on; JSON keys and CSV, Markdown and HTML table columns). Device names, app and group names, log lines and other text are no longer swept for learned names. A username in free text or in an unusual column such as an SQL alias is not hidden.
- **Removed:** the startup load of device names (no longer needed).

## [0.6.4] - 2026-12-16

- **Changed (hide usernames):** device names are also left readable inside report text and other text, not only in device fields. A device named exactly like a known username is still coded.

## [0.6.3] - 2026-12-16

- **Changed (hide usernames):** a device's own name (`name` on a device record, `device_name`, `computer_name`, `hostname`) is no longer coded, even when it holds a person's name. Username and full-name fields on the device are still coded. Names in free text, logs and report text are still swept.

## [0.6.2] - 2026-12-16

- **Changed (coded report files):** only the username and full-name columns (and email, login and name-part columns) are coded, in CSV, Markdown and HTML tables and JSON keys. Device names, app names and other text stay as they are, so ordinary words that match an account name are no longer coded in the files.

## [0.6.1] - 2026-12-16

- **Fixed (coded report files):** `manifest.csv` no longer lists removed files, and its sizes and hashes now match the coded files. Only documents and bundles (PDF, Word, Excel, PowerPoint, zip, tar.gz, `manifest.sha256`) are removed; other files are left alone. A `config-backup-*` folder is restore data and is never rewritten or emptied.

## [0.6.0] - 2026-12-16

- **Coded report files (opt-in):** `MCP_HIDE_USERNAMES_FILES=1`, with hiding usernames on, writes codes instead of names into the text files of each new report. PDF and Word copies are removed. A private `hidden-names.txt` in the reports folder (never listed or downloaded) lets the reveal script restore names. The admin page's **Hide usernames from Claude** card has a **Report files** switch.
- **Fixed:** the hider no longer learns a code as if it were a name, so coding the same text twice changes nothing.

## [0.5.0] - 2026-12-15

- **Admin page:** the top bar shows the server's version (for example `v0.49.2`), read from the server with `MCP_ADMIN_TOKEN`. It is left out when the server does not report one, and only a value that looks like a version is shown.

## [0.4.1] - 2026-12-15

- Docs only: `docs/fly-deploy.md` now says to start the admin page with `FLY_APP` and `MCP_ADMIN_TOKEN` together on Fly, and why `MCP_SERVER_URL` leaves the key and login cards on "Unknown" there.

## [0.4.0] - 2026-12-15

- Hide usernames: ITAM/DEX logins no longer reach Claude through `itam_query`. `userID` (KSUsers) and other login labels (`sAMAccountName`, `userPrincipalName`, `loginName`, `lastLoggedOnUser` and more) are now user fields; first and last names become codes in place without sweeping ordinary words; a `DOMAIN\login` also hides the bare login. The server learns the whole ITAM/DEX user list at startup (and every six hours, the first call waits up to 15 seconds), so a login is hidden under any column or SQL alias. `reveal-usernames.mjs --itam` reads the same list to turn those codes back into names.
- Admin page: new **Idle timeout** card (`GET`/`PUT /api/idle`, whole minutes 1 to 240). The choice is saved in `reports/fly-admin-settings.json` and wins over `ADMIN_UI_IDLE_MINUTES` at the next launch. Settings writes now merge, so saving one choice no longer erases another, and the file is set owner-only.
- Fix: the admin page opens the browser on Windows with `rundll32` instead of `explorer`, which could flash a File Explorer window.
- Fix: `.gitattributes` keeps shell scripts and the Dockerfile on LF line endings in Windows checkouts, so the image no longer fails with "docker-entrypoint.sh: No such file or directory".
- Docs: new "Choosing which tools to expose" section in `docs/tools.md` for `ITAM_TOOL_ALLOWLIST` and `ITAM_TOOL_DENYLIST` (how matching works, that the deny list wins, how to check the result, examples and three read-only starter sets), and `docs/tool-names.md` listing all 186 tools. `test/toolNamesDoc.test.mjs` checks the list and every example against the real registry.
- Docs: the quick start has an optional step for hiding usernames from the AI (`MCP_HIDE_USERNAMES` and a generated key).

## [0.3.1] - 2026-12-14

- Rename: the project, package, image and server are now `itam-dex-mcp` (was `itam-mcp`). Re-add the MCP server if you registered it by that name.
- Docs: screenshots of the admin page (PIN, people and connect details, ITAM/DEX login, server settings) in `docs/images/`, made from a demo server with made-up people.
- Fix: `scripts/admin-ui/app.js` had a duplicated block (274 lines) and stray lines from a bad paste, so the script did not parse and the admin page stayed on "Connecting". Removed them and added `test/adminUiSyntax.test.mjs`, which fails if the page script does not parse.
- Docs: new "What ITAM/DEX is called" section in `docs/itamdex.md` (formerly Sassafras KeyServer, KeyAccess and K2; TeamDynamix acquired Sassafras on 23 April 2025), with matching package keywords and a README link.
- Docs: new "What you need from ITAM/DEX before setup" checklist in `docs/itamdex.md` (API address, a read-only login, network reach, optional token).
- Docs: `docs/fly-deploy.md` has a "Before you start" section, `ITAMDEX_BASE_URL` in the manual and one-command steps, and a Docker build step before the run command.
- Fix: `scripts/fly-setup.sh` and `scripts/fly-setup.ps1` now require `ITAMDEX_BASE_URL` (they prompt for it, or exit with a clear message) instead of silently using the placeholder address, and always store it as a Fly secret.
- Docs: the examples in `examples/` and `.env.example` now include `ITAMDEX_BASE_URL`.
- Docs: the quick start, client examples and prerequisites now say that `ITAMDEX_BASE_URL` must be set to your own instance, and organization-specific wording was removed.

## [0.3.0] - 2026-12-14

- **Hide usernames from the AI.** `MCP_HIDE_USERNAMES=1` filters every tool result before it leaves the server: user fields (`UserName`, `FullName`, `PrimaryEmail`, `user`, `owner` and similar) become stable codes such as `user-7f3a09bc` (a keyed hash; set `MCP_HIDE_USERNAMES_KEY` so codes survive restarts), and any name the server has seen is replaced everywhere else in the text. Codes in later arguments are turned back into the real name, so lookups and writes still work. Report files on disk keep the real names. See `docs/hide-usernames.md`.
- **Admin page:** a **Hide usernames from Claude** card turns it on or off and makes the key (a Fly secret, shown once, never readable again). It is hidden when the page is connected by server address.
- **Reveal script:** `scripts/reveal-usernames.mjs` turns codes back into names on the operator's computer. It prints only counts, takes names from `user-connections.csv` files under `reports/` plus an optional `--names` list, and writes an owner-only file that is never overwritten.
- **Docker:** the image now includes `scripts/reveal-usernames.mjs` (the `.dockerignore` lets that one script through), so `docker run --rm -e MCP_HIDE_USERNAMES_KEY -v "$PWD/reports:/app/reports" -v "$PWD:/work" itam-dex-mcp node scripts/reveal-usernames.mjs --in /work/notes.txt` works without a Node install. The setup and admin scripts stay out of the image. A new test pins that.

## [0.2.3] - 2026-12-13

- The report catalog is fetched with one request (that list takes no paging), and a list call whose answer is not a list is now an error instead of an empty, complete list.
- A `Retry-After` longer than 30 seconds is returned at once instead of being cut short and retried early.
- The ITAM/DEX login check retries a 419 (ITAM throttles under load, even for valid logins). If it persists, the message says the login was rejected or throttled. The check accepts only a report list.
- The Fly setup scripts check that the login check answered a complete list before creating anything, and tell a 419 apart from a 401.

## [0.2.2] - 2026-12-13

- The admin page no longer lists or deletes the write audit folder (`audit_log`, or the folder named by `MCP_WRITE_AUDIT_DIR` in `fly.toml`).
- A new ITAM/DEX login is checked at the address the deployed Fly app uses. If that address is a Fly secret, the page asks to be started with `ITAMDEX_BASE_URL` instead of sending the login elsewhere.
- The Fly login check accepts only a report list, so an unrelated JSON answer can no longer replace working secrets.
- A custom `MCP_ACCOUNTS_FILE` name is kept out of report listings, downloads and archives, like the default name.
- The storage listing no longer reports a machine with no report folders as unreachable.

## [0.2.1] - 2026-12-13

- Fly setup now passes a custom `ITAMDEX_BASE_URL` to the deployed server on Bash and PowerShell.
- Custom token registries must live outside reports. Report archives exclude private files and audit folders at every depth.

## [0.2.0] - 2026-12-13

Server-side accounts, the admin page, one-command Fly setup, saved credentials and signed download links.

### Added

- **Server-side accounts.** The server keeps its people list on the volume as token hashes (`reports/.accounts.json`), managed with `MCP_ADMIN_TOKEN` through `/admin/accounts` (list, add, reset, revoke, export and import with a signed file). `MCP_HTTP_TOKENS` is copied in once, only with `MCP_ADOPT_TOKENS=1`.
- **HTTP hardening.** 25 sessions in total and 8 per token, 30 idle minutes, a wrong-token throttle with a global budget, HSTS and `nosniff` headers, a 4 MiB body cap, hashed token comparison, and `/admin/settings` (a read-only view of the running settings).
- **Saved credentials (opt-in).** `MCP_CREDENTIAL_STORE=1` lets the admin page, started with `MCP_SERVER_URL`, save the ITAM/DEX login encrypted on the server's volume (`reports/.credentials.enc`, AES-256-GCM, scrypt key from `MCP_ADMIN_TOKEN`). The login is checked against ITAM first (`GET /report/items`, no redirects, https or localhost only), applied at the next restart, and the store fails closed when it cannot be read. A server with no ITAM login still starts when the store is opted in and the admin token is set.
- **Admin page.** `scripts/admin-ui.mjs` (local, `127.0.0.1` only, one-time link and PIN): people, tool allow and deny lists (`ITAM_TOOL_ALLOWLIST`, `ITAM_TOOL_DENYLIST`), request limits, report retention, storage and logs on Fly, a read-only server settings card, and the ITAM/DEX login card. It works against a Fly app (`FLY_APP`) or any server address (`MCP_SERVER_URL`).
- **Fly and Docker setup.** `scripts/fly-setup.sh` and `.ps1` (one command: checks the ITAM login, creates the app, generates the tokens, sets the secrets over stdin, deploys and verifies), `scripts/fly-users.sh` and `.ps1`, a Docker entrypoint that makes the Fly volume writable, a health check, per-machine concurrency limits, and the write audit log on the volume.
- **Signed download links** for `export_itam_report` and `generate_itam_audit_report` over HTTP (`/dl/`, 15 minutes by default), report retention (`MCP_REPORTS_MAX_AGE_DAYS`, `MCP_REPORTS_KEEP_LATEST`), an archive size cap (`MCP_REPORTS_MIN_FREE_MB` is reserved and not yet enforced by the report tools).
- **Documentation and project files.** `docs/` (tools, write safety, ITAM/DEX, Fly deployment, connecting, operations, architecture), `examples/`, `SECURITY.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `.env.example`, `.nvmrc`, CI on Node 22, 24 and 26, issue and pull request templates, and dependabot.
- **Tests** for the account store, credential store, HTTP transport, report files, admin page, Fly scripts and the documented tool counts.

### Changed

- Confirm tokens are bound to the person who asked for the plan, and the write audit log records the remote `caller`.
- `POST` and `PATCH` to ITAM are no longer retried after a timeout, a network error or a 5xx (a retry could apply a change twice); a `429` is still retried for every method, and `Retry-After` is capped at 30 seconds.
- List `size` is capped at 5000; the SQL read route is sent with its own content type; an empty body on a JSON `PUT` or `PATCH` answers `{"success":true}` instead of failing.
- Confirm token lifetime (`ITAM_CONFIRM_TTL_SECONDS`) is capped at 600 seconds.
- Markdown reports escape brackets so a name cannot become a live link; the drift date parser rejects a rolled-over date such as 31 February.
- The report archive excludes the people list and saved credentials by exact path in any letter case, and the audit folder is hidden from the report tools.
- `engines.node` is now `>=22` (it was `>=18`), matching CI and the Docker image.
- The Docker base image is pinned by digest.

### Fixed

- Two ITAM exports written in the same second no longer share one folder, so a download link can never serve another report's contents.
- A people file that cannot be read is no longer overwritten with the last good list: creating, resetting, revoking, adopting or importing people is refused until the file reads cleanly again.
- The admin page's Fly-mode login check now refuses a plain-http ITAM address (except this computer or a container host), treats a 403 as a rejection, and requires a JSON answer that looks like ITAM's before it replaces any Fly secret.
- Archives of a report folder now leave out a nested audit folder and private files at any depth.
- The admin page answers 502 when the server cannot list its people, instead of showing an empty list.
- `fly-users.sh remove` keeps the registry when rewriting it fails (only grep's "nothing left" counts as a valid empty result).

## [0.1.0] - 2026-12-11

First release. An MCP server for TeamDynamix ITAM/DEX only.

- 186 tools: every ITAM/DEX operation as an `itam_*` tool, plus `itam_query`, `itam_list_divisions`,
  `itam_check_permissions`, the saved-report tools, `itam_software_audit`, `itam_license_compliance`,
  `itam_assets_overview`, `itam_user_connections`, `export_itam_report` and `generate_itam_audit_report`.
- Left out because they compare ITAM with an MDM: `get_itam_mdm_drift`, `generate_itam_drift_report`,
  `itam_stale_cleanup_plan`. They are not included.
- Writes (97 tools) are off until `ITAM_ALLOW_WRITES=true`, then use dry run, confirm token and audit log.
  Remote callers stay read-only unless `MCP_HTTP_ALLOW_WRITES=true`.
- Stdio and HTTP transports, per-person bearer tokens, rate limit, Docker and Fly files.
