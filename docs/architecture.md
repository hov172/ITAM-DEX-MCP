# Architecture

A map of where things live. For behaviour, see the files linked from [`README.md`](README.md).

## Request flow

```
MCP client --stdio-----------------+
                                    +--> src/index.ts  (TOOLS, handleTool)
MCP client --HTTP /mcp--> src/httpTransport.ts --+          |
   (bearer token checked against                            +--> write gate  (src/safety/)
    src/accountStore.ts)                                    +--> ITAM/DEX    (src/integrations/itamdex.ts, src/http.ts)
                                                            +--> reports     (src/reportFiles.ts, writes under reports/)
```

## Modules

| Area | Where | Notes |
|---|---|---|
| Tool registry and dispatch | `src/index.ts` | `TOOLS` (186), `handleTool`, the tool allow and deny lists, the write gate wiring, startup. |
| Write gate | `src/safety/tiers.ts`, `confirm.ts`, `audit.ts` | Tiers, single-use confirm tokens (bound to the tool, the arguments and the person), and the JSONL audit log. See [`write-safety.md`](write-safety.md). |
| ITAM/DEX client | `src/integrations/itamdex.ts`, generated `itamdexRoutes.ts`, `src/http.ts` | One tool per route, the read-only SQL guard, permission awareness, retries. See [`itamdex.md`](itamdex.md). |
| Helper tools | `src/integrations/itamCross.ts`, `itamAudit.ts`, `itamReportOut.ts`, `src/itamAssets.ts`, `src/itamDrift.ts` | Reports, audits and the overview. `itamCross.ts` and `itamDrift.ts` also hold the MDM comparison code, which is unreachable here (those three tools are filtered out of `TOOLS`). |
| Report files | `src/reportFiles.ts` | Confines every path to `reports/`, hides the people list, saved credentials and audit folder, signs download links and applies retention. |
| HTTP mode | `src/httpTransport.ts` | `/mcp`, `/healthz`, `/dl/` and `/admin/*`, with rate limits, failed-sign-in throttling and session ownership. |
| People list | `src/accountStore.ts` | SHA-256 token hashes in `reports/.accounts.json`, with signed export and import. |
| Saved credentials | `src/credentialStore.ts`, `credentialPreload.ts`, `credentialCheck.ts` | Opt-in encrypted file `reports/.credentials.enc` that the admin page (by server address) fills. `credentialPreload.ts` is the first import of `index.ts`, so the saved login is in the environment before the ITAM client reads it. |
| Admin page | `scripts/admin-ui.mjs`, `scripts/admin-ui/` | A local page on `127.0.0.1` (PIN and one-time link). It uses the server's `/admin/*` endpoints when `MCP_ADMIN_TOKEN` is set, and local files plus the `fly` command otherwise. |
| Setup scripts | `scripts/fly-setup.sh`, `.ps1`, `fly-users.sh`, `.ps1` | One-command Fly setup, and the older token registry. |
| Hide usernames | `src/safety/hideUsernames.ts`, wrapped around the tool-call handler in `src/index.ts`; `scripts/reveal-usernames.mjs` | Replaces usernames in every tool result with stable codes (keyed hash) and nothing else (device names and other text are left as they are); turns codes in arguments back into names. The reveal script runs on the operator's computer. See [`hide-usernames.md`](hide-usernames.md). |

## Where state lives

| State | Location | Survives a restart? |
|---|---|---|
| Confirm tokens, sessions, signed-link key | memory | No |
| People list | `reports/.accounts.json` (on the Fly volume) | Yes |
| Saved credentials (opt-in) | `reports/.credentials.enc` (encrypted, on the volume) | Yes |
| Reports | `reports/` | Yes on the Fly volume |
| Write audit trail | `MCP_WRITE_AUDIT_DIR` (on Fly: `/app/reports/audit_log`) | Yes on Fly; in a local `--rm` container only if mounted |
