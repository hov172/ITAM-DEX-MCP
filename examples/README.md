# Examples

Sample MCP client configurations for itam-dex-mcp.

| File | Purpose |
|------|---------|
| [`claude-desktop.json`](claude-desktop.json) | Drop-in `mcpServers` block for Claude Desktop. Read-only by default. |
| [`claude-desktop-with-writes.json`](claude-desktop-with-writes.json) | The same with `ITAM_ALLOW_WRITES=true` and the write-safety settings (`ITAM_CONFIRM_MODE`, `ITAM_CONFIRM_TTL_SECONDS`, `MCP_WRITE_AUDIT_DIR`). High and critical writes need a confirm token; every write is audit-logged. Docker users: also mount `audit_log/`, or the audit trail vanishes with the `--rm` container. |
| [`claude-desktop-docker.json`](claude-desktop-docker.json) | Claude Desktop running the Docker image with writes off; flip one flag to enable them. |
| [`claude-code-add.sh`](claude-code-add.sh) | One-line `claude mcp add` invocation. |
| [`codex.toml`](codex.toml) | Codex CLI MCP server configuration. |
| [`docker-run.sh`](docker-run.sh) | `docker run` with a version-tagged build. |
| [`fly-deploy.workflow.yml`](fly-deploy.workflow.yml) | An example GitHub Actions workflow that deploys to Fly.io (not active; copy it into your fork). |

All examples assume:

- You know your own ITAM/DEX API address (`ITAMDEX_BASE_URL`, for example `https://itam.example.edu/api/v2`). It is required: the built-in value is a placeholder. The Docker examples read it from `.env` (copy `.env.example`).
- You have an ITAM/DEX login (a username and password, or an access token). Use a **read-only** account unless you need writes.
- You replace the placeholder address, credentials and the `/absolute/path/to/` paths before using them.
- The entry point is `dist/index.js` after `npm run build`. The package is not published to npm, so there is no globally installable `itam-dex-mcp`.

Remote (HTTP) clients are covered in [`../docs/fly-connect.md`](../docs/fly-connect.md).
