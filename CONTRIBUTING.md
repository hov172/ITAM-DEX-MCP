# Contributing

Thanks for your interest in improving itam-dex-mcp.

## Getting set up

```bash
git clone https://github.com/hov172/itam-dex-mcp
cd itam-dex-mcp
nvm use          # reads .nvmrc
npm install
npm run build
```

Node 22 is the minimum supported version (`engines` in `package.json`). CI runs against 22, 24 and 26; the Docker image uses `node:26-alpine`.

Run against your own ITAM/DEX account for testing:

```bash
export ITAMDEX_BASE_URL=https://<your-itam-host>/api/v2    # required: your instance's API address
export ITAMDEX_USERNAME=... ITAMDEX_PASSWORD=...      # a read-only account; the server does not load .env itself
npm run dev      # runs src/index.ts via tsx (no build step)
```

## Making changes

- Keep PRs focused. One logical change per PR makes review easy.
- A tool that returns people's names must use a field name that `HIDDEN_KEYS` in `src/safety/hideUsernames.ts` already covers (`username`, `full_name`, `email`, `owner`, `user`, ...), or add the new field name there with a test in `test/hideUsernames.test.mjs`. Otherwise `MCP_HIDE_USERNAMES` cannot hide it. See `docs/hide-usernames.md`.
- ITAM/DEX operations are generated, not hand-added: regenerate `src/integrations/itamdexRoutes.ts` with
  `node scripts/gen-itamdex-routes.mjs /path/to/ksp-api.json` (see `docs/itamdex.md`). Helper tools live in `src/integrations/itam*.ts` and `src/itam*.ts`.
- If you add or remove a tool, update the count line (`The server registers **N tools**, and **M of them are writes**`) in **both** `README.md` and `docs/tools.md`
  (`test/toolCount.test.mjs` enforces it against the registry), the tables in `docs/tools.md`, and add a line to `CHANGELOG.md` under `[Unreleased]`.
- If you add an environment variable, add it to `.env.example` (comment on its own line above it), the table in `README.md`, and `docs/fly-deploy.md` when it matters for deployment.
- If you change or remove a tool, note it in `CHANGELOG.md` and call out any breaking behavior in the PR description.

## Before you open the PR

```bash
npm run build          # must succeed on Node 22 / 24 / 26
npm test               # builds, then runs the node:test suite
npm pack --dry-run     # inspect tarball contents if packaging changed
```

CI (`.github/workflows/build.yml`) runs `npm ci`, `npm audit --omit=dev --audit-level=high` and `npm test` (which builds first), then checks that `dist/index.js` exists, on Node 22, 24 and 26 for every push and PR to `main`.
Workflow actions are pinned to full commit SHAs; keep them that way (a test checks it).

## Tests

Unit tests live in `test/` and run through Node's built-in `node:test` runner, with no test framework dependency. The `test` script builds first and then runs
`node --test test/*.mjs test/safety/*.mjs`, so tests always exercise the compiled `dist/` output. They cover the account store, credential store, HTTP transport,
report files, the admin page, the Fly scripts (with a fake `fly`), the SQL guard, 419 retries, permissions, the write-safety layer and the documented tool counts.
Nothing hits a live ITAM/DEX server. Do **not** add live API tests here; integration testing against ITAM is manual.

## Commit style

- Use `type: description` with an imperative description, for example `fix: exclude private files from reports`. Release commits use `chore: release X.Y.Z`.
- Body explains *why*, not *what*; the diff shows *what*.
- Reference issues with `Fixes #NN` if applicable.

## Reporting bugs

Use the issue templates in `.github/ISSUE_TEMPLATE/`. Include your Node version, install method (Docker or source), and a redacted snippet of the error.
Do **not** paste real passwords or tokens.

Security issues: see [SECURITY.md](SECURITY.md) for the private disclosure path.

## Scope

This repo is the ITAM/DEX-only MCP server. Changes that extend coverage of ITAM/DEX or improve MCP client compatibility are welcome. Anything that needs an MDM is out of scope. Support for a new system, or unrelated functionality, is likely out of scope; open an issue first to discuss it.
