# Write safety

Every one of the 97 write tools is risk-tiered, can be previewed with `dry_run`, is audit-logged, and (for the dangerous
tiers) cannot run in a single call. It exists so that an AI client, or a confused person, can never delete or queue
anything in ITAM without an explicit second step.

## Every gate, in order

| Gate | Set by | Effect |
|---|---|---|
| `ITAM_ALLOW_WRITES` | environment | Unset: every write is refused ("Write actions are disabled"). |
| `MCP_HTTP_ALLOW_WRITES` | HTTP operator | Remote callers are read-only unless `true`: write tools are hidden and refused. |
| `ITAM_TOOL_ALLOWLIST` / `ITAM_TOOL_DENYLIST` | environment | A tool outside the lists is hidden from `tools/list` and refused. |
| ITAM account rights or token scope | upstream | ITAM answers 403 when the right is missing. |
| `dry_run: true` | caller | Returns the plan only; no ITAM call. |
| Tier high or critical, with `ITAM_CONFIRM_MODE` on | environment + caller | A plan first, then a single-use confirm token. |
| Audit log writable (`MCP_WRITE_AUDIT_DIR`) | environment | If the log cannot be written, high and critical writes are refused. |

With `ITAM_ALLOW_WRITES` unset (the default) none of the rest activates: every write tool refuses to run.

## Risk tiers

Each write tool carries one tier, taken from the ITAM route table when the server starts, and shown as a
`[risk tier: X]` suffix on its description.

| Tier | Count | Meaning | Confirm token? | Examples |
|---|---|---|---|---|
| `medium` | 48 | Creates and edits. Reversible with another call. | No | `itam_create_computer`, `itam_modify_policy`, `itam_add_policy_products` |
| `high` | 45 | Every `DELETE`, the action tools, remediation script changes other than upload, and `itam_create_custom_report`. | **Yes** | `itam_delete_computer`, `itam_replace_action`, `itam_create_custom_report` |
| `critical` | 4 | Runs something on client computers. | **Yes** | `itam_queue_command_on_a_computer`, `itam_queue_command_on_several_computers`, `itam_change_queued_command`, `itam_upload_remediation_script` |

There is no `low` tier here. The `critical` writes also carry the MCP `destructiveHint` annotation, which clients may use
to show their own prompt.

## The two-step confirm flow (high and critical)

With writes enabled and confirm mode on (the default), the first call to a high or critical tool does not execute. It
returns a plan with `write_gate: "confirmation_required"`, the tool, tier and arguments, what would run, `executed: false`,
a `confirm_token` and its `expires_at`. Calling the tool again with the **identical arguments** plus `confirm_token`
executes it.

- **Single-use.** A token is deleted the moment it is redeemed.
- **Bound to the exact arguments.** The token wraps a SHA-256 hash of the tool name and the canonicalised arguments (key
  order does not matter; `confirm_token` and `dry_run` are left out). Change any argument and it is rejected.
- **Expiring.** 120 seconds by default (`ITAM_CONFIRM_TTL_SECONDS`), at most 600. A malformed value falls back to 120 with a
  warning on stderr.
- **Per account.** Over HTTP a token can be redeemed only by the person who asked for the plan.
- **In memory.** A restart clears tokens; the only consequence is asking for a fresh plan.
- A rejected token (unknown, expired, wrong arguments, wrong person) returns a clear error and is logged as `blocked`.

When the call executes, the reply is the raw ITAM result. There is no `executed: true` wrapper: the absence of a
`write_gate` field is what shows the write ran.

## What the gate does not stop

The confirm token goes back to the same model that asked for it, so the gate proves a plan was shown and the same arguments
were repeated, not that a person clicked anything. Text injected through a computer name, a user name or a report could try to
steer a model through both steps. What holds is `ITAM_ALLOW_WRITES` (off by default), `MCP_HTTP_ALLOW_WRITES` (off by default
for remote callers), the tool lists, a read-only ITAM account, and your client's own per-call approval prompt. Keep that prompt on for write tools.

## `dry_run`

Every write tool, any tier, accepts `dry_run: true` and returns the plan (`write_gate: "dry_run"`: method, URL and the right it
needs) without calling ITAM. Dry runs never need or consume a token and are logged as phase `dry_run`.

## Audit log

Every write invocation is appended to a daily JSONL file, `audit-YYYYMMDD.jsonl`, under `MCP_WRITE_AUDIT_DIR` (default
`audit_log/`; on Fly it is `/app/reports/audit_log`, on the volume).

| Field | Meaning |
|---|---|
| `phase` | `plan`, `dry_run`, `execute` or `blocked` |
| `outcome` | `success`, `error` or `blocked` |
| `tool`, `tier`, `ts`, `event_id` | what, how risky, when, unique id |
| `args` | redacted: keys containing pin, password, passcode, secret, token, key, cookie or auth become `[REDACTED]`, at every depth |
| `args_hash`, `token_id` | tie a plan to its execution |
| `caller` | the person (token name) who made the remote call; absent for local (stdio) use |
| `http_status`, `error`, `duration_ms` | execute-path details |

A high or critical plan is refused when the log cannot be written, so the write cannot start. With
`ITAM_CONFIRM_MODE=off`, or if the log fails after the plan, the write still runs and only a warning on stderr records the
failed log write. Redaction is by key name only: a secret inside a text value (a script's contents, for example) is not masked.

The log is never pruned automatically. No tool serves it, and the report file tools hide the audit folder. Read it on the
machine: `fly ssh console -a <app> -C "tail -n 50 /app/reports/audit_log/audit-$(date +%Y%m%d).jsonl"`, or in Docker, from the
mounted `audit_log/` folder.

**Docker:** the default folder is inside the `--rm` container. Mount it to keep the trail:
`-v "$PWD/audit_log:/app/audit_log"`. The image pre-creates it for the unprivileged user.

## Settings

| Variable | Default | Notes |
|---|---|---|
| `ITAM_ALLOW_WRITES` | unset | Master switch. |
| `ITAM_CONFIRM_MODE` | `on` | `off` runs high and critical writes without a token (not recommended). Logged at startup. |
| `ITAM_CONFIRM_TTL_SECONDS` | `120` | Token lifetime, at most 600. |
| `MCP_WRITE_AUDIT_DIR` | `audit_log/` | JSONL destination. |
| `MCP_HTTP_ALLOW_WRITES` | unset | HTTP only: remote callers stay read-only unless `true`. |

## Things worth knowing

- A read-only ITAM account is an independent second lock: ITAM answers 403 to every write even when the server-side gate
  approves. Running with a read-only account and `ITAM_ALLOW_WRITES=true` is a safe way to try the gate end to end.
- `POST` and `PATCH` are never retried after a timeout or a 5xx (see [`itamdex.md`](itamdex.md#retries-and-419)).
- Writes that only create report files (`export_itam_report`, `generate_itam_audit_report`) change nothing in ITAM and are
  not gated.
