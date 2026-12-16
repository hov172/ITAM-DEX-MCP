# ITAM MCP Server

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522-brightgreen.svg)](package.json)
[![MCP](https://img.shields.io/badge/MCP-compatible-6E56CF.svg)](https://modelcontextprotocol.io)

> An MCP server for TeamDynamix ITAM/DEX and nothing else. Ask Claude about computers, users, software, licenses, purchases and saved reports; changes go through a dry-run, confirm and audit gate.

[Quick start](#quick-start) · [Connect a client](#connect-a-client) · [Run on Fly.io](#run-it-remotely-on-flyio) · [Tools](#tools) · [Security](#security) · [Documentation](docs/README.md) · [Changelog](CHANGELOG.md)

## Overview

ITAM is an MCP (Model Context Protocol) server for **TeamDynamix ITAM/DEX**. Every ITAM/DEX operation is a tool, so Claude Desktop, Claude Code or any MCP client can look up computers, users, software, licenses, purchases and saved reports using natural language, and (when you allow it) change them.

It is ITAM/DEX only: no MDM key is needed. ITAM/DEX is the current name of the product many people still call **Sassafras KeyServer**, **KeyAccess** or **K2** (see [What ITAM/DEX is called](docs/itamdex.md#what-itamdex-is-called-names-you-may-know-it-by)).

| | |
|---|---|
| **System** | TeamDynamix ITAM/DEX (your own instance) |
| **Clients** | Claude Desktop, Claude Code, Codex CLI and other MCP clients |
| **Run it** | From source, in Docker, or hosted on Fly.io with per-person, revocable bearer tokens |
| **Writes** | Off by default. Every write is planned, confirmed and audit-logged. See [Write safety](#write-safety). |

The server registers **186 tools**, and **97 of them are writes**. Writes are off by default.

## What's new

- **0.6.7.** Hide usernames fails closed: more report file types are coded, links are not given out for uncoded files, a write with an unknown code is refused, and learned names are cleaned out of error messages. See [hide-usernames](docs/hide-usernames.md).
- **0.6.6.** Hide usernames reads multiline CSV cells correctly. See [hide-usernames](docs/hide-usernames.md).
- **0.6.5.** Hide usernames now codes only user fields and user columns; device names and other text are left as they are. See [hide-usernames](docs/hide-usernames.md).
- **0.6.4.** Device names are also left readable inside report text, not only in device fields. See [hide-usernames](docs/hide-usernames.md).
- **0.6.3.** A device's own name is no longer hidden, even when it holds a person's name. See [hide-usernames](docs/hide-usernames.md).
- **0.6.2.** Coded report files now change only the username and full-name columns; device names and other text stay as they are. See [hide-usernames](docs/hide-usernames.md).
- **0.6.1.** Coded report files: the manifest now matches the files that remain, only documents and bundles are removed, and a config backup is never touched. See [hide-usernames](docs/hide-usernames.md).
- **0.6.0.** Opt-in coded report files: `MCP_HIDE_USERNAMES_FILES=1` writes codes instead of names into new reports' text files, with an admin page switch. See [hide-usernames](docs/hide-usernames.md).
- **0.5.0.** The admin page shows the server's version in the top bar, read from the server with `MCP_ADMIN_TOKEN`.

- **0.4.1.** Docs only: the Fly deploy guide now says to start the admin page with `FLY_APP` and `MCP_ADMIN_TOKEN` together on Fly, and why `MCP_SERVER_URL` shows "Unknown" there.

- **0.4.0.** The admin page has an **Idle timeout** card that saves how long it waits before closing itself, and ITAM/DEX logins are hidden under any column or SQL alias an `itam_query` returns. See [Hiding usernames from the AI](docs/hide-usernames.md).

- **0.3.1.** Fixes the admin page, which did not load in 0.3.0 (its script had a duplicated block). Adds admin page screenshots, a note on the older names for ITAM/DEX (Sassafras KeyServer, KeyAccess, K2), and requires `ITAMDEX_BASE_URL` to be set to your own instance.

- **0.3.0.** Hide usernames from the AI (`MCP_HIDE_USERNAMES`), a reveal script that turns the codes back into names on your own computer, and an admin page card to turn it on. See [Hiding usernames from the AI](docs/hide-usernames.md).

- **0.2.3.** ITAM list answers are checked, long `Retry-After` waits are honoured, a 419 on the login check is retried, and Fly setup validates the answer.

- **0.2.2.** The admin page protects the write audit folder, and the Fly ITAM login check uses the deployed endpoint and a stricter answer check.

- **0.2.1.** Custom token registries must live outside reports, and archives exclude private files and nested audit logs. Fly setup also preserves a custom ITAM endpoint.

<details>
<summary>Earlier highlights</summary>

- **Hardening.** Server-side accounts (people kept on the server as token hashes), the admin page, one-command Fly setup,
  saved credentials for Docker servers (opt-in), signed download links, report retention, per-person confirm tokens and an audit log that names the caller.
  See the [CHANGELOG](CHANGELOG.md).
- **Safer HTTP client.** `POST` and `PATCH` are never retried after a timeout or a 5xx, `Retry-After` is capped at 30 seconds, list sizes are capped,
  and the read-only SQL guard sends exactly the statement it checked.
- **First release (0.1.0).** All 186 ITAM/DEX tools.

</details>

Full history: [CHANGELOG.md](CHANGELOG.md).

## Contents

- [Overview](#overview)
- [What's new](#whats-new)
- [What this lets you do](#what-this-lets-you-do)
- [Requirements](#requirements)
- [Quick Start](#quick-start)
  - [Every way to set it up](#every-way-to-set-it-up)
  - [Start the admin page](#start-the-admin-page)
- [Run it remotely on Fly.io](#run-it-remotely-on-flyio)
- [Install](#install)
- [Connect a client](#connect-a-client)
- [Tools](#tools)
- [Write safety](#write-safety)
- [Environment variables](#environment-variables)
- [Security](#security)
  - [Hiding usernames from the AI](docs/hide-usernames.md)
- [Rate limits and error behavior](#rate-limits-and-error-behavior)
- [Troubleshooting](#troubleshooting)
- [Not included](#not-included)
- [Development](#development)
- [License](#license)

---

## What this lets you do

Once connected, you can ask Claude things like:

- *"Give me an ITAM assets overview."*
- *"Which computers is user jsmith linked to?"*
- *"Which products are over their license count?"*
- *"List purchases from the last quarter."*
- *"Run the software audit and give me a Word report."*
- *"Show me the saved reports and run the one for retired computers."*
- *"How many computers have not reported in 90 days?"* (answered with a read-only SQL query)

Claude decides which tools to call and in what combination. You just ask.

---

## Requirements

- For Docker, install Docker and start its engine. For a source install or the local admin page, use **Node.js 22 or later** (`node --version`).
- **An ITAM/DEX login**: a username and password, or an access token (`ITAMDEX_TOKEN`). Use a dedicated, **read-only** account; it is enough
  for everything except the write tools. If you do not have one, ask your ITAM/DEX administrator to create it. A token comes from `POST /token`
  and can be limited with a scope (see [Setup in `docs/itamdex.md`](docs/itamdex.md#setup)); it expires.
- **The API address of your own ITAM/DEX instance** (`ITAMDEX_BASE_URL`), ending in `/api/v2`, for example `https://itam.example.edu/api/v2`.
  **You must set it:** the built-in default is only a placeholder and will not reach your server. Your ITAM/DEX administrator can tell you the address.
- **Claude Desktop** or **Claude Code** (or any MCP-compatible client).

**Optional, for Word and PDF reports:** `pandoc` for the Word output, and WeasyPrint or a headless Chrome for PDF. Markdown and CSV always
work, and missing renderers are listed as skipped with a reason. The Docker image bundles pandoc, WeasyPrint and fonts.

> **How `.env` is consumed:** the server process reads only real environment variables; it does not load `.env`. The file exists for Docker via
> `--env-file .env`. When launching `node dist/index.js` from a client config, put variables in the client's `env` block.

---

## Quick Start

For one person using **Claude Code with Docker**, use the steps below in Bash or zsh. You need Git, a running Docker engine (`docker info`), and the Claude Code CLI (`claude --version`). Docker supplies Node.js. For **Claude Desktop, Codex or Windows client configuration**, see [Connect a client](#connect-a-client). For a **browser admin page**, use the HTTP setup below.

1. **Build the image.** From an existing checkout, start at `docker build`. For a fresh checkout:

   ```bash
   git clone https://github.com/hov172/itam-dex-mcp.git
   cd itam-dex-mcp
   docker build -t itam-dex-mcp .
   ```

2. **Set the ITAM login.** In the checkout, prepare the private Docker environment file:

   ```bash
   test -e .env || (umask 077 && cp .env.example .env)
   chmod 600 .env
   ```

   Open `.env` in your editor. Uncomment `ITAMDEX_BASE_URL=` and set it to your instance's API address (`https://<your-itam-host>/api/v2`). Uncomment `ITAMDEX_USERNAME=` and `ITAMDEX_PASSWORD=` and enter the read-only account's values. For an access token, fill in `ITAMDEX_TOKEN=` instead. Put each value on its own line, without surrounding quotes or trailing comments. The file is gitignored and excluded from the Docker build.

3. **Register the server.** Run this from the checkout so Claude saves absolute paths. The default Claude Code scope is local to this project.

   ```bash
   mkdir -p reports audit_log
   claude mcp add itam -- docker run --rm -i \
     --env-file "$PWD/.env" -e MCP_TRANSPORT=stdio -e ITAM_ALLOW_WRITES=false \
     -v "$PWD/reports:/app/reports" -v "$PWD/audit_log:/app/audit_log" itam-dex-mcp
   claude mcp list
   ```

4. **Verify the connection and the login separately.** Look for `itam` as connected. Start Claude Code in this checkout and ask it to **run `itam_check_permissions` and show the read-access results**. An `allowed` result confirms a successful read from ITAM. A `denied` result identifies a permission restriction. If every result is unverified, check the API address, credentials and network before relying on the connection. Then try “Give me an ITAM assets overview.”

5. **Optional: hide usernames from the AI.** Turn this on if the AI should not see real usernames, full names or emails. Add the two settings to `.env`; the key is generated for you:

   ```bash
   printf 'MCP_HIDE_USERNAMES=1\nMCP_HIDE_USERNAMES_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
   ```

   Keep a copy of the key in a password manager: it keeps each person on the same code (like `user-7f3a09bc`) between runs, and you need it to turn codes back into names later. Start a new Claude Code session so the container restarts with the new settings, then ask for a few users: you should see codes, not names. See [Hiding usernames from the AI](docs/hide-usernames.md) for what is hidden, reports, and the reveal script.

### Every way to set it up

| You want | Do this |
|---|---|
| **Just try it, read-only (above)** | The Quick Start command. Writes are off, and the account can be read-only. |
| **Use an access token** | Set `ITAMDEX_TOKEN` in `.env` (a token from `POST /token`; it expires). |
| **Point at your ITAM address (required)** | Set `ITAMDEX_BASE_URL=https://host/api/v2` in `.env` (Quick start step 2). Use `https://`: an `http://` address would send the login in clear. |
| **Allow changes** | Change the Docker argument in the client configuration to `-e ITAM_ALLOW_WRITES=true`. Every write supports an optional dry run. High and critical writes require a confirm token by default. See [Write safety](#write-safety). |
| **From source, no Docker** | [Install](#install), Option A, then set the ITAM credentials in the launching environment or your MCP client's `env` block. |
| **Several people, shared server** | Run it as a service in HTTP mode: a Docker container on your own host ([Docker hosted on another machine](docs/fly-deploy.md#docker-hosted-on-another-machine)) or [Fly.io](#run-it-remotely-on-flyio). Each person gets their own revocable token, and remote callers are read-only unless the operator allows writes. |
| **Every other setting** | The [Environment variables](#environment-variables) table. |

### Start the admin page

The admin page is a small page that runs on **your own computer**, never on the server. It adds and revokes people and their tokens, replaces the
ITAM/DEX login, and (on Fly) manages tool lists, limits and report retention. It needs Node.js and a clone of this repository, but no `npm install`
and no build. The server it manages must run in HTTP mode with `MCP_ADMIN_TOKEN` set (32 or more random characters).

**New local Docker server.** After building the image above, generate a random admin token of at least 32 characters in your password manager. Keep it there: the server uses the same token to decrypt its saved ITAM login after a restart. Run the following in Bash or zsh, pasting the token when prompted. This starts a separate HTTP container and keeps its data in a named Docker volume.

```bash
printf 'Admin token (input hidden): '
read -rs MCP_ADMIN_TOKEN && export MCP_ADMIN_TOKEN
printf '\n'
docker run -d --name itam-http -p 127.0.0.1:8080:8080 \
  -e MCP_TRANSPORT=http -e MCP_ADMIN_TOKEN -e MCP_CREDENTIAL_STORE=1 \
  -e ITAMDEX_BASE_URL=https://<your-itam-host>/api/v2 \
  -e MCP_PUBLIC_URL=http://127.0.0.1:8080 -e MCP_WRITE_AUDIT_DIR=/app/reports/audit_log \
  -v itam-reports:/app/reports itam-dex-mcp
curl --fail http://127.0.0.1:8080/healthz
MCP_SERVER_URL=http://127.0.0.1:8080 node scripts/admin-ui.mjs
```

Enter the terminal PIN in the browser. Under **ITAM/DEX login**, enter the read-only login and click **Save login**. After the save succeeds, run `docker restart itam-http` in a second terminal to apply it. Under **People**, create a personal token for your MCP client. Connect the client to `http://127.0.0.1:8080/mcp` with that token, then run the permission check above. The admin page and the MCP client use different tokens.

**What you will see** (a demo server with the made-up people alice, bob, carol and dave; yours will list your own people):

![The admin page asks for the 6-digit PIN printed in the terminal](docs/images/admin-01-pin.png)

After the PIN, the page shows who can reach the server. Creating a person shows their token once, with ready-made connect commands:

![People and Connect details on the admin page](docs/images/admin-03-people-connect.png)

The ITAM/DEX login card saves the shared read-only login on the server (encrypted, write-only), and Server settings shows what the server is running:

![The ITAM/DEX login card](docs/images/admin-04-itam-login.png)

![Server settings, read only](docs/images/admin-05-server-settings.png)

The whole page: [`docs/images/admin-02-overview.png`](docs/images/admin-02-overview.png).

**Existing HTTP server.** Skip the container creation. Export the server's existing `MCP_ADMIN_TOKEN` in your terminal as above, then run **one** launcher command from the checkout:

- Local Docker: `MCP_SERVER_URL=http://127.0.0.1:8080 node scripts/admin-ui.mjs`
- Remote Docker: `MCP_SERVER_URL=https://mcp.example.com node scripts/admin-ui.mjs` (replace the hostname).
- Fly: `FLY_APP=your-existing-app node scripts/admin-ui.mjs` (use your app name and log in with the Fly CLI).

The terminal prints a one-time link and a 6-digit PIN. Open the link, enter the PIN (three wrong tries burn the link), and manage the server from
the page. Add `--no-open` to only print the link. The page listens on `127.0.0.1` only and exits after `ADMIN_UI_IDLE_MINUTES` (default 30) idle
minutes. The page's **Idle timeout** card (1 to 240) saves a choice in `reports/fly-admin-settings.json`, and that saved choice wins over the variable. To let it save the ITAM/DEX login on a Docker server, start that container with `MCP_CREDENTIAL_STORE=1` too. Details:
[`docs/fly-deploy.md`](docs/fly-deploy.md).

---

## Run it remotely on Fly.io

The server can run as a bearer-token-protected remote service, so several people can connect from Claude Code, Claude Desktop, Codex or any client
that supports remote MCP. One command sets everything up (it needs a Fly account and a read-only ITAM/DEX login):

```bash
scripts/fly-setup.sh --app <your-unique-app-name>          # macOS / Linux
.\scripts\fly-setup.ps1 -App <your-unique-app-name>        # Windows PowerShell
```

See [`docs/fly-deploy.md`](docs/fly-deploy.md) (one-command, manual, GitHub Actions and Docker paths), [`docs/operations.md`](docs/operations.md) for day-to-day
tasks (backups, rotation, leaks, updating) and [`docs/fly-connect.md`](docs/fly-connect.md) (client setup for every platform).

Remote callers are **read-only** unless the operator also sets `MCP_HTTP_ALLOW_WRITES=true`. Tokens are per person and revocable. Requests are rate
limited and wrong bearer attempts are throttled (limits: [Rate limits](#rate-limits-and-error-behavior)), and `GET /healthz` is the unauthenticated
health check. To manage people, tool lists and limits from a browser, run the [admin page](#start-the-admin-page); it asks for a terminal PIN before the page opens.

---

## Install

### Option A: from source (recommended)

```bash
git clone https://github.com/hov172/itam-dex-mcp
cd itam-dex-mcp
cp .env.example .env && chmod 600 .env
npm install
npm run build
```

### Option B: Docker container

```bash
git clone https://github.com/hov172/itam-dex-mcp
cd itam-dex-mcp
cp .env.example .env && chmod 600 .env
docker build -t itam-dex-mcp .
```

Edit `.env` and set your login before running the container, then:

```bash
docker run --rm -i --env-file .env -v "$PWD/reports:/app/reports" -v "$PWD/audit_log:/app/audit_log" itam-dex-mcp
```

> The package is not published to npm, so `npm install -g itam-dex-mcp` will not work. Install from source or Docker.
>
> **Linux:** the server runs as the unprivileged `node` user (uid 1000). If a folder you mount at `/app/reports` or `/app/audit_log` is owned by
> someone else, writes fail with permission errors; add `--user "$(id -u):$(id -g)"` to `docker run`, or `chown` the folder. Docker Desktop on macOS and Windows does not need this.

To bake the version into the image label for `docker inspect`:

```bash
V=$(node -p "require('./package.json').version")
docker build --build-arg VERSION=$V -t itam-dex-mcp:$V .
```

The `VERSION` build argument defaults to `dev` when omitted. Use `-i` so the MCP server can stay attached to stdio.

### Upgrading

Source install: `git pull --ff-only`, then `npm install` and `npm run build`. Docker: `docker build --build-arg VERSION=<new> -t itam-dex-mcp:<new> -t itam-dex-mcp:latest .`,
then point your client config at the new tag and restart the client. Fly: `fly deploy -a <your-app> --ha=false`.

## Connect a client

All clients use the same `itam` MCP server over stdio; only the config location differs. Ready-made files are in [`examples/`](examples/).

### Claude Desktop

Open `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `%APPDATA%\Claude\claude_desktop_config.json` (Windows), and add:

```json
{
  "mcpServers": {
    "itam": {
      "command": "node",
      "args": ["/absolute/path/to/itam-dex-mcp/dist/index.js"],
      "env": {
        "ITAMDEX_BASE_URL": "https://<your-itam-host>/api/v2",
        "ITAMDEX_USERNAME": "your-readonly-username",
        "ITAMDEX_PASSWORD": "your-password"
      }
    }
  }
}
```

Replace `<your-itam-host>` with your ITAM/DEX server's address. Fully quit and restart Claude Desktop. For Docker, use [`examples/claude-desktop-docker.json`](examples/claude-desktop-docker.json); for writes,
[`examples/claude-desktop-with-writes.json`](examples/claude-desktop-with-writes.json). To use a hosted server instead, see
[`docs/fly-connect.md`](docs/fly-connect.md).

### Claude Code

```bash
claude mcp add itam \
  -e ITAMDEX_BASE_URL=https://<your-itam-host>/api/v2 \
  -e ITAMDEX_USERNAME=your-readonly-username -e ITAMDEX_PASSWORD=your-password \
  -- node /absolute/path/to/itam-dex-mcp/dist/index.js
claude mcp list
```

See [`examples/claude-code-add.sh`](examples/claude-code-add.sh).

### Codex CLI

Add to `~/.codex/config.toml` (also in [`examples/codex.toml`](examples/codex.toml)):

```toml
[mcp_servers.itam]
command = "node"
args = ["/absolute/path/to/itam-dex-mcp/dist/index.js"]

[mcp_servers.itam.env]
ITAMDEX_BASE_URL = "https://<your-itam-host>/api/v2"
ITAMDEX_USERNAME = "your-readonly-username"
ITAMDEX_PASSWORD = "your-password"
```

---

## Tools

A tool description starts with the operation and its route (for example `List Computers (GET /computer/items)`); write tools begin with `WRITE` and end with `[risk tier: ...]`. Full catalog: [`docs/tools.md`](docs/tools.md); every tool name is in [`docs/tool-names.md`](docs/tool-names.md).

- **Look things up:** `itam_list_computers`, `itam_get_computer`, `itam_list_users`, `itam_list_products`, `itam_list_purchases`, `itam_list_policies`,
  `itam_list_devices` and the rest of the generated `itam_*` tools (172 of the 186 come straight from the ITAM/DEX API).
- **Ask SQL:** `itam_query` runs one read-only `SELECT` and returns rows as objects. `itam_list_sql_tables` and `itam_get_sql_table_schema` show what
  exists. Only `SELECT` and catalog calls are accepted, and the statement that is checked is the statement that is sent.
- **Audits:** `itam_software_audit`, `itam_license_compliance`, `itam_assets_overview`, `itam_user_connections`, `itam_list_divisions`, and
  `generate_itam_audit_report` (Markdown, CSV, Word and PDF).
- **Saved reports:** `itam_report_catalog`, `itam_report_data`, `itam_report_options`, `itam_check_report`, `export_itam_report`, and
  `itam_build_custom_report` to plan a new one (`itam_create_custom_report` saves it, as a gated write).
- **Permissions:** `itam_check_permissions` shows what the login can read. Tools the login cannot use are hidden.

There are no MCP resources or prompts. To expose only some tools, set `ITAM_TOOL_ALLOWLIST` or `ITAM_TOOL_DENYLIST` (names or `*` globs; they apply to everyone). Examples and starter sets are in [Choosing which tools to expose](docs/tools.md#choosing-which-tools-to-expose).

## Write safety

Writes need `ITAM_ALLOW_WRITES=true`. Then every write goes through the same gate:

1. **`dry_run: true`** returns a plan (method, URL, the right it needs) and changes nothing.
2. **High and critical** writes (every delete, `/action*`, queued commands, remediation scripts) are only planned on the first call and return a
   single-use `confirm_token`, bound to the arguments and to the person who asked. Run the tool again with the same arguments plus the token.
3. **Every attempt** is written to the audit log (`audit_log/`), with secrets removed, and names the remote caller. If the log cannot be written, high
   and critical writes are refused instead of running unrecorded.

`POST` and `PATCH` are sent once and never retried after a timeout or a 5xx, so a retry cannot apply a change twice. The confirm token goes back to the
same model, so it is not proof that a person approved: keep your client's per-call approval prompt on for write tools. Details:
[`docs/write-safety.md`](docs/write-safety.md).

## Environment variables

The server reads only real environment variables. [`.env.example`](.env.example) lists them all with a comment above each.

| Variable | Default | Meaning |
|---|---|---|
| `ITAMDEX_TOKEN` or `ITAMDEX_USERNAME` + `ITAMDEX_PASSWORD` | none | Required for ITAM access. An HTTP server with saved credentials enabled and an admin token can start before a login is configured. A token wins if both are set. |
| `ITAMDEX_BASE_URL` | placeholder `https://itam.example.edu/api/v2`: **you must set this** | The API address of your ITAM/DEX instance. |
| `ITAMDEX_MAX_CONCURRENCY` | `4` | Most requests in flight at once on one login. ITAM answers `419` when it is overloaded; those reads are retried. |
| `ITAMDEX_TIMEOUT_MS` | `30000` | Per-request timeout. |
| `ITAMDEX_MAX_RETRIES` | `3` | Retries on `429`, and on `5xx` or timeouts for `GET`, `HEAD`, `PUT` and `DELETE`. |
| `ITAM_ALLOW_WRITES` | unset | `true` turns the 97 write tools on. |
| `ITAM_CONFIRM_MODE` | `on` | `off` lets high and critical writes run without a confirm token. Leave it on. |
| `ITAM_CONFIRM_TTL_SECONDS` | `120` | How long a confirm token lasts (at most 600). |
| `ITAM_TOOL_ALLOWLIST`, `ITAM_TOOL_DENYLIST` | all tools | Comma-separated names or `*` globs that trim the tool list. |
| `MCP_WRITE_AUDIT_DIR` | `audit_log/` | Where the write audit log goes. |
| `MCP_TRANSPORT` | `stdio` | `http` for a remote server. |
| `PORT` | `8080` | HTTP port. |
| `MCP_HTTP_TOKEN` | none | One shared bearer token for HTTP mode (32+ characters). |
| `MCP_HTTP_TOKENS` | none | `name:token,name:token` per-person tokens. Copied into the account store once, with `MCP_ADOPT_TOKENS=1`. |
| `MCP_ADOPT_TOKENS` | unset | `1` on the first start to copy `MCP_HTTP_TOKENS` into the account store; then unset both. |
| `MCP_ADMIN_TOKEN` | none | 32+ characters. Enables server-side people (`/admin/accounts`), `/admin/settings` and the admin page's server mode. |
| `MCP_ACCOUNTS_FILE` | `reports/.accounts.json` | Where the people list is kept. If it sits inside `reports/`, the report tools hide it under whatever name you give it. |
| `MCP_CREDENTIAL_STORE` | unset | `1` lets the admin page (by server address) save the ITAM login, encrypted. HTTP mode, needs `MCP_ADMIN_TOKEN`. Meant for Docker, not Fly. |
| `MCP_CREDENTIALS_FILE` | `reports/.credentials.enc` | Where the saved login is kept. |
| `MCP_HTTP_ALLOW_WRITES` | unset | `true` lets remote callers use write tools (also needs `ITAM_ALLOW_WRITES`). |
| `MCP_HTTP_RATE_LIMIT` | `120` | Requests per minute per token, `0` = off. |
| `MCP_HTTP_AUTH_FAIL_LIMIT` | `10` | Wrong-token attempts per minute per address, `0` = off. |
| `MCP_HIDE_USERNAMES` | unset | `1` hides usernames from the AI: user fields become codes like `user-7f3a09bc`. See [`docs/hide-usernames.md`](docs/hide-usernames.md). |
| `MCP_HIDE_USERNAMES_KEY` | random per start | Any long random string the codes are built from. Set it so the same person keeps the same code after a restart. |
| `MCP_HIDE_USERNAMES_FILES` | off | `1` also writes codes, not names, in the username and full-name columns of report files the server builds; PDF and Word copies are removed. Needs `MCP_HIDE_USERNAMES`. See [`docs/hide-usernames.md`](docs/hide-usernames.md). |
| `MCP_REPORTS_DIR` | `reports/` | Where the report tools write. On Fly it is the volume. |
| `MCP_REPORTS_MAX_AGE_DAYS` | `0` (off) | Delete report run folders older than this many days. |
| `MCP_REPORTS_KEEP_LATEST` | `3` | Always keep this many newest runs of each kind. |
| `MCP_REPORTS_MIN_FREE_MB` | `100` | Reserved threshold in MB. The report handlers do not currently enforce it. |
| `MCP_ARCHIVE_MAX_MB` | `100` | Skip the `.tar.gz` archive for folders larger than this. |
| `MCP_DOWNLOAD_TTL_SECONDS` | `900` | Signed download link lifetime (60 to 3600). |
| `MCP_PUBLIC_URL` | `https://<app>.fly.dev` on Fly | Base URL used in download links. |
| `FLY_APP_NAME` | set by Fly | Used to build the default public URL. |

Host-side admin page and Fly script settings: `FLY_APP`, `MCP_SERVER_URL`, `MCP_ADMIN_TOKEN`, `ADMIN_UI_PORT` (default 47300),
`ADMIN_UI_IDLE_MINUTES` (default 30), `FLY_BIN`, `FLY_ORG` and `FLY_REGION` (setup defaults), `FLY_USERS_FILE`, `FLY_USERS_LEGACY`, `FLY_TOOL_LISTS_FILE`, `FLY_LIMITS_FILE`, `FLY_RETENTION_FILE`,
`FLY_ADMIN_SETTINGS_FILE`. See [`docs/fly-deploy.md`](docs/fly-deploy.md). `ITAM_TEST_MODE` is internal to the tests: leave it unset.

## Security

Short version; the full threat model is in [`SECURITY.md`](SECURITY.md).

- The ITAM/DEX login is never sent to the model, only tool results. Use a dedicated read-only account and rotate it if it leaks.
- Remote (HTTP) mode: give everyone their own token (server-side accounts with `MCP_ADMIN_TOKEN`), keep `MCP_HTTP_ALLOW_WRITES` off for shared use, and
  put TLS in front (Fly does; a Docker host needs a proxy). All remote callers share one ITAM login, so a token holder can read everything it can.
- Reports are confined to `reports/`. The people list, saved credentials and audit folder are never listed, linked or archived. Download links are
  signed, bound to one file and expire (15 minutes by default).
- Tool results include text written by other people (computer and user names, report text), which can try to steer the model. The write gate and your
  client's approval prompt are the barriers; see [`docs/write-safety.md`](docs/write-safety.md#what-the-gate-does-not-stop).
- **Hiding usernames from Claude.** Set `MCP_HIDE_USERNAMES=1` (on Fly: `fly secrets set MCP_HIDE_USERNAMES=1`, or the admin page's **Hide usernames from Claude** card) and every tool result is filtered before it leaves the server. User fields (`UserName`, `FullName`, `PrimaryEmail`, `user`, `owner` and similar) become stable codes such as `user-7f3a09bc`, and nothing else is changed: computer names, report text and other fields stay as they are. Codes in your later requests are turned back into the real name, so lookups and writes still work. Example: a computer row `{ "name": "jsmith-macbook", "user": "jsmith" }` reaches Claude as `{ "name": "jsmith-macbook", "user": "user-7f3a09bc" }`. Report files on disk keep the real names. Limits: a username in free text or in an unusual column (an SQL alias) is not caught, and anything you type into the chat has already gone to Anthropic. Set `MCP_HIDE_USERNAMES_KEY` to keep the codes the same across restarts, and use `scripts/reveal-usernames.mjs` on your own computer to turn codes back into names. Full guide: [`docs/hide-usernames.md`](docs/hide-usernames.md).
- Never commit tokens, `reports/`, or `.env`.

## Rate limits and error behavior

- **HTTP mode:** 120 requests a minute per token (`MCP_HTTP_RATE_LIMIT`), 10 wrong-token attempts a minute per address plus a global budget of ten times
  that (`MCP_HTTP_AUTH_FAIL_LIMIT`), 25 sessions in total and 8 per token, 30 idle minutes per session, 4 MiB request bodies. Over a limit the answer is
  `429` (or `503` for sessions, `413` for bodies) with `Retry-After` where it applies. A valid token is never throttled by other people's failures.
- **To ITAM/DEX:** at most 4 requests in flight (`ITAMDEX_MAX_CONCURRENCY`). ITAM's `419` and a `429` are retried with a short backoff for reads (a `429` for every
  method); `Retry-After` is honoured up to 30 seconds (a longer cooldown is returned at once, not retried early). A `5xx`, timeout or network error is retried for `GET`, `HEAD`, `PUT` and `DELETE`, never for `POST` or `PATCH`.
- **Errors** are returned to the model as tool errors with the status and the first part of ITAM's answer.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `Fatal: Set ITAMDEX_TOKEN, or ITAMDEX_USERNAME and ITAMDEX_PASSWORD` at start | No ITAM login reached the server. In Docker, forward the variables (`-e ITAMDEX_USERNAME -e ITAMDEX_PASSWORD`) or use `--env-file`. |
| Few or no tools appear | The login may not read those tables. Run `itam_check_permissions`; hidden tools are listed with the reason. Also check `ITAM_TOOL_ALLOWLIST` and `ITAM_TOOL_DENYLIST`. |
| `ITAM/DEX answered HTTP 419 even after retries` | ITAM is throttling the login. Lower `ITAMDEX_MAX_CONCURRENCY`, or check the username and password. |
| `401` or `403` from a tool | The login is wrong or lacks the right. Check it in ITAM. |
| Write tools are refused ("Write actions are disabled") | Set `ITAM_ALLOW_WRITES=true`. Over HTTP also `MCP_HTTP_ALLOW_WRITES=true`. |
| A write returns a plan with `confirm_token` and did nothing | By design for high and critical writes. Show the plan to the person, then repeat the call with the same arguments and the token (it lasts 120 seconds). |
| `Token "default" must be at least 32 characters` | `MCP_HTTP_TOKEN` is missing or too short in HTTP mode. |
| Report files are missing after a Docker run | Mount the folder: `-v "$PWD/reports:/app/reports"`. |
| Word or PDF output is skipped | Install `pandoc` and WeasyPrint, or use the Docker image. Markdown and CSV always work. |
| More: Fly, accounts, admin page | [`docs/fly-deploy.md`](docs/fly-deploy.md#troubleshooting) and [`docs/fly-connect.md`](docs/fly-connect.md#troubleshooting). |

## Not included

`get_itam_mdm_drift`, `generate_itam_drift_report` and `itam_stale_cleanup_plan` compare ITAM with an MDM and need an MDM key, so they are not included. The admin page and the Fly setup scripts are here (see [Start the admin page](#start-the-admin-page) and
[Run it remotely on Fly.io](#run-it-remotely-on-flyio)). Per-person ITAM logins (each person using their own ITAM rights) are not built: all token holders share one login.

## Development

```bash
npm test            # tsc, then the node test suite
npm run dev         # run src/index.ts with tsx, no build
```

`src/integrations/itamdexRoutes.ts` is generated from the vendor OpenAPI file: `node scripts/gen-itamdex-routes.mjs /path/to/ksp-api.json`.
See [CONTRIBUTING.md](CONTRIBUTING.md) and [`docs/`](docs/README.md).

## License

MIT. See [LICENSE](LICENSE).
