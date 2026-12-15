# Tools

The server registers **186 tools**, and **97 of them are writes**. Writes are off until `ITAM_ALLOW_WRITES=true`.
The count is checked against the real registry by `test/toolCount.test.mjs`.

There are no MCP resources and no MCP prompts: this server only offers tools.

## How the tools are made

- **172 tools come from the ITAM/DEX API.** One tool per API operation, named from the operation's summary (`itam_list_computers`,
  `itam_get_computer`, `itam_modify_computer`, `itam_queue_command_on_a_computer`). The list is generated from the vendor
  OpenAPI file into `src/integrations/itamdexRoutes.ts` (see [`itamdex.md`](itamdex.md)). When a summary repeats across
  resources, the resource is part of the name (`itam_computer_list_document_references`).
- **14 helper tools** combine several calls or add what the API does not have. They are listed below.

`POST /token` is deliberately not a tool: the server logs in by itself.

## Helper tools

| Tool | Kind | What it does |
|---|---|---|
| `itam_check_permissions` | read | Re-checks what the login may read and lists the tools that are hidden because it may not. |
| `itam_query` | read | Runs one read-only `SELECT` (or a catalog call) and returns rows as objects. |
| `itam_list_divisions` | read | Lists the divisions (departments) that own assets. |
| `itam_report_catalog` | read | Lists the saved reports and what each one is for. |
| `itam_report_data` | read | Runs a saved report and returns its rows. |
| `itam_report_options` | read | Shows the options a saved report accepts. |
| `itam_build_custom_report` | read | Plans a new report from the columns saved reports already use. Creates nothing. |
| `itam_software_audit` | read | Software and license position per product. |
| `itam_license_compliance` | read | Compares installs with purchased licenses. |
| `itam_assets_overview` | read | A quick end-to-end summary of computers, devices, users and products. A good first call after setup. |
| `itam_user_connections` | read | Which computers and devices a user is linked to. |
| `export_itam_report` | writes a file | Saves a report's rows as CSV (and other formats) under `reports/`. Changes nothing in ITAM. |
| `generate_itam_audit_report` | writes a file | Builds the audit report as Markdown, CSV, Word and PDF under `reports/`. Changes nothing in ITAM. |
| `itam_create_custom_report` | write (high) | Saves a report or template in ITAM. Refuses an existing title unless `overwrite:true`, and columns no saved report uses unless `allow_unseen_columns:true`. |

`itam_check_report` (from the API) validates a saved report before you run it.

