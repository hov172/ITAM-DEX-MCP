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

## Hiding tools

`ITAM_TOOL_ALLOWLIST` and `ITAM_TOOL_DENYLIST` take comma-separated names or `*` globs. A tool outside the lists is hidden
from `tools/list` and refused. The lists apply to everyone who connects to the server. A pattern that matches no tool is
accepted, and the server logs it at startup.
