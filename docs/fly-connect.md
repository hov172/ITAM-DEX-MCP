# Connect to a hosted itam-dex-mcp server

For someone who has been given access to an itam-dex-mcp server (on Fly.io, or any host that runs it in HTTP mode).
You do **not** need Fly.io, Docker, or an ITAM/DEX login. You only need two things from the server owner:

| You need | Looks like |
|---|---|
| **URL** | `https://<app>.fly.dev/mcp` |
| **Token** | a 64-character string |

> **Treat the token like a password.** It lets you read live ITAM data (computers, users, purchases, licenses). Do not
> paste it into chats, tickets, or git. The owner should send it through a password manager or another secure channel.

## For the owner: giving someone access

1. Send the URL and the person's own token securely (not by plain email or chat).
2. Several people can be connected at once, each in their own session. Give everyone their own token (add people on the admin
   page, see [fly-deploy.md](./fly-deploy.md#server-side-accounts)) so each can be revoked separately.
3. To revoke one person, delete them on the admin page (or `DELETE /admin/accounts/<name>`); their open sessions end at once.
   To revoke the shared token, `fly secrets unset -a <app> MCP_HTTP_TOKEN`.

## 1. Check you can reach it

```bash
curl https://<app>.fly.dev/healthz        # -> ok
```

The first request after a quiet period can take several seconds while the server wakes. Then check your token works:

```bash
curl -s -X POST https://<app>.fly.dev/mcp \
  -H "authorization: Bearer <TOKEN>" \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}'
```

You should see `"serverInfo":{"name":"itam-dex-mcp"...}`. A `401 unauthorized` means the token is wrong (repeated wrong
attempts from one address get `429`).

On **Windows**, use PowerShell (not `cmd.exe`):

```powershell
$URL = "https://<app>.fly.dev"
$TOKEN = "<TOKEN>"

Invoke-RestMethod "$URL/healthz"                      # -> ok

$body = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}'
(Invoke-WebRequest -Method Post -Uri "$URL/mcp" `
  -Headers @{ Authorization = "Bearer $TOKEN"; Accept = "application/json, text/event-stream" } `
  -ContentType "application/json" -Body $body).Content
```

A `401` shows up in PowerShell as a thrown error ("The remote server returned an error: (401) Unauthorized"), which also
means the token is wrong.

## 2. Add it to your client

> The connector name is only your own label. `itam-fly` is the suggested one; renaming it changes the tool prefix
> (`mcp__<name>__...`).

### Claude Code

```bash
claude mcp add --transport http itam-fly https://<app>.fly.dev/mcp \
  --header "Authorization: Bearer <TOKEN>"
```

- **Windows:** put the whole command on **one line** (the `\` line break above is bash only).
- Add `--scope user` to make it available in every project (the default is the current folder only).
- Start a **new** Claude Code session, run `/mcp`, and check `itam-fly` shows as connected.
- The token is stored in `~/.claude.json` (or the project's `.claude.json`). Do not commit or share that file, and paste
  the token from your password manager rather than typing it into your shell history.

### Claude Desktop

**Recommended: add it as a custom connector (no config file, no Node.js).** Claude Desktop supports a static bearer token
through the connector's "API key" sign-in method.

1. Go to **Customize > Connectors**.
2. Click **+ Add** > **Add custom connector**.
3. Enter the URL `https://<app>.fly.dev/mcp` and click **Continue**. Check the name Claude fills in.
4. Under **Sign-in method** choose **API key**. Paste your `<TOKEN>`, and set **Send as** to **Authorization: Bearer** (it adds
   the word `Bearer` for you, so paste only the token).
5. Click **Add**.
6. In a chat, use the **+** button (lower left) > **Connectors** and toggle the connector on, then ask "Give me an ITAM assets overview".

Things to know:

- Remote connectors are brokered by Anthropic's cloud, so the server must be reachable from the public internet over HTTPS on
  port 443. The Fly URL satisfies both. Your questions and the tool results pass through Anthropic as in any chat. A server
  that is only on your internal network cannot be used this way.
- Menu names can change between releases; if you do not see them, search Anthropic's "custom connectors" help article.

**Fallback: the `mcp-remote` bridge** (older Claude Desktop versions, or a local config). It needs Node.js. Keep the token in an
environment variable, because spaces inside `args` are mangled when Claude Desktop on Windows launches `npx`:

```json
{
  "mcpServers": {
    "itam-fly": {
      "command": "npx",
      "args": [
        "-y", "mcp-remote@<version you reviewed>",
        "https://<app>.fly.dev/mcp",
        "--header", "Authorization:${AUTH_HEADER}"
      ],
      "env": { "AUTH_HEADER": "Bearer <TOKEN>" }
    }
  }
}
```

There is no space after `Authorization:` in the arg; the space lives inside the env value.

| OS | Config file |
|---|---|
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | `%APPDATA%\Claude\claude_desktop_config.json` |
| Linux | No official Claude Desktop build. Use Claude Code, Codex, or another client. |

Open it from the app with **Settings > Developer > Edit Config**, then fully quit and restart Claude Desktop. If `npx` fails to
start on Windows, wrap it: `"command": "cmd", "args": ["/c", "npx", "-y", "mcp-remote", ...]`.

### Codex (CLI, IDE extension, desktop app)

Codex reads the token from an **environment variable**, so it is never written to its config file. The CLI, IDE extension and
desktop app share `~/.codex/config.toml`.

1. Set the variable where Codex is launched.

   macOS / Linux (add to `~/.zshrc` or `~/.bashrc` to keep it):

   ```bash
   export ITAM_FLY_TOKEN="<TOKEN>"
   ```

   Windows (PowerShell; the second line makes it permanent for *new* terminals):

   ```powershell
   $env:ITAM_FLY_TOKEN = "<TOKEN>"
   setx ITAM_FLY_TOKEN "<TOKEN>"
   ```

   Both keep the token in plain text. On macOS you can keep it in the keychain instead
   (`security add-generic-password -s itam-fly -a $USER -w`, then
   `export ITAM_FLY_TOKEN="$(security find-generic-password -s itam-fly -w)"`).

2. Add the server:

   ```bash
   codex mcp add itam-fly --url https://<app>.fly.dev/mcp --bearer-token-env-var ITAM_FLY_TOKEN
   ```

   This writes the following to `~/.codex/config.toml` (you can also paste it by hand):

   ```toml
   [mcp_servers.itam-fly]
   url = "https://<app>.fly.dev/mcp"
   bearer_token_env_var = "ITAM_FLY_TOKEN"
   ```

3. Check it: `codex mcp list` should show `itam-fly` with auth "Bearer token". Inside Codex, type `/mcp` to see its tools.

If you start the Codex desktop app from the Dock or Start menu, it may not see variables set in a shell profile. Launch it from
a terminal that has the variable, or set it system-wide. To remove: `codex mcp remove itam-fly`.

### Any other client that supports remote (Streamable HTTP) MCP

- **Transport:** Streamable HTTP
- **URL:** `https://<app>.fly.dev/mcp`
- **Header:** `Authorization: Bearer <TOKEN>`

Clients that only support stdio need the `mcp-remote` bridge shown above.

### Test with MCP Inspector

```bash
npx @modelcontextprotocol/inspector
```

Pick Streamable HTTP, enter the URL, add the `Authorization` header, connect, then **List Tools**.

## 3. Try it

Ask your assistant something that calls ITAM, for example:

- "Give me an ITAM assets overview."
- "Which computers has user jsmith been linked to?"
- "Run the software audit for the products that are over their license count."

If it answers with real data, you are connected. If a tool you expected is missing, ask it to run `itam_check_permissions`: tools
the server's ITAM login may not use are hidden.

## Getting report files

`export_itam_report` and `generate_itam_audit_report` work from every client above. Each returns summary fields and generated filenames, plus `download_links`: open one in a browser to save the file (Word, PDF, CSV and so on). Links work for
15 minutes by default and only for that file. Restarting the server invalidates existing links. If a link says it is invalid or expired, ask the assistant to run the report again for fresh links.

## If you see `user-…` instead of names

If the server owner turned on hiding usernames, people's names reach the assistant as codes such as `user-7f3a09bc`. The same person always has the same code, so the assistant can still count and compare ("`user-7f3a09bc` has three computers"), and a code you type back is turned into the real name before a tool runs. Reports you download from the server keep the real names. To turn codes in text the assistant wrote back into names, ask the owner, or use `scripts/reveal-usernames.mjs` (see [`hide-usernames.md`](hide-usernames.md)).

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `401 unauthorized` | Wrong, mistyped, or rotated token. Ask the owner for the current one. |
| `429 too many open sessions for this token` | One token may hold 8 open sessions; each client window or reconnect is one. Close unused clients and wait up to about 35 minutes for stale ones to expire, or ask the owner to re-create your account. A shared token counts as one person for this limit. |
| Connection times out the first time | The server was asleep. Retry after about 10 seconds. |
| `/mcp` shows failed | Check the URL ends in `/mcp` and the header is exactly `Authorization: Bearer <TOKEN>` (one space, no quotes inside the value). |
| `404 unknown or expired session`, or tools stop working after a while | Your session timed out (30 idle minutes) or the server restarted. Start a new client session. |
| `503 too many active sessions` | The server is at its 25-session limit. Try again shortly or tell the owner. |
| Tool calls return ITAM errors (401, 419) | A server-side ITAM login problem, or ITAM is throttling. Tell the owner; you cannot fix it from your side. |
| `429 too many requests` | You hit the per-token rate limit (default 120 a minute) or too many wrong-token attempts came from your address. Wait for the `Retry-After` seconds. |
| Write tools are missing or refused | By design: remote callers are read-only unless the owner enabled `MCP_HTTP_ALLOW_WRITES`, and the server's ITAM account is normally read-only too. |

## Stop using it

```bash
claude mcp remove itam-fly
```

For other clients, delete the server entry from their config. Tell the owner if you no longer need access so they can revoke your token.