The two file-writing helpers are not counted as ITAM writes: they carry `readOnlyHint: false` but no risk tier. Over HTTP
they return signed download links (see [Reports and files](fly-deploy.md#reports-and-files)).

## API tools by group

| Group (path) | Reads | Writes |
|---|---|---|
| `computer` (computers and their document references) | 8 | 13 |
| `device` (devices and their document references) | 6 | 9 |
| `product` | 2 | 3 |
| `policy` (policies and their computers, products, users) | 8 | 15 |
| `purchase` (purchases and their document references) | 6 | 9 |
| `user` | 2 | 3 |
| `daterange`, `timeset` | 4 | 6 |
| `report` (saved reports, templates, and the information, views, columns and rows they are built from) | 13 | 7 |
| `map` (maps and map sets) | 4 | 6 |
| `sql` (read-only SQL) | 5 | 0 |
| `dex` (DEX settings, defaults, logo, remediation effectiveness) | 10 | 11 |
| `remedy` (remediation scripts) | 2 | 2 |
| `todo` (queued client commands) | 1 | 4 |
| `action` (actions and action models) | 4 | 8 |
| other (`itam_list_topics`) | 1 | 0 |

The groups are counted from the generated route table; the helper tools above are on top of them.
Run `itam_check_permissions` to check availability for the current login. A probe returning 404 is reported as unverified. A 403 marks the probed resource as denied. See
[Permission awareness](itamdex.md#permission-awareness).

## Annotations

Every tool carries MCP annotations:

| Annotation | Value |
|---|---|
| `readOnlyHint` | true for reads, false for writes and for the two file-writing helpers |
| `destructiveHint` | true only for **critical** writes (the four queue, change and upload tools) |
| `idempotentHint` | true for reads |
| `openWorldHint` | always true (the tools reach ITAM/DEX) |

A write tool's description ends with `[risk tier: medium|high|critical]` and its schema gains `dry_run` and `confirm_token`.

## Write-safety gate

All 97 writes go through one gate (details in [`write-safety.md`](write-safety.md)):

| Tier | Count | Needs a confirm token |
|---|---|---|
| medium | 48 | no |
| high | 45 | yes |
| critical | 4 | yes |

There are no low-tier writes in this server.

## Choosing which tools to expose

By default every tool is offered. Two settings trim the list. Both take comma-separated tool names, and `*` stands for any
run of characters. The full list of names is in [`tool-names.md`](tool-names.md).

| Setting | Effect |
|---|---|
| `ITAM_TOOL_ALLOWLIST` | Only these tools are offered. Empty or unset means all tools. |
| `ITAM_TOOL_DENYLIST` | These tools are hidden. If a tool is in both lists, **the deny list wins**. |

How it behaves:

- A hidden tool is left out of the tool list, and a call to it is refused with "not exposed by this server".
- The lists apply to everyone who connects to the server. Giving different people different tools needs a separate server.
- Names are case-sensitive, and spaces around commas are ignored. `*` is the only wildcard: no regular expressions.
- A pattern that matches no tool is accepted, not rejected. The server only logs it at startup, so a typo hides every tool you
  meant to allow. Check the log after you change a list.
- The lists are read when the server starts. Restart it (for Docker, `docker restart <name>`) after a change.
- This is separate from the tools your ITAM/DEX login cannot use: those are hidden automatically (see `itam_check_permissions`).
- Turning writes off does not shorten the tool list in a local (stdio) session: write tools are still listed, and a call is refused.
  Over HTTP they are left out unless `MCP_HTTP_ALLOW_WRITES=true`. To remove them from the list, use one of these settings.

### Check that it worked

- **Startup log:** when a list hides anything, the server prints `[tool-allowlist] exposing N of 186 tools`, and, if any pattern
  matched nothing, `patterns matching nothing: ...`.
- **Admin page:** Server settings shows how many tools are exposed out of the total, and the current allow and deny lists.

### Examples

Set these in `.env`, in your client's `env` block, as `-e` flags for Docker, or in `fly.toml`.

```
# Hide the raw SQL tools (5 SQL tools plus itam_query): 180 of 186 remain
ITAM_TOOL_DENYLIST=itam_*sql*,itam_query
```

```
# Only the "list" and "get" API tools: 59 tools. Helper tools such as itam_assets_overview are not included.
ITAM_TOOL_ALLOWLIST=itam_list_*,itam_get_*
```

```
# Everything that starts with itam_list_, except the ones about computers: 25 tools
ITAM_TOOL_ALLOWLIST=itam_list_*
ITAM_TOOL_DENYLIST=*computer*
```

### Starter sets

Read-only sets for common jobs. Each one keeps `itam_check_permissions`, so the model can see what the login may read.
They are starting points: add or remove names to suit your instance.

Computers, devices and users (9 tools):

```
ITAM_TOOL_ALLOWLIST=itam_list_computers,itam_get_computer,itam_list_devices,itam_get_device,itam_list_users,itam_get_user,itam_assets_overview,itam_user_connections,itam_check_permissions
```

Software and licenses (7 tools):

```
ITAM_TOOL_ALLOWLIST=itam_list_products,itam_get_product,itam_list_purchases,itam_get_purchase,itam_software_audit,itam_license_compliance,itam_check_permissions
```

Saved reports (9 tools):

```
ITAM_TOOL_ALLOWLIST=itam_list_reports,itam_get_report,itam_check_report,itam_report_catalog,itam_report_data,itam_report_options,export_itam_report,generate_itam_audit_report,itam_check_permissions
```

List reports by exact name rather than `itam_report_*`: that pattern also matches two write tools
(`itam_report_modify_template_put` and `itam_report_modify_template_patch`). The examples and starter sets in this section are
checked by `test/toolNamesDoc.test.mjs`.
