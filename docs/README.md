# Documentation index

| Doc | What it covers |
|-----|----------------|
| [`tools.md`](tools.md) | All 186 tools: how they are made, the 14 helper tools, API tools by group, annotations, risk tiers, and choosing which tools to expose (allow and deny lists, examples, starter sets) |
| [`tool-names.md`](tool-names.md) | Every tool name and whether it reads, writes or saves a file, for the allow and deny lists |
| [`write-safety.md`](write-safety.md) | Write-safety deep dive: risk tiers, `dry_run`, single-use confirm tokens, the JSONL audit log, settings, Docker persistence |
| [`itamdex.md`](itamdex.md) | The ITAM/DEX integration: setup, tools, permission awareness, retries and 419, write tiers, SQL guard, regenerating from the spec |
| [`fly-deploy.md`](fly-deploy.md) | Deploy on Fly.io or Docker: one-command script (bash and PowerShell), manual steps, GitHub Actions, the admin page, accounts, saved credentials, configuration reference |
| [`fly-connect.md`](fly-connect.md) | For someone connecting to a hosted server: Claude Code, Claude Desktop, Codex, other clients, troubleshooting |
| [`operations.md`](operations.md) | Checklist for the person running the deployment: backups, people and tokens, rotation, leaks, updating, taking it down |
| [`hide-usernames.md`](hide-usernames.md) | Keeping usernames away from the AI: `MCP_HIDE_USERNAMES`, the key, the admin page card, what is hidden (with before/after examples), reports, the reveal script, limits, troubleshooting |
| [`architecture.md`](architecture.md) | Where each part of the server lives and where its state is kept |

The top-level [README](../README.md) covers what the server does, quick start, the settings table and troubleshooting. Ready-to-use
client configs live in [`examples/`](../examples/).

## Terms used in these docs

- **Person**: one server account with its own bearer token (kept as a hash in `reports/.accounts.json`).
- **ITAM/DEX login**: the shared, ideally read-only, service credential the server uses to reach ITAM/DEX (a username and password, or an access token).
- **Admin page**: the local `scripts/admin-ui.mjs` page. Use this term, not "admin UI".
- **Admin token**: `MCP_ADMIN_TOKEN`, the secret that manages people on the server (and encrypts saved credentials).
- **Saved credentials**: the opt-in encrypted store (`MCP_CREDENTIAL_STORE=1`) that lets the admin page keep the ITAM/DEX login on a Docker server.
