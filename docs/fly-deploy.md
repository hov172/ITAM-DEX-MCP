# Deploy itam-dex-mcp on Fly.io (or any host)

Run the MCP server as a remote HTTP service so MCP clients can connect over the internet with a bearer token. For the person
*connecting*, see [fly-connect.md](./fly-connect.md). For the day-to-day checklist, see [operations.md](./operations.md).

> **Security first.** The server holds an ITAM/DEX login and returns live ITAM data (computers, users, purchases, licenses).
> Anyone with a bearer token can read it. Keep the ITAM account read-only, use long random tokens, and share a token only with
> people who may see that data.

## Before you start

This guide is for deploying **your own copy**; nothing in it points at anyone else's server. You need:

- **A Fly.io account** (https://fly.io/app/sign-up, or `fly auth signup`) for the Fly paths. Fly may ask for a card before the
  first deploy. Not needed for Docker on your own host.
- **An ITAM/DEX login** for your own TeamDynamix instance: a read-only username and password, or an access token (see
  [The ITAM/DEX login](#the-itamdex-login)).
- **Your ITAM/DEX API address**, set as `ITAMDEX_BASE_URL` (for example `https://itam.example.edu/api/v2`). It is **required**: the
  server's built-in value is only a placeholder, so without your own address every ITAM request fails.
- **Tools:** `git`; `flyctl` (installed in [step 1](#1-install-flyctl); the setup script tells you how if it is missing);
  **Node.js 22 or newer** for the admin page (`node --version`) and for building from source; Docker for the Docker path;
  a GitHub account for path C. A bash or PowerShell terminal.

## Choose your setup path

| Path | Best for | You need |
|---|---|---|
| **A. One command** (recommended) | Anyone with a terminal | The items above: Fly account, ITAM/DEX login and address, bash or PowerShell |
| **B. Manual, step by step** | Learning each step, or custom setups | The same, plus the steps 1 to 8 below |
| **C. Online (browser + GitHub Actions)** | Repeat deploys from GitHub after the app exists | A GitHub fork, a Fly deploy token; first setup still needs A or B |
| **D. Docker on another machine** | A host you run yourself | Docker, a TLS proxy or an SSH tunnel; see [below](#docker-hosted-on-another-machine) |

### A. One command

macOS / Linux (bash):

```bash
git clone https://github.com/hov172/itam-dex-mcp.git && cd itam-dex-mcp
export ITAMDEX_BASE_URL=https://itam.example.edu/api/v2    # your own ITAM/DEX API address (it asks if you skip this)
scripts/fly-setup.sh --app <your-unique-app-name>
```

Windows (PowerShell; if scripts are blocked run `Set-ExecutionPolicy -Scope Process Bypass` first):

```powershell
git clone https://github.com/hov172/itam-dex-mcp.git; cd itam-dex-mcp
$env:ITAMDEX_BASE_URL = 'https://itam.example.edu/api/v2'   # your own ITAM/DEX API address (it asks if you skip this)
.\scripts\fly-setup.ps1 -App <your-unique-app-name>
```

It asks for your ITAM/DEX login with the input hidden: an access token, or a username and password. Passing them in the
environment (`ITAMDEX_TOKEN=... scripts/fly-setup.sh`) also works but leaves them in your shell history. Options:
`--org <slug>` (default `personal`; see `fly orgs list`), `--region <code>` (default `iad`; see `fly platform regions`),
`--yes` to skip the confirmation. `ITAMDEX_BASE_URL` (required; prompted for when unset in an interactive terminal) sets the ITAM address for both the setup check and the deployed server. The setup check must get a complete list of reports back before anything is created, and a 419 is reported as "rejected or throttled" (wait and run it again) rather than as a plain rejection.

What it does, in order: checks `flyctl` (tells you how to install it if missing) and your Fly login (opens the browser login if
needed), checks the ITAM/DEX login against the ITAM API, creates the app, generates a 64-character bearer token and a
64-character admin token, stores them and the login as Fly secrets through stdin (they never appear on a command line),
deploys, then checks `/healthz`, that `/mcp` refuses a request without a token, and that your token works. The tokens are saved to
`reports/fly-<app>-token.txt` and `reports/fly-<app>-admin-token.txt` (gitignored, owner-only). **The script never prints a token
or your login.** Copy both tokens into a password manager.

It finishes by printing the connect commands for Claude Code, Codex and Claude Desktop. Fly may ask you to add a card before the
first deploy, or when the starter credit runs out; that is done in the browser at `https://fly.io/dashboard/<org>/billing`.

After it finishes:

1. **Connect your clients:** see [Connect your clients](#connect-your-clients).
2. **Give each person their own token.** Run the admin page with the admin token (see [Start the admin page](#start-the-admin-page)),
   add people on the People card, then `fly secrets unset -a <app> MCP_HTTP_TOKEN` to retire the shared token.
3. **Add a spend alert** in the Fly.io dashboard under Billing, so a runaway bill is caught early.

### B. Manual, step by step

The numbered steps below are the same setup, one command at a time.

### C. Online (browser + GitHub Actions)

Fly's documentation describes the CLI and a GitHub Actions workflow; it does not describe launching an app, entering secrets, or
reading logs from the web dashboard alone, so this guide does not invent those steps. What is browser-only:

| Task | Where |
|---|---|
| Create a Fly account | https://fly.io/app/sign-up |
| Add a card, see usage and invoices | `https://fly.io/dashboard/<org>/billing` |
| See the app, its machines and monitoring | `https://fly.io/apps/<app>/monitoring` |
| Store the deploy token and app name | Your fork on github.com: Settings > Secrets and variables > Actions |
| Run a deploy | Your fork: Actions tab > Deploy to Fly.io > Run workflow |

What still needs a terminal once: creating the app and its secrets (path A, or steps 5 to 7 of path B) and minting a deploy token
with `fly tokens create deploy -a <app>`.

To deploy from GitHub after the app exists:

1. Mint a token limited to the app: `fly tokens create deploy -a <your-app>`.
2. In your fork: Settings > Secrets and variables > Actions. Add the secret `FLY_API_TOKEN` (the token) and the variable `FLY_APP` (your app name).
3. Copy `examples/fly-deploy.workflow.yml` to `.github/workflows/fly-deploy.yml` and commit it.
4. Actions tab > **Deploy to Fly.io** > **Run workflow**. The workflow only runs on demand until you uncomment its `push` trigger.

## How it works

- `MCP_TRANSPORT=http` makes the server listen on `PORT` (default 8080) instead of stdio.
- `POST /mcp` speaks MCP over Streamable HTTP and requires `Authorization: Bearer <token>`.
- `GET /healthz` returns `ok` with no auth (used by Fly health checks).
- **Tokens:** set `MCP_HTTP_TOKEN` (one shared token) and/or `MCP_HTTP_TOKENS` (`name:token,name:token`, one per person). Every
  token must be at least 32 characters or the server refuses to start. Names are letters, digits, `-` and `_` (max 32); `default`
  is reserved for the shared token.
- **Server-side accounts:** the server keeps the people list on the volume as token hashes (`reports/.accounts.json`, override with
  `MCP_ACCOUNTS_FILE`; if it sits inside `reports/`, the report tools hide it under whatever name you give it). `MCP_HTTP_TOKENS` is copied in once, and only when you ask: on a start with no account file, set `MCP_ADOPT_TOKENS=1`
  (then unset it and `MCP_HTTP_TOKENS`). Without that flag the server refuses to start in that state, because a replaced volume looks
  the same as a first start and would bring back anyone revoked since. Once the file exists, `MCP_HTTP_TOKENS` is ignored. To manage
  people after that, set `MCP_ADMIN_TOKEN` and use the admin page or `/admin/accounts`.
- **Many people at once.** Each client gets its own MCP session (up to 25 in total, 8 per token, so one token cannot fill every
  slot). A session belongs to the token that opened it, and idle sessions expire after about 30 idle minutes (checked every 5
  minutes). Logs show the token *name*, the client address and User-Agent when a session opens (never the token).
- Request bodies over 4 MiB get `413`; invalid JSON gets `400`. Every response carries `Strict-Transport-Security` and
  `X-Content-Type-Options: nosniff`.

## Built-in protections in HTTP mode

- Remote callers are **read-only by default**: write tools are hidden from `tools/list` and refused, unless you set
  `MCP_HTTP_ALLOW_WRITES=true` (and `ITAM_ALLOW_WRITES=true`).
- The report tools (`export_itam_report`, `generate_itam_audit_report`) are available to remote callers but confined to the
  `reports/` folder. They write to the Fly volume and return short-lived signed links; see [Reports and files](#reports-and-files).
  Hide either for everyone with `ITAM_TOOL_DENYLIST` (in `fly.toml` or on the admin page).
- Per-token rate limit (default 120 requests a minute) and a wrong-token throttle (default 10 wrong attempts a minute per address,
  plus a global budget of 10 times that); both answer `429` with `Retry-After`, and a valid token is never throttled by other
  people's failures. `fly.toml` also caps concurrent requests per machine (soft 20, hard 25).
- Every tool call is logged as `[http] tool call: <tool> by "<token name>"` (no arguments, no tokens). View with
  `fly logs -a <your-app>`. That is a short live buffer, not an archive: ship logs to your own sink if you must keep them.
  The write audit log (`audit-YYYYMMDD.jsonl` under `audit_log/` on the volume, with the `caller` for remote calls) is never
  pruned automatically. To prune, list first with
  `fly ssh console -a <your-app> -C "find /app/reports/audit_log -name 'audit-*.jsonl' -mtime +365 -print"`, and add `-delete` once the list is right.

## 1. Install flyctl

Steps 1 to 8 assume the items in [Before you start](#before-you-start) and this repository cloned locally.

**macOS / Linux:**

```bash
brew install flyctl          # macOS; on Linux see https://fly.io/docs/flyctl/install/ (download and read the installer before running it)
export PATH="$HOME/.fly/bin:$PATH"   # only if you used the install script rather than brew; add to ~/.zshrc or ~/.bashrc to keep it
fly version
```

**Windows (PowerShell):**

```powershell
iwr https://fly.io/install.ps1 -useb | iex
# open a NEW PowerShell window so PATH updates, then:
fly version
```

The `fly ...` commands are identical on every platform. Steps 6 and 8 use shell features (`openssl`, `$(...)`, `\` line breaks),
so each has a **Windows (PowerShell)** version beside it. Run PowerShell examples in PowerShell, not `cmd.exe`.

## 2. Log in

```bash
fly auth login
fly orgs list
```

Approve the login in your browser. Use the **slug** column value as `<org>` below (`personal` if you have no other org).

## 3. Review `fly.toml`

The repo ships a `fly.toml`. Change `app` to a globally unique name:

```toml
app = "<your-app>"
primary_region = "iad"        # pick the region nearest you: fly platform regions

[env]
  MCP_TRANSPORT = "http"
  PORT = "8080"
  MCP_WRITE_AUDIT_DIR = "/app/reports/audit_log"

[http_service]
  internal_port = 8080
  force_https = true
  auto_stop_machines = "stop"   # stops when idle, wakes on request
  auto_start_machines = true
  min_machines_running = 0

  [http_service.concurrency]    # per-machine request cap, not a rate limit
    type = "requests"
    soft_limit = 20
    hard_limit = 25
  # ...plus a /healthz [[http_service.checks]] block, a reports_data volume mount, and a shared-cpu-1x / 1gb [[vm]]
```

The snippet is abbreviated; keep the rest of the shipped file as is. `min_machines_running = 0` keeps cost low; the first request after
idle is slow. Set it to `1` if you want it always warm.

## 4. Confirm `.dockerignore` protects local data

`fly deploy` uploads your build context. These lines must be present so tokens, reports and audit logs never leave your machine:

```
.env
.env.*
reports
audit_export
audit_log
```

## 5. Create the app

```bash
fly apps create <your-app> --org <org>
```

## 6. Set secrets

Secrets live in Fly, never in `fly.toml` or git.

```bash
read -rs -p "ITAM/DEX password: " PW; echo        # typed, not echoed, never in shell history
TOKEN=$(openssl rand -hex 32)                      # 64 chars
ADMIN=$(openssl rand -hex 32)
dq() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }   # escape \ and " for a double-quoted dotenv value
# Secrets go to Fly over stdin, so they never appear on a command line (ps) or in history.
printf 'ITAMDEX_BASE_URL="%s"\nITAMDEX_USERNAME="%s"\nITAMDEX_PASSWORD="%s"\nMCP_HTTP_TOKEN="%s"\nMCP_ADMIN_TOKEN="%s"\n' \
  "https://itam.example.edu/api/v2" "$(dq '<read-only account>')" "$(dq "$PW")" "$TOKEN" "$ADMIN" | fly secrets import --stage -a <your-app>
unset PW
echo "$TOKEN"; echo "$ADMIN"                        # save both in a password manager NOW, then close the terminal
```

**Windows (PowerShell):**

```powershell
function New-Token { $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join '' }
$TOKEN = New-Token; $ADMIN = New-Token
$Pw = Read-Host "ITAM/DEX password" -AsSecureString
$PwPlain = [Net.NetworkCredential]::new("", $Pw).Password
$esc = { param($s) $s.Replace('\', '\\').Replace('"', '\"') }
"ITAMDEX_BASE_URL=`"https://itam.example.edu/api/v2`"`nITAMDEX_USERNAME=`"$(& $esc '<read-only account>')`"`nITAMDEX_PASSWORD=`"$(& $esc $PwPlain)`"`nMCP_HTTP_TOKEN=`"$TOKEN`"`nMCP_ADMIN_TOKEN=`"$ADMIN`"" | fly secrets import --stage -a <your-app>
Remove-Variable PwPlain
$TOKEN; $ADMIN                                      # save both in a password manager NOW, then close the terminal
```

Replace `https://itam.example.edu/api/v2` with your own ITAM/DEX API address; it is required. To use an access token instead of a
username and password, set `ITAMDEX_TOKEN` and leave the other two out. A token expires; a username and password does not.

### Start the admin page

The admin page is a small page that runs on **your own computer**, never on Fly. It needs Node.js 22 or newer and a clone of this
repository, but no `npm install` and no build.

![The admin page, with a demo server](images/admin-02-overview.png)

*Demo data: the people (alice, bob, carol, dave) are made up. See the [README](../README.md#start-the-admin-page) for more screenshots.*

```bash
read -rs MCP_ADMIN_TOKEN && export MCP_ADMIN_TOKEN        # paste the admin token; it stays out of shell history
FLY_APP=<your-app> node scripts/admin-ui.mjs               # add --no-open to just print the link
```

**On Fly, start the page with `FLY_APP` and `MCP_ADMIN_TOKEN` together, and leave `MCP_SERVER_URL` out.** With both set, the people list comes from the server and everything else (the tool lists, limits, storage and logs, and whether the ITAM/DEX login is set) goes through `fly`. The top bar also shows the server's version, read from the server with `MCP_ADMIN_TOKEN`.

`MCP_SERVER_URL` is for servers that are not on Fly. Used against a Fly app, the page can reach only the server itself, and Fly does not run the saved-credential store (`MCP_CREDENTIAL_STORE`), so the key and ITAM login cards show "Unknown" and the Fly-only cards are hidden.

The terminal prints a one-time link and a 6-digit PIN. Open the link, enter the PIN (three wrong tries burn it), and manage the
server from the page. It listens on port 47300 by default (`ADMIN_UI_PORT` overrides; if 47300 is busy and you did not set it,
it uses any free port and says so), and exits after 30 idle minutes by default. The **Idle timeout** card changes that (1 to 240 minutes) and saves the choice in `reports/fly-admin-settings.json`; a saved choice wins over `ADMIN_UI_IDLE_MINUTES`, which sets the starting value until you save one. Run it from the repo root so
it finds `fly.toml` and the default `reports/` folder.

What the page manages:

- **People:** list, add, reset and revoke tokens, reveal a person's connect details (a picker fills in the steps for Claude Code,
  Claude Desktop, Codex or another client, with Copy buttons), export and import the list.
- **Tool access:** the allow and deny lists (`ITAM_TOOL_ALLOWLIST`, `ITAM_TOOL_DENYLIST`).
- **Request limits:** the rate limit and the wrong-token limit, and a read-only view of the `fly.toml` concurrency values.
- **Report storage and retention:** volume usage, folders, file downloads, automatic deletion (see [Reports and files](#reports-and-files)).
- **ITAM/DEX login:** shows whether a login is set (names only), replaces it, removes it. The new login is checked against ITAM
  first, sent to Fly over stdin, and never shown or stored by the page. The login is checked at the address the deployed app uses: `ITAMDEX_BASE_URL` from `fly.toml`. If that address is a Fly secret, which cannot be read back, start the page with the same `ITAMDEX_BASE_URL`, or it refuses and sends nothing. Only a list answer from ITAM counts as a verified login. A 419 (ITAM throttles under load, even for a valid login) is retried a few times; if it persists the page says the login was rejected or throttled.
- **Server settings:** a read-only card showing what the running server uses.
- **Logs:** the app's recent logs.

How the page protects itself: it listens on `127.0.0.1` only; the link is one-time and works for two minutes, and the PIN is
printed only in the terminal; the page swaps its code for a key held only in the page's memory; it refuses requests with an
unexpected `Host` or `Origin`; it loads no outside scripts and sets a strict Content-Security-Policy; it never follows
redirects when it checks ITAM; secrets go to Fly over stdin; if Fly rejects a change, nothing is saved. Every action is
logged to the terminal as `[admin] <timestamp> ...`, never with a secret. Keep the one-time link and its terminal PIN private. Both are required to open the page.

Settings it writes under `reports/`: `fly-users.txt` (local-file mode only; the server's own list is `.accounts.json` on the
volume), `fly-tool-lists.json`, `fly-limits.json`, `fly-retention.json` (the last three only without `MCP_ADMIN_TOKEN`) and
`fly-admin-settings.json`. Override the paths with `FLY_USERS_FILE`, `FLY_TOOL_LISTS_FILE`, `FLY_LIMITS_FILE`,
`FLY_RETENTION_FILE` and `FLY_ADMIN_SETTINGS_FILE`; `FLY_BIN` sets the `fly` program.

Keep custom legacy people files outside reports. If an existing custom file is inside reports, move it outside, update the configured path, and rotate any tokens that could have been downloaded. The reserved default name remains supported.

**A server that is not on Fly.** Start the page with the server's address instead of `FLY_APP`:

```bash
read -rs MCP_ADMIN_TOKEN && export MCP_ADMIN_TOKEN
MCP_SERVER_URL=http://127.0.0.1:8080 node scripts/admin-ui.mjs   # a container published on this computer, or over an SSH tunnel
MCP_SERVER_URL=https://mcp.example.edu node scripts/admin-ui.mjs # a server behind your own TLS
```

The address must be `https://`, or `http://` only for `localhost` or `127.0.0.1`, because the admin token is sent with every
request, and it must be just scheme, host and port. This mode manages **people** and, with `MCP_CREDENTIAL_STORE=1`, the saved
ITAM/DEX login. The tool lists, limits, report storage, retention and logs cards need the `fly` command and are hidden; a read-only
**Server settings** card shows what the server runs. Set those for a container with environment variables and restart it.

### Server-side accounts

Set a secret `MCP_ADMIN_TOKEN` (32 or more random characters; the setup script generates 64 hex). The server then keeps the
people list itself, on the volume, as hashes, so every admin computer sees the same list:

```bash
curl -s -H "Authorization: Bearer $ADMIN" https://<app>.fly.dev/admin/accounts                         # list names
curl -s -X POST -H "Authorization: Bearer $ADMIN" -H 'content-type: application/json' \
     -d '{"name":"alice"}' https://<app>.fly.dev/admin/accounts                                          # returns the token once
curl -s -X DELETE -H "Authorization: Bearer $ADMIN" https://<app>.fly.dev/admin/accounts/alice          # revoke and end sessions
curl -s -X POST -H "Authorization: Bearer $ADMIN" https://<app>.fly.dev/admin/accounts/alice/reset      # new token, shown once; the old one stops at once
```

The admin page uses these endpoints when `MCP_ADMIN_TOKEN` is set in the shell that starts it. A token is shown once, when
created; **Reset token** revokes the person and creates a new one. Without `MCP_ADMIN_TOKEN` the page refuses to add or remove
people, because it could only edit `MCP_HTTP_TOKENS`, which a started server ignores.

**Every setting follows the server.** With `MCP_ADMIN_TOKEN` set, the page reads the tool lists, request limits and automatic
deletion from the running server (`GET /admin/settings`, admin token only; it reports only those six values and never a key, token or
login), so every computer sees the same values. Saving still needs `fly` logged in to the same Fly account, and the app restarts
when a setting is saved.

**Export and import.** The page's **Export and import people** card (also `GET /admin/accounts/export` and
`POST /admin/accounts/import`, admin token only). An export holds names, token hashes and dates, never the tokens, and is signed
with a key derived from `MCP_ADMIN_TOKEN`. Import adds people who are not on the server yet, so everyone keeps their token. It
never overwrites an existing person, refuses a file that was edited or made under a different admin token (use the same
`MCP_ADMIN_TOKEN` when moving to a new app), and saves nothing if any entry is invalid. Rotating `MCP_ADMIN_TOKEN` does not affect
people, but exports made before the rotation can no longer be imported: take a fresh one right after. Unsetting `MCP_ADMIN_TOKEN`
revokes nobody; accounts keep working but can no longer be managed (the `/admin` endpoints answer 404). The server keeps at most 1,000 accounts.

**Moving over from `MCP_HTTP_TOKENS`.** Deploy, set `MCP_ADMIN_TOKEN` and `MCP_ADOPT_TOKENS=1`, and let the app start once: it copies
the named tokens into the account store (check the logs for `moved N account(s)`). Confirm people can still connect, then
`fly secrets unset -a <app> MCP_ADOPT_TOKENS MCP_HTTP_TOKENS`. The copy happens only on a start with no account file, so anyone
revoked later stays revoked. To retire the shared `MCP_HTTP_TOKEN` as well, first confirm `GET /admin/accounts` lists everyone and
`MCP_ADMIN_TOKEN` is set (without accounts the app refuses to start with no token), then `fly secrets unset -a <app> MCP_HTTP_TOKEN`
and delete `reports/fly-<app>-token.txt`. If the volume is ever replaced without `.accounts.json` while `MCP_HTTP_TOKENS` is still
set, the server refuses to start and says so: restore the volume or import an export, and unset `MCP_HTTP_TOKENS`.

**Back up the list.** It lives on the volume as `.accounts.json`. Take a snapshot after changes you care about:
`fly volumes snapshots create <volume-id> -a <app>` (list volumes with `fly volumes list -a <app>`). The volume also holds the
reports and `audit_log`, so a snapshot is as sensitive as those files. Restoring one brings the list back as it was, including
anyone revoked since **and the old token of anyone whose token was reset since**. Keep public client access blocked during the restore. Through a private admin connection, revoke everyone removed since the snapshot and use
**Reset token** for everyone reset since. Only then reopen client access. If you do not have that history, reset every person's token.

**If a token leaks.**

1. Revoke it: the admin page, or `DELETE /admin/accounts/<name>` (that person's open sessions end at once). For the shared
   `MCP_HTTP_TOKEN`, `fly secrets unset -a <app> MCP_HTTP_TOKEN` (the restart ends every session).
2. See what it did: `fly logs -a <app>` (lines with `by "<name>"`), and the write audit log (the `caller` field) if writes were on.
3. Restart the app (`fly apps restart <app>`). That ends every signed `/dl/` link, because the link key is regenerated at each start.
4. If `MCP_ADMIN_TOKEN` leaked: rotate it first, then assume every per-person token may have been replaced. Anyone holding the old
   admin token could have deleted a person and created the same name again, which issues a new token under a familiar name that
   survives the rotation. Compare `GET /admin/accounts` (names and `created` dates) with a trusted earlier export: a recent `created`
   date on an old name is a replaced account. If you have no trusted record, use **Reset token** for everyone and send the new tokens
   through a password manager.
5. If the ITAM login may be exposed: change its password in ITAM, then replace the Fly secret.

### Older: `scripts/fly-users.sh`

Only for a server that has never started with accounts. It keeps the name and token list in a local, gitignored file
(`reports/fly-users.txt`) and pushes it to Fly as `MCP_HTTP_TOKENS`. Once the server has started with accounts, `add`, `remove` and
`apply` refuse to run (they would report success while the server ignores the change). `FLY_USERS_LEGACY=1` overrides that for a first
deploy only, and `MCP_ADOPT_TOKENS=1` must be set before that first start. On Windows use `scripts/fly-users.ps1` with the same commands.

```bash
export FLY_APP=<your-app> FLY_USERS_LEGACY=1   # first deploy only; afterwards use the admin page
scripts/fly-users.sh add alice      # creates the token, applies it, prints their connect command
scripts/fly-users.sh list           # names only
scripts/fly-users.sh show alice     # reprint alice's URL, token and command
scripts/fly-users.sh remove alice   # revoke
```

## 7. Deploy

```bash
fly deploy -a <your-app> --ha=false
```

`--ha=false` runs a single machine. Sessions live in that machine's memory, so do not scale to several machines without sticky routing.

## 8. Verify

```bash
URL=https://<your-app>.fly.dev

curl $URL/healthz                       # -> ok
curl -i -X POST $URL/mcp                # -> 401 unauthorized

curl -s -X POST $URL/mcp \
  -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}'
# -> data: {... "serverInfo":{"name":"itam-dex-mcp", ...}}
```

**Windows (PowerShell):**

```powershell
$URL = "https://<your-app>.fly.dev"

Invoke-RestMethod "$URL/healthz"                      # -> ok

# No token: PowerShell throws a 401 error. That is the expected result.
Invoke-WebRequest -Method Post -Uri "$URL/mcp"

$body = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}'
(Invoke-WebRequest -Method Post -Uri "$URL/mcp" `
  -Headers @{ Authorization = "Bearer $TOKEN"; Accept = "application/json, text/event-stream" } `
  -ContentType "application/json" -Body $body).Content
# -> data: {... "serverInfo":{"name":"itam-dex-mcp", ...}}
```

Then connect a real client and ask "Give me an ITAM assets overview" (see [fly-connect.md](./fly-connect.md)). That confirms the ITAM
login works from Fly.

## Docker hosted on another machine

The container serves HTTP on `PORT` (default 8080, all interfaces) and does no TLS itself. Run it in HTTP mode with a volume for
`reports/`, which holds the people list (`.accounts.json`) and the audit trail, and publish the port only to the host's own
loopback when a proxy sits on the same machine:

```bash
V=$(node -p "require('./package.json').version")      # run from the repository root
docker build --build-arg VERSION=$V -t itam-dex-mcp:$V .
docker run -d --name mcp --restart unless-stopped --env-file .env \
  -e MCP_TRANSPORT=http -e MCP_ADMIN_TOKEN -e MCP_WRITE_AUDIT_DIR=/app/reports/audit_log \
  -v mcp-reports:/app/reports \
  -p 127.0.0.1:8080:8080 itam-dex-mcp:$V
```

`MCP_ADMIN_TOKEN` is 32 or more characters; keep it out of `.env` files you commit and out of shell history. The container needs:

| Variable | Needed | What it is |
|---|---|---|
| `ITAMDEX_USERNAME` and `ITAMDEX_PASSWORD`, or `ITAMDEX_TOKEN` | yes (or save one, below) | A read-only ITAM/DEX login (a token wins over a username and password). |
| `ITAMDEX_BASE_URL` | **yes** | Your ITAM/DEX API address, for example `https://itam.example.edu/api/v2`. The built-in default is only a placeholder. |
| `MCP_TRANSPORT=http` | yes | Serve over HTTP instead of stdio. |
| `MCP_ADMIN_TOKEN` | yes, for the admin page | 32 or more characters; also the key that protects saved credentials. |

Then reach it in one of two ways:

1. **TLS proxy (people connect this way too).** Any reverse proxy that passes the `Authorization` header and the `/mcp`,
   `/admin/...`, `/dl/` and `/healthz` paths straight through works. With Caddy, which gets a certificate on its own:

   ```
   mcp.example.edu {
       reverse_proxy 127.0.0.1:8080
   }
   ```

   Set `MCP_PUBLIC_URL=https://mcp.example.edu` in the container for absolute report download links. Use `MCP_SERVER_URL=https://mcp.example.edu` for the admin page, and `https://mcp.example.edu/mcp` in each person's client.
2. **SSH tunnel (admin page only, nothing exposed).** Keep the port closed and forward it to your computer:

   ```bash
   # First terminal: leave the tunnel running.
   ssh -N -L 8080:127.0.0.1:8080 you@docker-host
   # Second terminal: export the server's MCP_ADMIN_TOKEN, then start the page.
   MCP_SERVER_URL=http://127.0.0.1:8080 node scripts/admin-ui.mjs
   ```

   Plain `http://` is accepted for `localhost` only, and the tunnel keeps it encrypted.

Anyone who can reach the port can try the admin token, so restrict it with a firewall or VPN where you can. Back up the
`mcp-reports` volume (it holds the people list as token hashes), or export the people from the admin page.

### Saved credentials (opt-in)

Start the container with `MCP_CREDENTIAL_STORE=1` (and `MCP_ADMIN_TOKEN`) to let the admin page, started with `MCP_SERVER_URL`,
set or replace the ITAM/DEX login. It is off by default, so each deployment has one credential source. It is meant for Docker and
other non-Fly servers; the server does not stop you enabling it on Fly, but there `fly secrets` is the source of truth and the page
changes secrets instead.

- The server checks the new login against ITAM/DEX at its own configured address (never one from the caller, no redirects) before
  saving: it asks for `GET /report/items` and expects a JSON list back. A `401` or `419` is reported as a rejected login, a `403` as
  a login not allowed to run the check, a `404` as a wrong base URL.
- It saves the login **encrypted on the volume** (`reports/.credentials.enc`, AES-256-GCM, key derived from `MCP_ADMIN_TOKEN` with
  scrypt, mode 600) and uses it after its next restart (`docker restart mcp`). Saved values replace the environment ones. Once you
  save one, remove the old one from the container environment: the environment value is only the starting point, and a replaced or
  restored volume without the saved file would fall back to it.
- A token and a username and password are mutually exclusive, and a username needs its password. The base URL must be `https://`,
  or `http://` for `localhost`, `127.0.0.1`, `[::1]` or `host.docker.internal`.
- The values are write-only: the page and the server only ever say which names are set.
- A server with no ITAM login still starts when the store is opted in and the admin token is set, so you can add the login from the page.
- If you change `MCP_ADMIN_TOKEN` the file can no longer be read. The server logs that and starts with ITAM/DEX **off** (it does not
  fall back to older environment values), and the page shows the credentials as unreadable. Save the login again from the page: the
  unreadable file is kept beside it as `.credentials.enc.unreadable-<time>`, not deleted. Do not remove `MCP_ADMIN_TOKEN` while
  credentials are saved: the server keeps ITAM off (and logs why) until you delete the file.
- Removing the login on the page records that choice inside the file (the marker `ITAMDEX_DISABLED`), so an old value in the
  container environment is ignored instead of coming back.
- `MCP_CREDENTIALS_FILE` moves the file. Back it up with the volume (it is encrypted, but anyone holding both it and
  `MCP_ADMIN_TOKEN` can read it).
- **One server per volume.** A lock file and a compare-before-rename check serialise saves, and a writer stalled for over five
  minutes while a second server on the same volume saves could overwrite that save. If a save says "another save is in progress",
  try again in a moment; a crashed server can leave `.credentials.enc.lock` behind, which is cleared automatically after five minutes.

## Configuration reference

Set secrets with `fly secrets set` or, to keep values out of your shell history and `ps`, pipe them into `fly secrets import` as in
step 6 (both restart the app). Plain settings live in the `[env]` block of `fly.toml` and take effect on the next `fly deploy`.

| Setting | Where | Meaning |
|---|---|---|
| `ITAMDEX_USERNAME`, `ITAMDEX_PASSWORD` | secret | A read-only ITAM/DEX login shared by all token holders. |
| `ITAMDEX_TOKEN` | secret | Instead of a username and password: a bearer token from `POST /token`, which expires. |
| `ITAMDEX_BASE_URL` | secret or `fly.toml` | **Required.** Your ITAM/DEX API address. The built-in default (`https://itam.example.edu/api/v2`) is a placeholder that will not work. |
| `ITAMDEX_MAX_CONCURRENCY`, `ITAMDEX_TIMEOUT_MS`, `ITAMDEX_MAX_RETRIES` | `fly.toml` or secret | Requests in flight (default 4), request timeout (30000 ms) and retries (3). |
| `ITAM_ALLOW_WRITES` | `fly.toml` or secret | Leave unset. The 97 write tools stay refused. |
| `MCP_HTTP_TOKEN` | secret | One shared bearer token (min 32 chars); appears in logs as `default`. |
| `MCP_ADOPT_TOKENS` | secret | `1` once, on the first start with accounts, to copy `MCP_HTTP_TOKENS` into the account store. Unset it afterwards. |
| `MCP_HTTP_TOKENS` | secret | Per-person tokens, `name:token,name:token`. Copied into the account store on a start with no account file when `MCP_ADOPT_TOKENS=1`; names added later are ignored. |
| `MCP_ADMIN_TOKEN` | secret | Admin secret, 32+ chars. Enables the account and settings endpoints and the server-side people list. Guard it like the admin page. |
| `MCP_ACCOUNTS_FILE` | secret or `fly.toml` | Where the server keeps its people list. Default `reports/.accounts.json` on the volume. |
| `MCP_CREDENTIAL_STORE`, `MCP_CREDENTIALS_FILE` | container environment | Opt in to saved credentials, and where they are kept (see above). Not for Fly. |
| `MCP_HTTP_RATE_LIMIT` | secret or `fly.toml` | Requests per minute per token, default 120, `0` = off. Over the limit gets `429` with `Retry-After`. Editable on the admin page. |
| `MCP_HTTP_AUTH_FAIL_LIMIT` | secret or `fly.toml` | Wrong bearer attempts per minute per source address before more get `429`, default 10, `0` = off. A global budget of 10 times that also applies, because Fly does not document whether a client can forge `Fly-Client-IP`. |
| `MCP_HTTP_ALLOW_WRITES` | secret or `fly.toml` | Leave unset. Remote callers are read-only by default. Set `true` only if you deliberately want token holders to reach the write tools (they also need `ITAM_ALLOW_WRITES=true` and a write-capable ITAM account). |
| `MCP_TRANSPORT` | `fly.toml` | Must be `http` for Fly. Already set. |
| `PORT` | `fly.toml` | Must match `internal_port` (8080). Already set. |
| `MCP_WRITE_AUDIT_DIR` | `fly.toml` | Where the write audit trail goes. Already set to the volume. |
| `ITAM_TOOL_ALLOWLIST`, `ITAM_TOOL_DENYLIST` | `fly.toml` or secret | Only expose, or hide, these tools (names or `*` globs). Not set by default. |
| `ITAM_CONFIRM_MODE`, `ITAM_CONFIRM_TTL_SECONDS` | `fly.toml` or secret | Write confirmation (see [write-safety.md](./write-safety.md)). |
| `MCP_PUBLIC_URL` | `fly.toml` or secret | Base URL used in download links. Defaults to `https://<app>.fly.dev` (Fly sets `FLY_APP_NAME`). |
| `MCP_DOWNLOAD_TTL_SECONDS` | `fly.toml` or secret | How long a download link works: default 900 (15 minutes), allowed 60 to 3600. |
| `MCP_REPORTS_MAX_AGE_DAYS` | secret | Delete run folders older than this many days. 0 (default) = off. Set from the admin page. |
| `MCP_REPORTS_KEEP_LATEST` | secret | Always keep this many newest runs of each kind (1 to 100, default 3). Set from the admin page. |
| `MCP_HIDE_USERNAMES` | secret | `1` hides usernames from the AI (codes like `user-7f3a09bc` instead of names). Editable on the admin page. See [`hide-usernames.md`](hide-usernames.md). |
| `MCP_HIDE_USERNAMES_KEY` | secret | The key the codes are built from. Set a fixed long random value so codes survive restarts. Write-only on the admin page: shown once when made. |
| `MCP_HIDE_USERNAMES_FILES` | secret | `1` also writes codes, not names, in the username and full-name columns of new report files (PDF and Word copies are removed). Needs `MCP_HIDE_USERNAMES`. Set it with the card's **Report files** switch. |
| `MCP_REPORTS_MIN_FREE_MB` | `fly.toml` or secret | Reserved free-space threshold (default 100 MB). The report handlers do not currently enforce it. |
| `MCP_ARCHIVE_MAX_MB` | `fly.toml` or secret | Skip the `.tar.gz` archive for folders larger than this. Default 100. |
| `MCP_REPORTS_DIR` | testing | Overrides the reports folder. Leave unset; on Fly it is `/app/reports`, the volume. |

## The ITAM/DEX login

All token holders share one ITAM login; each person is told apart in the Fly logs by their own token name.

1. **Create a dedicated read-only account in ITAM.** Do not reuse an admin account. Give it only `view` and `read` on the tables
   you use (computers, products, policies, purchases, devices, users, reports, SQL) and no `add`, `modify` or `delete`. Remote callers
   are read-only by default anyway, so this is the second lock.
2. **Set it as Fly secrets** (step 6, or on the admin page's ITAM/DEX card later). The server and the setup script check it against
   ITAM before it is stored.
3. **Check it.** In a connected client call `itam_check_permissions`. It lists what the account may read and which tools are hidden
   because it may not. `itam_assets_overview` is a quick end-to-end test.

Things to know:

- ITAM answers HTTP 419 when too many requests arrive on one login. The server caps requests in flight (default 4) and retries reads;
  change the cap with `ITAMDEX_MAX_CONCURRENCY`. Many people querying at the same moment on one login is the reason to consider per-person logins later.
- Report files are saved on the volume and are subject to the same retention.
- Run `itam_check_permissions` for the current login. A 404 during the permission probe is reported as unverified. A 403 marks the probed resource as denied.
- Rotating: change the password in ITAM first, then use the admin page's ITAM/DEX card, or
  `read -rs PW; printf 'ITAMDEX_PASSWORD="%s"\n' "$(dq "$PW")" | fly secrets import -a <your-app>; unset PW` (the `dq` helper is in step 6).
  Setting a secret restarts the app, which ends live sessions.

## Reports and files

`export_itam_report` and `generate_itam_audit_report` write their files to `/app/reports`, which `fly.toml` mounts as a **1 GB Fly
volume** (`reports_data`, about $0.15 per GB per month; Fly needs a payment method). The volume keeps files across restarts. `fly deploy`
creates it the first time. A volume belongs to one machine in one region, so this app runs a single machine. The machine has 1 GB of
memory because a Word or PDF report does not fit in 512 MB.

How a person gets a file, whichever AI client they use:

1. **In the reply.** Each report tool returns its output directory, generated filenames and summary fields. HTTP callers also receive `output_files` with paths, sizes and modification times.
2. **By link.** Over HTTP the tools also return `download_links`: signed URLs (`/dl/<file>?exp=...&sig=...`) that work in a browser
   with no token, for 15 minutes, for that one file. A folder with more than 10 files also gets one `_all-files.tar.gz` archive. Anyone who
   has the link can download that file until it expires, so treat a link like the file itself. Links stop working when the app restarts.

Report generation currently has no enforced minimum free-space threshold. Monitor the volume and configure retention. The `.tar.gz`
archive is skipped for folders over 100 MB (`MCP_ARCHIVE_MAX_MB`). The people list (`.accounts.json`), the saved credentials
(`.credentials.enc` and its lock and `.unreadable-*` copies, in any letter case) and the configured audit folder inside reports are excluded from new report archives and result links. The reserved legacy registry name `fly-users.txt` and its dot-suffixed copies are also excluded, regardless of letter case.

**Managing storage from the admin page.** The **Report storage** card (button **Check storage**, which wakes the machine if it is
asleep) shows how full the volume is, lists the report folders newest first, and lets you open a folder (**Files**), **Download** any
file up to 20 MB to your computer, delete a folder (after a confirmation), or **Grow volume** (2 to 10 GB; a volume can grow but never
shrink, and Fly bills by size). It works through `fly ssh` and `fly volumes`: folder and file names are checked against strict patterns
and against what the machine itself listed before anything is fetched or deleted, deleting removes one named folder at a time (never the write audit folder, `audit_log`, which is not listed), and
downloads are checked against the listed size.

**Automatic deletion.** The **Automatic deletion** card sets "delete folders older than N days" and "always keep the newest K of each
kind" (stored as the secrets `MCP_REPORTS_MAX_AGE_DAYS` and `MCP_REPORTS_KEEP_LATEST`; saving restarts the app). The app applies it by
itself whenever it wakes and before each new remote report run. It is off by default (0 days), only touches run folders named
`<kind>-<date>` (for example `itam-audit-2026-12-09`), never follows symlinks, and always keeps the newest runs of each kind (default 3).
Folders you create or name yourself are never deleted.

**Hide usernames.** The **Hide usernames from Claude** card turns `MCP_HIDE_USERNAMES` on or off and makes the key. **Turn on** sets the secret (and makes a random key if none exists, shown once with a **Copy key** button); **Turn off** removes the switch and keeps the key; **Make a new key** replaces the key and changes every code, so it asks first. The **Report files** switch turns `MCP_HIDE_USERNAMES_FILES` on or off, so new reports are written with codes instead of names (it needs hiding usernames on). The key is generated on your computer, sent to Fly over stdin, and never stored, logged or readable again, so copy it into a password manager. The app restarts. The card is hidden when the page is connected by server address, because it can only set Fly secrets. By hand: `fly secrets import -a <app>` with `MCP_HIDE_USERNAMES=1` and `MCP_HIDE_USERNAMES_KEY="..."`. Details and the reveal script: [`hide-usernames.md`](hide-usernames.md).

**Who can see what.** Every person with a token can run these tools and read every report. Tool lists are app-wide, not per person: to keep a
tool away from everyone, add it to the deny list on the admin page (or `ITAM_TOOL_DENYLIST` in `fly.toml`). Giving only some people a tool would need a separate app.

## Connect your clients

Use the URL `https://<your-app>.fly.dev/mcp` and a token from the admin page (or `reports/fly-<app>-token.txt`). Full per-client steps are in
[fly-connect.md](./fly-connect.md):

| Client | Short version |
|---|---|
| **Claude Code** | `claude mcp add --scope user --transport http itam-fly <URL> --header "Authorization: Bearer <TOKEN>"` |
| **Claude Desktop** | Customize > Connectors > + Add > Add custom connector; sign-in method **API key**, send as **Authorization: Bearer** |
| **Codex** | `export ITAM_FLY_TOKEN=<TOKEN>` then `codex mcp add itam-fly --url <URL> --bearer-token-env-var ITAM_FLY_TOKEN` |
| **Anything else** | Streamable HTTP, header `Authorization: Bearer <TOKEN>`; stdio-only clients use `npx mcp-remote` |

Then ask: "Give me an ITAM assets overview."

## Operations

| Task | Command |
|---|---|
| Logs | `fly logs -a <your-app>` |
| Status | `fly status -a <your-app>` |
| Redeploy after code change | `fly deploy -a <your-app> --ha=false` |
| Rotate the shared bearer token | `umask 077; openssl rand -hex 32 > new-token.txt; printf 'MCP_HTTP_TOKEN="%s"\n' "$(cat new-token.txt)" \| fly secrets import -a <your-app>`. Give everyone the new token, move it into a password manager, then delete `new-token.txt`. People with their own accounts are not affected. |
| Rotate the admin token | Generate a new value as in step 6, import it as `MCP_ADMIN_TOKEN`, update `reports/fly-<app>-admin-token.txt` and sign in to the admin page with it. People keep working; take a fresh export, because older ones no longer import. |
| Rotate the ITAM password | Change it in ITAM first, then use the admin page's ITAM/DEX card or `fly secrets import` as above |
| Hide usernames from the AI | `printf 'MCP_HIDE_USERNAMES=1\nMCP_HIDE_USERNAMES_KEY="%s"\n' "$(cat hide-key.txt)" \| fly secrets import -a <your-app>`, or the admin page's **Hide usernames from Claude** card. Turn off with `fly secrets unset -a <your-app> MCP_HIDE_USERNAMES`. See [`hide-usernames.md`](hide-usernames.md). |
| Turn hidden-username codes back into names | On your own computer: `MCP_HIDE_USERNAMES_KEY=<key> node scripts/reveal-usernames.mjs --in notes.txt` (never through Claude) |
| List secrets (names only) | `fly secrets list -a <your-app>` |
| Take it offline by destroying its Machines (the app and volumes remain) | `fly scale count 0 -a <your-app>` |
| Delete everything | `fly apps destroy <your-app>` |

## Troubleshooting

- **Deploy fails or the app crashes at start:** run `fly logs`. `Token "default" must be at least 32 characters` means the
  `MCP_HTTP_TOKEN` secret is missing or too short. `Set ITAMDEX_TOKEN, or ITAMDEX_USERNAME and ITAMDEX_PASSWORD` means no ITAM login secret is set.
- **Health check failing:** the server must listen on `0.0.0.0:8080`. Do not override `PORT` unless you also change `internal_port`.
- **401 on `/mcp`:** wrong or stale token, or the header is not `Authorization: Bearer <token>`.
- **400 "no session; send initialize first":** the client sent a request before `initialize`. Reconnect.
- **429 "too many requests":** over the per-token rate limit or the wrong-token throttle. Wait for the `Retry-After` seconds; raise
  `MCP_HTTP_RATE_LIMIT` if real use needs more.
- **403 "session belongs to another token":** a session id was reused with a different token.
- **503 "too many active sessions":** the 25-session cap is full. Idle sessions expire after about 30 idle minutes (checked every 5
  minutes), or restart the app (`fly apps restart <your-app>`).
- **429 "too many open sessions for this token":** one token may hold 8 open sessions (each client window or reconnect is one). Close
  unused clients and wait up to about 35 minutes for stale ones to expire, or ask the owner to revoke and re-create your account. A shared
  `MCP_HTTP_TOKEN` counts as one person for this limit, so give everyone their own account.
- **404 "unknown or expired session":** the session timed out or the server restarted. The client should reconnect.
- **The app stops at start with "account file is missing, but MCP_HTTP_TOKENS names ...":** the server will not guess whether this is a
  first start or a replaced volume. First start with accounts: `fly secrets set -a <app> MCP_ADOPT_TOKENS=1`, then unset it and
  `MCP_HTTP_TOKENS` once people can connect. Replaced volume: restore it or import an export, and unset `MCP_HTTP_TOKENS`.
- **401 for someone added to `MCP_HTTP_TOKENS`:** after the first start the server ignores names that are not in its account store.
  Create them with the admin page or `POST /admin/accounts`.
- **Admin page says "The server refused MCP_ADMIN_TOKEN":** the token in your shell does not match the Fly secret.
- **Admin page says "The server has no account endpoints":** `MCP_ADMIN_TOKEN` is not set on the server.
- **ITAM 401, 403 or 419 in tool results:** the login secret is wrong or lacks rights (401, 403), or ITAM is throttling (419; lower `ITAMDEX_MAX_CONCURRENCY`).
- **A tool you expected is missing:** the ITAM login may not use it (run `itam_check_permissions`), or it is in `ITAM_TOOL_DENYLIST`, or it is a write tool and writes are off.
