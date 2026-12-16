# TeamDynamix ITAM/DEX

This server talks to the ITAM/DEX REST API v2, hosted by your own organization (for example
`https://itam.example.edu/api/v2`). It is a different API from the TeamDynamix platform (`/TDWebApi`, tickets and assets);
that one is not integrated.

## What ITAM/DEX is called (names you may know it by)

Many people still know this product by its older names. If your organization has run it for years, you probably call it one of these:

| Name | What it refers to |
|------|-------------------|
| **Sassafras KeyServer** | The original product from Sassafras Software: the license-metering and software-inventory server. |
| **KeyAccess** | The Sassafras client side (the agent and tools used to reach the KeyServer). |
| **K2** | The name many admins use for the Sassafras product line (KeyServer and its clients) as a whole. |
| **TeamDynamix ITAM/DEX** | The current name. [TeamDynamix acquired Sassafras on 23 April 2025](https://www.teamdynamix.com/media/teamdynamix-acquires-sassafras-software-asset-management/) and continues the product as ITAM/DEX. |

They are the same system. If your docs, wiki or login page say KeyServer, KeyAccess or K2, this server is for that instance. The REST API
v2 this project uses (`/api/v2`) is the API of that server, not the TeamDynamix platform API (`/TDWebApi`).

> Product names were checked against public sources up to the acquisition announcement. Exact boundaries between "K2", "KeyServer" and
> "KeyAccess" varied over the years and by customer. If your instance uses them differently, the API address is what matters.

Search terms that lead here: Sassafras, KeyServer, KeyAccess, K2, ITAM/DEX, TeamDynamix ITAM, DEX.

## What you need from ITAM/DEX before setup

Collect these three things first (your ITAM/DEX administrator can supply them):

| # | You need | Where it goes | How to check it |
|---|----------|---------------|-----------------|
| 1 | **The API address of your instance**, ending in `/api/v2` (for example `https://itam.example.edu/api/v2`). It is the host you already use to sign in to ITAM/DEX (formerly KeyServer / K2), plus `/api/v2`. | `ITAMDEX_BASE_URL` | `curl -s -o /dev/null -w "%{http_code}\n" https://<your-host>/api/v2/` should return an HTTP status (not a connection error). |
| 2 | **A dedicated, read-only login**: a username and password, or an access token. Do not use a personal admin account. | `ITAMDEX_USERNAME` and `ITAMDEX_PASSWORD`, or `ITAMDEX_TOKEN` | Run `itam_check_permissions` after the server starts (see the README quick start). |
| 3 | **Network reach**: the machine that runs this server must be able to open HTTPS to that host (VPN or allow-list if your instance is internal). A hosted server (Fly.io) can only reach an instance that is reachable from the internet. | n/a | The curl above, run from the machine that will host the server. |

Rights for a read-only login: `view` on the tables you want to ask about (for example `computer`, `device`, `product`, `purchase`, `user`, `policy`, `report`).
Tools the login cannot use are hidden, and `itam_check_permissions` lists what it can read. Keep write rights off until you need them
(see [`write-safety.md`](write-safety.md)).

**Getting a token (optional).** If your administrator prefers tokens over a password, a token is requested with `POST <base-url>/token` and
a body like `{"lifetime": 86400, "scope": ["table.computer.view"]}` (the scope example below shows the format). Tokens expire, so a password login is simpler
for a long-running server. The exact sign-in method for `/token` can differ by instance; confirm it with your administrator or your instance's API documentation.
The server never hands `/token` to the AI.

## Setup

| Variable | Purpose |
|----------|---------|
| `ITAMDEX_USERNAME`, `ITAMDEX_PASSWORD` | Basic auth. |
| `ITAMDEX_TOKEN` | Bearer JWT (from `POST /token`) instead of Basic. A token wins if both are set. |
| `ITAMDEX_BASE_URL` | The API address of your instance. **Set it:** the default, `https://itam.example.edu/api/v2`, is only a placeholder. Use `https://`: the server does not enforce it, and an `http://` URL would send the login in clear. |
| `ITAMDEX_TIMEOUT_MS` | Per-request timeout. Default `30000`. |
| `ITAMDEX_MAX_RETRIES` | Retries. Default `3`. |
| `ITAMDEX_MAX_CONCURRENCY` | Most requests in flight at once on one login. Default `4`. ITAM answers HTTP 419 when too many arrive together. |
| `ITAMDEX_DISABLED` | Set by the saved-credentials store (never by hand) to record that the login was removed on the admin page. |

Without a login the server still starts in two cases: a saved-credentials store is opted in with an admin token, so a login
can be added later (see [`fly-deploy.md`](fly-deploy.md#saved-credentials-opt-in)), or the credentials file is unreadable (the server stays up
so the admin page can repair it). Otherwise it exits and names the variables to set.

Use a least-privilege account. To limit a token, request it with a scope, for example
`{"lifetime": 86400, "scope": ["table.computer.view", "table.product.view"]}`. A scope entry is `<type>.<name>.<right>`,
where right is `view`, `add`, `modify`, `delete`, `special` or `all`.

## Tools

One tool per operation (see [`tools.md`](tools.md)):

- List tools take `query`, `filter`, `fields`, `page`, `offset`, `size` where the spec allows them. `size` is capped at 5000.
- Path ids are arguments such as `computer_id`; they are validated before any request.
- Tools with a request body take `body` (object, sent as JSON, or string, sent as is), optional `content_type`, and
  `body_base64` for binary uploads (remediation script zips, stored documents). An empty body on a JSON `PUT` or `PATCH`
  is sent as nothing and answers `{"success":true}`; invalid JSON is refused.
- Binary responses come back base64-encoded up to 1 MB.
- A description starts with the operation and its route (`List Computers (GET /computer/items)`); write tools begin with `WRITE` and end with `[risk tier: ...]`.

## Permission awareness

The spec does not say which right each operation needs, so the server combines three signals:

1. **Token scope.** If `ITAMDEX_TOKEN` is a JWT with a `scope`, `scp`, `scopes` or `rights` claim, tools needing a right it
   lacks are hidden. The needed right follows the method on table resources (computer, device, product, policy,
   purchase, user, report, and so on): GET (list) needs `view`, GET one record `read`, POST `add`, PUT/PATCH `modify`, DELETE `delete`.
2. **Startup probe.** One read-only GET per resource (`size=1`). A 403 hides that resource's read tools.
3. **Call-time 403.** On a list or collection call the tool disappears from the list and the error names the right;
   `itam_check_permissions` clears that memory. A 403 on one record (a path with an id) is not remembered, so one forbidden
   record does not disable the tool for everyone.

Write rights cannot be probed without writing, so without a scope claim write tools stay listed until the server refuses
one. `dex`, `todo`, `remedy`, `action`, `map` and `sql` have no derived right and rely on signals 2 and 3. Run
`itam_check_permissions` to re-probe and list hidden tools.

A token scoped only to `table.computer.view` can list computers (ident and type) but gets 403 on `itam_get_computer`;
add `table.computer.read` to see record detail.

## Retries and 419

- A **429** is retried for every method, up to `ITAMDEX_MAX_RETRIES` times, because the server refused before doing any work.
  `Retry-After` is honoured and capped at 30 seconds; otherwise the wait grows exponentially.
- A **5xx**, a timeout or a network error is retried only for `GET`, `HEAD`, `PUT` and `DELETE`. `POST` and `PATCH` are sent once,
  so a retry cannot apply a change twice.
- A **419** (ITAM's "too many requests at once") is retried up to 3 times with a short, growing, jittered wait, for `GET` and
  `HEAD` only. No write is retried on a 419. If it persists the error says so and suggests lowering `ITAMDEX_MAX_CONCURRENCY`.

## Write safety

Writes need `ITAM_ALLOW_WRITES=true` and go through the gate in [`write-safety.md`](write-safety.md): `dry_run` preview
(method, URL, required right), a confirm token for high and critical tiers, and the JSONL audit log. Over HTTP, remote callers
are read-only unless `MCP_HTTP_ALLOW_WRITES=true`.

| Tier | Operations |
|------|-----------|
| critical | any non-DELETE `/todo*` (queue or change a command on computers), `POST /remedy` (upload a remediation script) |
| high | every `DELETE`, `/action*`, `/remedy*` other than upload, and `itam_create_custom_report` |
| medium | other creates and edits |

`itam_create_custom_report` saves a report or template in ITAM. It refuses a title that already exists unless you pass
`overwrite:true`, and refuses columns that no saved report uses unless you pass `allow_unseen_columns:true`. Plan with
`itam_build_custom_report` first; it creates nothing.

## Hiding user names

With `MCP_HIDE_USERNAMES=1`, ITAM results are filtered before they reach the assistant: the `user` field of a computer or connection, `computer_username`, `primary_email`, `alert_email`, `username`, `full_name`, `email` and `owner` become codes like `user-7f3a09bc`, and nothing else is changed: computer names and other text stay as they are. The ITAM audit's `user-connections.csv` is learned automatically. Details, the key and the reveal script: [`hide-usernames.md`](hide-usernames.md).

## SQL

`POST /sql/query`, `GET /sql/query` and `GET /sql/query/{sql}` accept a single read-only statement: `SELECT`, or a catalog
call (`TABLES`, `COLUMNS`, `STATISTICS`, `PRIMARYKEYS`, `FOREIGNKEYS`, `PRIVILEGES`). Anything else is refused before it
is sent. For `POST /sql/query` the statement sent is the statement that was checked: `body_base64` is not accepted, and every
`query` or `sql` field of an object body must pass. The statement is sent with the route's own content type. The API reports
SQL errors in the response body with HTTP 200.

## Reports

`itam_report_catalog`, `itam_report_data`, `itam_report_options` and `itam_check_report` read the saved reports.
`export_itam_report` and `generate_itam_audit_report` write files under `reports/`; CSV cells that start with a formula
character are neutralised, and Markdown text is escaped so a name cannot become a live link.
Folder names start with `itam-report-` and `itam-audit-`, which the report retention recognises (see
[`fly-deploy.md`](fly-deploy.md#reports-and-files)).

## What this server does not compare

Drift against an MDM (which computers ITAM knows but the MDM does not) is not here: it needs an MDM key and is not included. The three tools that do it (`get_itam_mdm_drift`, `generate_itam_drift_report`,
`itam_stale_cleanup_plan`) are filtered out of this registry.

## Updating from a newer spec

```bash
node scripts/gen-itamdex-routes.mjs /path/to/ksp-api.json   # rewrites src/integrations/itamdexRoutes.ts
npm test
```

The tool counts in `README.md` and `docs/tools.md` will then need to match the new registry (`test/toolCount.test.mjs`
tells you the real numbers).

Source: `src/integrations/itamdex.ts` (client, tiers, permissions) and the generated `src/integrations/itamdexRoutes.ts`.
Tests: `test/itamdexPermissions.test.mjs`, `test/itamSqlGuard.test.mjs`, `test/itam419Retry.test.mjs`.
