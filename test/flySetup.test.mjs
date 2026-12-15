// Runs scripts/fly-setup.sh, fly-setup.ps1 and fly-users.sh against a fake `fly` and a local
// stub HTTP server standing in for ITAM/DEX and the deployed app. Nothing touches Fly or the
// network. The PowerShell tests are skipped when pwsh is not installed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dirname, "..");
const ITAM_USER = "svc-readonly", ITAM_PASS = 'p@ss"w\\rd-Synthetic1'; // synthetic; a quote and a backslash on purpose
const HAS_PWSH = spawnSync("pwsh", ["-NoProfile", "-Command", "exit 0"]).status === 0;
const POSIX = process.platform !== "win32";

const FAKE_FLY = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_DIR/calls.log"
case "$1 $2" in
  "auth whoami") [ -n "$FAKE_NOT_LOGGED_IN" ] && exit 1; exit 0 ;;
  "secrets import") cat >> "$FAKE_DIR/secrets.in"; exit 0 ;;
esac
case "$1" in
  status) [ -n "$FAKE_APP_EXISTS" ] && exit 0; exit 1 ;;
esac
exit 0
`;

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), "flysetup-"));
  const work = join(dir, "repo");
  mkdirSync(work);
  writeFileSync(join(work, "fly.toml"), 'app = "your-app-name"\n');
  writeFileSync(join(work, "Dockerfile"), "FROM scratch\n");
  const fly = join(dir, "fakefly");
  writeFileSync(fly, FAKE_FLY);
  chmodSync(fly, 0o755);
  return { dir, work, fly, secretsFile: join(dir, "secrets.in"), callsFile: join(dir, "calls.log") };
}

const readIfExists = p => (existsSync(p) ? readFileSync(p, "utf8") : "");

async function withStubServer(sb, fn) {
  const server = createServer((req, res) => {
    if (req.url === "/api/v2/report/items") {
      const given = Buffer.from((req.headers.authorization ?? "").replace("Basic ", ""), "base64").toString();
      res.writeHead(given === `${ITAM_USER}:${ITAM_PASS}` ? 200 : 419, { "content-type": "application/json" }).end(process.env.STUB_REPORT_BODY ?? "[]");
    } else if (req.url === "/healthz") {
      res.writeHead(200).end("ok");
    } else if (req.url === "/mcp") {
      const token = /MCP_HTTP_TOKEN="([0-9a-f]+)"/.exec(readIfExists(sb.secretsFile))?.[1];
      res.writeHead(token && req.headers.authorization === `Bearer ${token}` ? 200 : 401).end("{}");
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await fn(base);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

function run(cmd, args, { cwd, env }) {
  return new Promise(resolveRun => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", d => (out += d));
    child.stderr.on("data", d => (out += d));
    child.on("close", code => resolveRun({ code, out }));
  });
}

function envFor(sb, base, extra = {}) {
  return {
    FAKE_DIR: sb.dir,
    FLY_BIN: sb.fly,
    ITAMDEX_BASE_URL: `${base}/api/v2`,
    FLY_APP_URL: base,
    ITAMDEX_USERNAME: ITAM_USER,
    ITAMDEX_PASSWORD: ITAM_PASS,
    HEALTH_DELAY: "0",
    HEALTH_ATTEMPTS: "2",
    FLY_APP: "",
    ...extra,
  };
}

function assertSetupSucceeded(sb, result, base) {
  assert.equal(result.code, 0, result.out);
  const secrets = readIfExists(sb.secretsFile);
  const token = /MCP_HTTP_TOKEN="([0-9a-f]{64})"/.exec(secrets)?.[1];
  assert.ok(secrets.includes(`ITAMDEX_BASE_URL="${base}/api/v2"`), "Fly receives the validated ITAM address");
  assert.ok(token, "token was sent to `fly secrets import` on stdin");
  assert.ok(secrets.includes('ITAMDEX_USERNAME="svc-readonly"'));
  assert.ok(secrets.includes('ITAMDEX_PASSWORD="p@ss\\"w\\\\rd-Synthetic1"'), "the password is escaped for a dotenv value");
  assert.match(secrets, /MCP_ADMIN_TOKEN="[0-9a-f]{64}"/);
  assert.ok(existsSync(join(sb.work, "reports", "fly-test-app-admin-token.txt")));
  assert.ok(!secrets.includes("SIMPLEMDM"));

  const tokenFile = join(sb.work, "reports", "fly-test-app-token.txt");
  assert.equal(readFileSync(tokenFile, "utf8").trim(), token);
  if (POSIX) assert.equal(statSync(tokenFile).mode & 0o777, 0o600);

  const calls = readIfExists(sb.callsFile);
  const order = ["apps create test-app --org personal", "secrets import -a test-app --stage", "deploy -a test-app --ha=false --primary-region iad"];
  let from = 0;
  for (const call of order) {
    const at = calls.indexOf(call, from);
    assert.ok(at >= from, `expected "${call}" in order; calls were:\n${calls}`);
    from = at;
  }
  for (const secret of [token, ITAM_PASS]) {
    assert.ok(!calls.includes(secret), "no secret appears in any command line");
    assert.ok(!result.out.includes(secret), "no secret is printed");
  }
  assert.match(result.out, /claude mcp add/);
  assert.match(result.out, /codex mcp add/);
}

test("fly-setup.sh: creates, configures, deploys and verifies; never leaks secrets", { skip: !POSIX }, async () => {
  const sb = sandbox();
  await withStubServer(sb, async base => {
    const result = await run("bash", [join(REPO, "scripts/fly-setup.sh"), "--app", "test-app", "--yes"], { cwd: sb.work, env: envFor(sb, base) });
    assertSetupSucceeded(sb, result, base);
  });
});

test("fly-setup.sh: refuses a bad ITAM/DEX login before creating anything", { skip: !POSIX }, async () => {
  const sb = sandbox();
  await withStubServer(sb, async base => {
    const result = await run("bash", [join(REPO, "scripts/fly-setup.sh"), "--app", "test-app", "--yes"], { cwd: sb.work, env: envFor(sb, base, { ITAMDEX_PASSWORD: "wrong" }) });
    assert.notEqual(result.code, 0);
    assert.match(result.out, /rejected the login/);
    assert.ok(!readIfExists(sb.callsFile).includes("apps create"));
  });
});

test("fly-setup.sh: validates the app name, existing apps, login and confirmation", { skip: !POSIX }, async () => {
  const sb = sandbox();
  await withStubServer(sb, async base => {
    const script = join(REPO, "scripts/fly-setup.sh");
    const bad = await run("bash", [script, "--app", "Bad_Name", "--yes"], { cwd: sb.work, env: envFor(sb, base) });
    assert.match(bad.out, /app name must be/);
    const exists = await run("bash", [script, "--app", "test-app", "--yes"], { cwd: sb.work, env: envFor(sb, base, { FAKE_APP_EXISTS: "1" }) });
    assert.match(exists.out, /already exists/);
    const loggedOut = await run("bash", [script, "--app", "test-app", "--yes"], { cwd: sb.work, env: envFor(sb, base, { FAKE_NOT_LOGGED_IN: "1" }) });
    assert.match(loggedOut.out, /not logged in/);
    const noLogin = await run("bash", [script, "--app", "test-app", "--yes"], { cwd: sb.work, env: envFor(sb, base, { ITAMDEX_USERNAME: "", ITAMDEX_PASSWORD: "" }) });
    assert.match(noLogin.out, /set ITAMDEX_TOKEN/);
    const plainHttp = await run("bash", [script, "--app", "test-app", "--yes"], { cwd: sb.work, env: envFor(sb, base, { ITAMDEX_BASE_URL: "http://itam.example.edu/api/v2" }) });
    assert.match(plainHttp.out, /must be https/);
    const noConfirm = await run("bash", [script, "--app", "test-app"], { cwd: sb.work, env: envFor(sb, base) });
    assert.match(noConfirm.out, /pass --yes/);
    assert.ok(!readIfExists(sb.callsFile).includes("apps create"), "none of the refused runs created an app");
  });
});

test("fly-setup.ps1: same flow on PowerShell", { skip: !HAS_PWSH || !POSIX }, async () => {
  const sb = sandbox();
  await withStubServer(sb, async base => {
    const result = await run("pwsh", ["-NoProfile", "-File", join(REPO, "scripts/fly-setup.ps1"), "-App", "test-app", "-Yes"], { cwd: sb.work, env: envFor(sb, base) });
    assertSetupSucceeded(sb, result, base);
  });
});

test("fly-setup.ps1: refuses a bad ITAM/DEX login", { skip: !HAS_PWSH || !POSIX }, async () => {
  const sb = sandbox();
  await withStubServer(sb, async base => {
    const result = await run("pwsh", ["-NoProfile", "-File", join(REPO, "scripts/fly-setup.ps1"), "-App", "test-app", "-Yes"], { cwd: sb.work, env: envFor(sb, base, { ITAMDEX_PASSWORD: "wrong" }) });
    assert.notEqual(result.code, 0);
    assert.match(result.out, /rejected the login/);
    assert.ok(!readIfExists(sb.callsFile).includes("apps create"));
  });
});

function userEnv(sb) {
  return { FAKE_DIR: sb.dir, FLY_BIN: sb.fly, FLY_APP: "test-app", FLY_USERS_FILE: join(sb.dir, "users.txt"), FLY_USERS_LEGACY: "1" };
}

async function exerciseUsers(sb, cmd, scriptArgs) {
  const call = (...a) => run(cmd, [...scriptArgs, ...a], { cwd: sb.work, env: userEnv(sb) });
  const added = await call("add", "alice");
  assert.equal(added.code, 0, added.out);
  assert.equal((await call("add", "bob")).code, 0);
  assert.notEqual((await call("add", "alice")).code, 0, "duplicate refused");
  assert.notEqual((await call("add", "bad name")).code, 0, "bad name refused");
  assert.deepEqual((await call("list")).out.trim().split(/\s+/), ["alice", "bob"]);

  const secrets = readIfExists(sb.secretsFile);
  const lastLine = secrets.trim().split("\n").at(-1);
  assert.match(lastLine, /^MCP_HTTP_TOKENS="alice:[0-9a-f]{64},bob:[0-9a-f]{64}"$/);
  const aliceToken = /alice:([0-9a-f]{64})/.exec(secrets)[1];
  assert.ok(!readIfExists(sb.callsFile).includes(aliceToken), "tokens never appear on a command line");

  assert.equal((await call("remove", "alice")).code, 0);
  assert.deepEqual((await call("list")).out.trim().split(/\s+/), ["bob"]);
  assert.equal((await call("remove", "bob")).code, 0);
  assert.match(readIfExists(sb.callsFile), /secrets unset -a test-app MCP_HTTP_TOKENS/);
}

test("fly-users.sh: add, list, remove, and secrets stay off the command line", { skip: !POSIX }, async () => {
  const sb = sandbox();
  await exerciseUsers(sb, "bash", [join(REPO, "scripts/fly-users.sh")]);
});

test("fly-users.ps1: add, list, remove on PowerShell", { skip: !HAS_PWSH || !POSIX }, async () => {
  const sb = sandbox();
  await exerciseUsers(sb, "pwsh", ["-NoProfile", "-File", join(REPO, "scripts/fly-users.ps1")]);
});

test("fly-users.sh refuses to add or remove anyone unless FLY_USERS_LEGACY=1 (the server ignores MCP_HTTP_TOKENS after its first start)", { skip: !POSIX }, async () => {
  const sb = sandbox();
  const env = { ...userEnv(sb), FLY_USERS_LEGACY: "" };
  for (const args of [["add", "alice"], ["remove", "alice"], ["apply"]]) {
    const r = await run("bash", [join(REPO, "scripts/fly-users.sh"), ...args], { cwd: sb.work, env });
    assert.notEqual(r.code, 0, `${args[0]} must be refused`);
    assert.match(r.out, /Refusing/);
  }
  assert.equal(readIfExists(sb.callsFile), "", "nothing was sent to fly");
  assert.equal((await run("bash", [join(REPO, "scripts/fly-users.sh"), "list"], { cwd: sb.work, env })).code, 0, "list still works");
});

test("example workflow references the documented secret and variable", () => {
  const yml = readFileSync(join(REPO, "examples/fly-deploy.workflow.yml"), "utf8");
  assert.match(yml, /^name: Deploy to Fly\.io$/m);
  assert.match(yml, /secrets\.FLY_API_TOKEN/);
  assert.match(yml, /vars\.FLY_APP/);
  assert.match(yml, /flyctl deploy --remote-only/);
});

test("every workflow action is pinned to a full commit SHA", async () => {
  const { readdirSync } = await import("node:fs");
  const files = [join(REPO, "examples/fly-deploy.workflow.yml"), ...readdirSync(join(REPO, ".github/workflows")).map(f => join(REPO, ".github/workflows", f))];
  for (const file of files) {
    for (const [, ref] of readFileSync(file, "utf8").matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)) {
      assert.match(ref, /@[0-9a-f]{40}$/, `${file.replace(REPO, "")}: ${ref} must be pinned to a commit SHA`);
    }
  }
});

test("fly-setup.sh --help prints exactly the header comment (no script lines)", { skip: !POSIX }, async () => {
  const sb = sandbox();
  const result = await run("bash", [join(REPO, "scripts/fly-setup.sh"), "--help"], { cwd: sb.work, env: { FAKE_DIR: sb.dir } });
  assert.equal(result.code, 0);
  assert.match(result.out, /^One-command Fly\.io setup for itam-dex-mcp/);
  assert.doesNotMatch(result.out, /set -euo|pipefail/);
  assert.match(result.out, /FLY_APP_URL \(the last exists for testing; leave it unset\)\.\s*$/);
});

test("fly-users.sh --help prints exactly the header comment (no script lines)", { skip: !POSIX }, async () => {
  const sb = sandbox();
  const result = await run("bash", [join(REPO, "scripts/fly-users.sh"), "--help"], { cwd: sb.work, env: { ...userEnv(sb) } });
  assert.doesNotMatch(result.out, /set -euo|pipefail/);
  assert.match(result.out, /\/admin\/accounts instead \(docs\/fly-deploy\.md\)\.\s*$/);
});

test("fly-setup.sh: a cut-off or non-list answer is refused before anything is created, a padded list is accepted", { skip: !POSIX }, async () => {
  for (const [body, ok] of [['[{"a":', false], ["{}", false], ["<html>[</html>", false], [' \n[]\n ', true]]) {
    process.env.STUB_REPORT_BODY = body;
    const sb = sandbox();
    try {
      await withStubServer(sb, async base => {
        const result = await run("bash", [join(REPO, "scripts/fly-setup.sh"), "--app", "test-app", "--yes"], { cwd: sb.work, env: envFor(sb, base) });
        if (ok) assert.match(result.out, /Login accepted/, JSON.stringify(body));
        else {
          assert.notEqual(result.code, 0, JSON.stringify(body));
          assert.match(result.out, /did not look like/);
          assert.ok(!readIfExists(sb.callsFile).includes("apps create"));
        }
      });
    } finally { delete process.env.STUB_REPORT_BODY; }
  }
});
