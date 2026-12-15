# Operating a deployment

Day-to-day tasks for the person who runs the deployment. Every command here is explained in full in [`fly-deploy.md`](fly-deploy.md);
this page is the checklist. `<app>` is your Fly app name.

## Backups

| What | How |
|---|---|
| The people list (token hashes, never tokens) | Admin page, **Export and import people**, or `GET /admin/accounts/export` with the admin token. Keep exports like a password file. |
| Everything on the volume (people list, reports, `audit_log/`, saved credentials) | `fly volumes snapshots create <volume-id> -a <app>` (find the id with `fly volumes list -a <app>`). A snapshot is as sensitive as the reports it holds. |

Restoring a snapshot or an old export brings back anyone revoked since it was made, and the old token of anyone whose token was
reset since (a leaked token you reset becomes valid again). Restore with public client access blocked. Use a private admin connection to revoke everyone removed since the backup and **Reset token** for everyone reset since. Reopen client access only after reconciliation. If you do not have that
history, reset every person's token.

## People and tokens

- Add, revoke and reset people on the admin page: `FLY_APP=<app> node scripts/admin-ui.mjs` (needs `MCP_ADMIN_TOKEN` in your shell;
  paste it with `read -rs MCP_ADMIN_TOKEN && export MCP_ADMIN_TOKEN`). For a server that is not on Fly, such as a Docker container, use
  `MCP_SERVER_URL=https://host[:port]` instead of `FLY_APP` (see [fly-deploy.md](fly-deploy.md#docker-hosted-on-another-machine)).
- A token is shown once. To rotate one, use **Reset token** (one saved update on the server; the old token stops working and that
  person's open sessions end).
- Each token can hold 8 open sessions (25 across the server). A person with many client windows can hit the limit: see the 429 entry in
  [Troubleshooting](fly-deploy.md#troubleshooting).
- `scripts/fly-users.sh add/remove/apply` refuse to run unless `FLY_USERS_LEGACY=1` is set: they edit only `MCP_HTTP_TOKENS`, which the
  server ignores after its first start. Use the admin page.

## Rotating secrets

See the **Operations** table in [`fly-deploy.md`](fly-deploy.md#operations) for the shared token, the admin token and the ITAM password. Pipe new
values into `fly secrets import` (or use the admin page cards) so they stay out of shell history. Rotating the admin token leaves people
untouched but invalidates older exports, so take a fresh export afterwards.

**The hide-usernames key.** If you use `MCP_HIDE_USERNAMES`, keep a copy of `MCP_HIDE_USERNAMES_KEY` in your password manager (Fly cannot show it again). Rotating it (admin page **Make a new key**, or `fly secrets import`) changes every code, so earlier notes and reports with codes can no longer be matched to people. Full guide: [`hide-usernames.md`](hide-usernames.md).

## If a token or login leaks

Follow **If a token leaks** in [`fly-deploy.md`](fly-deploy.md#server-side-accounts): revoke, review the logs and the write audit log,
restart the app (this ends every signed download link), and change the ITAM password at the source if the login may be exposed. If the admin
token leaked, treat every person's token as replaceable and reset them all.

## What a read-only ITAM account breaks

Every ITAM write answers 403 (that is the second lock behind `ITAM_ALLOW_WRITES`). Reads, audits, saved reports and SQL keep working for
the rights the account has; tools it may not use are hidden (`itam_check_permissions` lists them).

## Logs, health and the audit trail

- `fly logs -a <app>` is a short live buffer, not an archive. Lines show the token name, client address and tool, never tokens or arguments.
- `fly status -a <app>` and `GET https://<app>.fly.dev/healthz` check the machine.
- The write audit trail is `audit-YYYYMMDD.jsonl` under `audit_log/` on the volume (the `caller` field names the person). It is never pruned
  automatically and no tool serves it; read it with `fly ssh console`, and see [`fly-deploy.md`](fly-deploy.md#built-in-protections-in-http-mode) for a safe prune command.
- Report run folders are pruned by `MCP_REPORTS_MAX_AGE_DAYS` and `MCP_REPORTS_KEEP_LATEST` (set on the admin page's retention card).

## Updating

1. `git pull --ff-only`, then `npm test`.
2. `fly deploy -a <app> --ha=false --build-arg VERSION=<version>`.
3. Check `GET /healthz`, then `GET /admin/accounts` to confirm everyone is still listed.
4. Local Docker: `docker build --build-arg VERSION=<version> -t itam-dex-mcp:<version> -t itam-dex-mcp:latest .`, point your client config at the
   new tag, and restart the client.

The Docker base image is pinned by digest (`NODE_IMAGE` in the `Dockerfile`). Refresh it from time to time and rebuild.

## Taking it down

- To take the app offline, `fly scale count 0 -a <app>` destroys its Machines. Fly retains the app and volumes. Verify the intended volume is attached before reopening access. [Fly Machine scaling](https://fly.io/docs/launch/scale-count/)
- Gone for good: `fly apps destroy <app>` deletes the volume too, so export the people list and copy any reports you need first.
- Remove a client: `claude mcp remove itam` (local) or `claude mcp remove itam-fly` (remote).

## Windows

Use `.\scripts\fly-setup.ps1 -App <name>` for setup. The admin page and `fly` commands are the same as above.
