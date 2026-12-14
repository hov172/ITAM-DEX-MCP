import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("an unreadable people file is never overwritten with the last good list", async () => {
  const { AccountStore } = await import("../dist/accountStore.js");
  const file = join(mkdtempSync(join(tmpdir(), "acct-bad-")), ".accounts.json");
  const store = new AccountStore(file);
  store.create("alice");
  writeFileSync(file, "{ this is not json", { mode: 0o600 });
  const damaged = readFileSync(file);
  store.list(); // notices the damaged file and keeps serving the last good list
  assert.throws(() => store.create("bob"), /could not be read/);
  assert.throws(() => store.revoke("alice"), /could not be read/);
  assert.throws(() => store.rotate("alice"), /could not be read/);
  assert.deepEqual(readFileSync(file), damaged, "the file on disk was not touched");
  writeFileSync(file, "[]", { mode: 0o600 }); // an admin repairs it
  store.create("carol");
  assert.deepEqual(store.list().map(a => a.name), ["carol"]);
});

test("fly-users remove keeps the registry when the rewrite fails, and removes cleanly otherwise", () => {
  const dir = mkdtempSync(join(tmpdir(), "flyusers-"));
  const reg = join(dir, "fly-users.txt");
  const script = resolve("scripts/fly-users.sh");
  const bin = join(dir, "bin"); mkdirSync(bin);
  writeFileSync(join(bin, "fly"), "#!/bin/sh\ncat >/dev/null\n"); chmodSync(join(bin, "fly"), 0o755);
  const once = (path) => spawnSync("bash", [script, "remove", "alice"], { encoding: "utf8", env: { ...process.env, PATH: path, FLY_APP: "x", FLY_USERS_LEGACY: "1", FLY_USERS_FILE: reg, FLY_BIN: join(bin, "fly") } });
  // A script written a moment ago can be "busy" while other tests fork: that says nothing about the code under test.
  const run = (path) => { let r; for (let i = 0; i < 5; i++) { r = once(path); if (!/busy/i.test(r.stderr)) break; } return r; };
  writeFileSync(reg, `alice:${"a".repeat(64)}\nbob:${"b".repeat(64)}\n`, { mode: 0o600 });
  const before = readFileSync(reg);
  // a grep that fails with an I/O-style error (exit 2) on the rewrite
  const broken = join(dir, "broken"); mkdirSync(broken);
  writeFileSync(join(broken, "grep"), '#!/bin/sh\nif [ "$1" = "-v" ]; then exit 2; fi\nexec /usr/bin/grep "$@"\n'); chmodSync(join(broken, "grep"), 0o755);
  const failed = run(`${broken}:${process.env.PATH}`);
  assert.notEqual(failed.status, 0);
  assert.deepEqual(readFileSync(reg), before, "the registry was not replaced");
  assert.ok(!readdirSync(dir).includes("fly-users.txt.tmp"), "no partial file left behind");
  const ok = run(process.env.PATH);
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(!readFileSync(reg, "utf8").includes("alice:"));
  assert.ok(readFileSync(reg, "utf8").includes("bob:"));
});

test("two reports written in the same second get different folders", async () => {
  const { writeDossier } = await import("../dist/integrations/itamReportOut.js");
  const base = mkdtempSync(join(tmpdir(), "dossier-"));
  const resolveOutDir = (rel) => join(base, rel);
  const make = (marker) => writeDossier(resolveOutDir, { prefix: "itam-report", title: "t", footer: "f", markdown: marker, csvs: [{ name: "report.csv", columns: ["v"], rows: [{ v: marker }] }], format: "csv" });
  const realNow = Date.now; const fixed = realNow(); Date.now = () => fixed; // the folder name uses the clock to the second
  const RealDate = Date; globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [fixed])); } };
  let results;
  try { results = await Promise.all([make("first"), make("second"), make("third")]); } finally { globalThis.Date = RealDate; Date.now = realNow; }
  const dirs = new Set(results.map(r => r.outDir));
  assert.equal(dirs.size, 3, "each run has its own folder");
  for (const [i, marker] of ["first", "second", "third"].entries()) assert.match(readFileSync(join(results[i].outDir, "report.csv"), "utf8"), new RegExp(marker));
});

test("the archive leaves out a nested audit folder and deeply nested private files", async () => {
  const { mkdirSync: mk, writeFileSync: wf, mkdtempSync: mt } = await import("node:fs");
  const { execFileSync } = await import("node:child_process");
  const { tmpdir: td } = await import("node:os");
  const { join: j } = await import("node:path");
  const root = mt(j(td(), "arch-"));
  const out = j(root, "run"); mk(j(out, "audit-log"), { recursive: true });
  wf(j(out, "report.csv"), "a\n"); for (let i = 0; i < 12; i++) wf(j(out, `f${i}.txt`), "x\n"); wf(j(out, "audit-log", "w.jsonl"), "secret\n");
  const deep = j(out, ...Array(70).fill("d")); mk(deep, { recursive: true }); wf(j(deep, ".accounts.json"), "[]");
  process.env.MCP_REPORTS_DIR = root; process.env.MCP_WRITE_AUDIT_DIR = j(out, "audit-log");
  process.env.MCP_PUBLIC_URL = "https://x.example"; process.env.MCP_ADMIN_TOKEN = "t".repeat(40);
  const { describeOutput } = await import("../dist/reportFiles.js");
  const d = await describeOutput(out, { remote: true });
  const listing = execFileSync("tar", ["-tzf", j(out, d.archive.path.split("/").pop())]).toString();
  assert.match(listing, /report\.csv/);
  assert.doesNotMatch(listing, /w\.jsonl|\.accounts\.json/);
});

test("custom registries cannot use a report directory through an alias or a missing parent", async () => {
  const { registryLocationProblem } = await import("../scripts/registry-location.mjs");
  const { symlinkSync } = await import("node:fs");
  const root = mkdtempSync(join(tmpdir(), "registry-guard-"));
  const reports = join(root, "reports");
  mkdirSync(reports);
  symlinkSync(reports, join(root, "alias"), "dir");
  const saved = process.env.MCP_REPORTS_DIR;
  process.env.MCP_REPORTS_DIR = reports;
  try {
    assert.match(registryLocationProblem(join(root, "alias", "missing", "users.txt")), /outside/);
    assert.equal(registryLocationProblem(join(root, "reports-other", "users.txt")), undefined);
  } finally {
    if (saved === undefined) delete process.env.MCP_REPORTS_DIR;
    else process.env.MCP_REPORTS_DIR = saved;
  }
});
