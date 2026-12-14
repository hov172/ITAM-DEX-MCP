import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as createHttp, request } from "node:http";

process.env.ITAM_TEST_MODE = "true";
process.env.ITAMDEX_TOKEN = "h.e30.s";
const root = realpathSync(mkdtempSync(join(tmpdir(), "reports-")));
process.env.MCP_REPORTS_DIR = root;
mkdirSync(join(root, "audit-1"), { recursive: true });
writeFileSync(join(root, "audit-1", "report.md"), "# Title\n" + "é".repeat(50) + "\n");
writeFileSync(join(root, "audit-1", "data.csv"), "a,b\n1,2\n");
writeFileSync(join(root, "audit-1", "report.docx"), Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 1, 2, 255]));
const outside = realpathSync(mkdtempSync(join(tmpdir(), "outside-")));
writeFileSync(join(outside, "secret.txt"), "top secret");
symlinkSync(outside, join(root, "escape"));
symlinkSync(join(outside, "secret.txt"), join(root, "audit-1", "link.txt"));

const rf = await import("../dist/reportFiles.js");
const { startHttpServer, parseTokens } = await import("../dist/httpTransport.js");
const { createServer } = await import("../dist/index.js");

test("confineToReports: accepts paths inside the reports folder, refuses everything else", () => {
  assert.equal(rf.confineToReports("audit-1"), join(root, "audit-1"));
  assert.equal(rf.confineToReports("reports/audit-1"), join(root, "audit-1"), "the reports/ prefix the tools document still works");
  assert.equal(rf.confineToReports(join(root, "audit-1")), join(root, "audit-1"), "an absolute path inside is fine");
  for (const bad of ["../x", "audit-1/../../x", outside, join(outside, "secret.txt"), "/etc/passwd", "escape/secret.txt", "a\0b", ""]) {
    assert.throws(() => rf.confineToReports(bad), /reports/i, JSON.stringify(bad));
  }
});

test("listReportFiles: lists nested regular files, skips symlinks, reports free space", () => {
  const out = rf.listReportFiles();
  const names = out.files.map(f => f.path).sort();
  assert.deepEqual(names, ["audit-1/data.csv", "audit-1/report.docx", "audit-1/report.md"]);
  assert.ok(out.files.every(f => Number.isInteger(f.bytes) && typeof f.modified === "string"));
  assert.equal(typeof out.free_bytes, "number");
  assert.deepEqual(rf.listReportFiles("audit-1").files.length, 3);
  assert.throws(() => rf.listReportFiles("../"), /reports/i);
});

test("readReportChunk: pages text without splitting a character, returns base64 for binary, refuses escapes", () => {
  const first = rf.readReportChunk("audit-1/report.md", 0, 11);
  assert.equal(first.encoding, "utf8");
  assert.ok(!first.content.includes("�"), "no broken character at the cut");
  assert.ok(first.next_offset > 0 && first.next_offset <= 11);
  let text = first.content, next = first.next_offset;
  while (next !== null) { const part = rf.readReportChunk("audit-1/report.md", next, 11); text += part.content; next = part.next_offset; }
  assert.equal(text, "# Title\n" + "é".repeat(50) + "\n", "pages reassemble to the original");

  const bin = rf.readReportChunk("audit-1/report.docx");
  assert.equal(bin.encoding, "base64");
  assert.deepEqual([...Buffer.from(bin.content, "base64")], [0x50, 0x4b, 0x03, 0x04, 0, 1, 2, 255]);
  assert.equal(bin.next_offset, null);
  assert.equal(bin.total_bytes, 8);

  for (const bad of ["../x", "escape/secret.txt", "audit-1/link.txt", "audit-1", "missing.txt", "/etc/passwd"]) {
    assert.throws(() => rf.readReportChunk(bad), /./, bad);
  }
  assert.throws(() => rf.readReportChunk("audit-1/data.csv", -1), /offset/i);
});

test("download links: valid links verify; changed path, expiry or signature do not; expired links fail", () => {
  const now = 1_000_000;
  const link = rf.signDownload("audit-1/data.csv", 900, now);
  assert.equal(link.expires, now + 900);
  assert.equal(rf.verifyDownload("audit-1/data.csv", link.expires, link.sig, now + 10), true);
  assert.equal(rf.verifyDownload("audit-1/report.md", link.expires, link.sig, now + 10), false, "other file");
  assert.equal(rf.verifyDownload("audit-1/data.csv", link.expires + 1, link.sig, now + 10), false, "extended expiry");
  assert.equal(rf.verifyDownload("audit-1/data.csv", link.expires, link.sig.slice(0, -2) + "xx", now + 10), false, "bad signature");
  assert.equal(rf.verifyDownload("audit-1/data.csv", link.expires, "", now + 10), false);
  assert.equal(rf.verifyDownload("audit-1/data.csv", link.expires, link.sig, link.expires + 1), false, "expired");
});

test("describeOutput: relative folder, file list, links only for remote callers, and an archive for big folders", async () => {
  process.env.MCP_PUBLIC_URL = "https://example.test";
  const local = await rf.describeOutput(join(root, "audit-1"), { remote: false });
  assert.equal(local.output_dir, "audit-1");
  assert.equal(local.output_files.length, 3);
  assert.equal(local.download_links, undefined, "no links for stdio callers");
  const remote = await rf.describeOutput(join(root, "audit-1"), { remote: true });
  assert.equal(remote.download_links.length, 3);
  assert.match(remote.download_links[0].url, /^https:\/\/example\.test\/dl\/audit-1\/.+\?exp=\d+&sig=[\w-]+$/);
  mkdirSync(join(root, "big"), { recursive: true });
  for (let i = 0; i < 14; i++) writeFileSync(join(root, "big", `f${i}.txt`), `file ${i}\n`);
  const big = await rf.describeOutput(join(root, "big"), { remote: true });
  assert.match(big.archive.path, /^big\/_all-files\.tar\.gz$/);
  assert.match(big.archive.url, /\/dl\/big\/_all-files\.tar\.gz\?exp=/);
  assert.ok(big.download_links.length <= 10, "individual links stay short once there is an archive");
  writeFileSync(join(root, "big", "report.md"), "# the report\n");
  writeFileSync(join(root, "big", "summary.txt"), "summary\n");
  const ranked = await rf.describeOutput(join(root, "big"), { remote: true });
  const linked = ranked.download_links.map(l => l.path);
  assert.ok(linked.includes("big/report.md") && linked.includes("big/summary.txt"), `the main report and summary always get a link: ${linked}`);
});

const TOKEN = "t".repeat(40);
const startServer = (authFailPerMin = 50) => new Promise(resolve => {
  const http = startHttpServer(() => createServer(), parseTokens(undefined, `alice:${TOKEN}`), 0, { authFailPerMin });
  http.listen(0, "127.0.0.1", () => resolve({ http, port: http.address().port }));
});
const get = (port, path, { method = "GET", headers = {} } = {}) => new Promise(done => {
  const req = request({ host: "127.0.0.1", port, path, method, headers }, res => {
    const chunks = [];
    res.on("data", c => chunks.push(c));
    res.on("end", () => done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
  });
  req.end();
});
const linkPath = rel => { const { expires, sig } = rf.signDownload(rel, 900); return `/dl/${rel.split("/").map(encodeURIComponent).join("/")}?exp=${expires}&sig=${sig}`; };

test("GET /dl/<path>: serves a file for a valid link with no bearer token, as a safe attachment", async () => {
  const { http, port } = await startServer();
  try {
    const ok = await get(port, linkPath("audit-1/data.csv"));
    assert.equal(ok.status, 200);
    assert.equal(ok.body.toString(), "a,b\n1,2\n");
    assert.match(ok.headers["content-disposition"], /^attachment; filename="data\.csv"/);
    assert.equal(ok.headers["x-content-type-options"], "nosniff");
    assert.match(ok.headers["cache-control"], /no-store/);
    assert.match(ok.headers["content-security-policy"], /sandbox/);
    assert.equal((await get(port, linkPath("audit-1/report.docx"))).headers["content-type"], "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    const head = await get(port, linkPath("audit-1/data.csv"), { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
  } finally { http.close(); }
});

test("GET /dl/<path>: refuses bad signatures, other methods, traversal, symlinks and missing files", async () => {
  const { http, port } = await startServer();
  try {
    const good = linkPath("audit-1/data.csv");
    assert.equal((await get(port, good.replace(/sig=.{4}/, "sig=AAAA"))).status, 403);
    assert.equal((await get(port, "/dl/audit-1/data.csv")).status, 403, "no signature");
    assert.equal((await get(port, good, { method: "POST" })).status, 405);
    assert.equal((await get(port, linkPath("audit-1/report.md").replace("report.md", "data.csv"))).status, 403, "signature is bound to the path");
    assert.equal((await get(port, linkPath("audit-1/link.txt"))).status, 404, "symlink");
    assert.equal((await get(port, linkPath("escape/secret.txt"))).status, 404, "symlinked folder");
    assert.equal((await get(port, linkPath("audit-1/nope.txt"))).status, 404);
    assert.equal((await get(port, "/dl/..%2F..%2Fetc%2Fpasswd?exp=9999999999&sig=x")).status, 403);
  } finally { http.close(); }
});

test("GET /dl/<path>: repeated bad signatures are throttled like wrong tokens, and a good link still works", async () => {
  const { http, port } = await startServer(3);
  try {
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await get(port, "/dl/audit-1/data.csv?exp=9999999999&sig=bad")).status);
    assert.ok(statuses.includes(429), `expected a 429 in ${statuses}`);
    assert.equal((await get(port, linkPath("audit-1/data.csv"))).status, 200, "a valid link is never throttled by failures");
  } finally { http.close(); }
});

test("confineToReports: a dangling symlink inside reports/ is refused, not treated as a new folder", () => {
  symlinkSync(join(outside, "not-there"), join(root, "dangling"));
  assert.throws(() => rf.confineToReports("dangling"), /reports/i);
  assert.throws(() => rf.confineToReports("dangling/sub"), /reports/i);
});

test("readReportChunk: tiny pages and invalid UTF-8 always make progress and never repeat or skip bytes", () => {
  writeFileSync(join(root, "multi.txt"), "€€€€");        // 12 bytes, 3 per character
  let offset = 0, text = "", guard = 0;
  while (offset !== null && guard++ < 50) {
    const part = rf.readReportChunk("multi.txt", offset, 1);
    assert.ok(part.next_offset === null || part.next_offset > offset, "offset advances");
    text += part.content; offset = part.next_offset;
  }
  assert.equal(text, "€€€€");
  writeFileSync(join(root, "bad.txt"), Buffer.from([0x61, 0xff, 0xfe, 0x62, 0xe2, 0x82]));
  let o = 0, seen = 0; guard = 0;
  while (o !== null && guard++ < 50) { const part = rf.readReportChunk("bad.txt", o, 2); assert.ok(part.next_offset === null || part.next_offset > o); seen++; o = part.next_offset; }
  assert.ok(seen >= 1 && guard < 50);
});

test("describeOutput: no archive for a huge folder, and no partial archive is left behind", async () => {
  mkdirSync(join(root, "huge"), { recursive: true });
  for (let i = 0; i < 12; i++) writeFileSync(join(root, "huge", `h${i}.txt`), "x".repeat(2000));
  process.env.MCP_ARCHIVE_MAX_MB = "0.00001";
  try {
    const out = await rf.describeOutput(join(root, "huge"), { remote: true });
    assert.equal(out.archive, undefined);
    assert.ok(!out.output_files.some(f => f.path.endsWith(".tmp") || f.path.endsWith("_all-files.tar.gz")));
  } finally { delete process.env.MCP_ARCHIVE_MAX_MB; }
});

test("listReportFiles: a folder the app cannot read (a fresh volume's lost+found) is skipped, not fatal", async () => {
  const { chmodSync } = await import("node:fs");
  mkdirSync(join(root, "lost+found"), { recursive: true });
  writeFileSync(join(root, "lost+found", "hidden.txt"), "x");
  chmodSync(join(root, "lost+found"), 0o000);
  try {
    const out = rf.listReportFiles();
    assert.ok(out.files.length > 0);
    assert.ok(!out.files.some(f => f.path.startsWith("lost+found")));
    const described = await rf.describeOutput(root, { remote: false });
    assert.ok(Array.isArray(described.output_files));
  } finally { chmodSync(join(root, "lost+found"), 0o755); }
});

// ── automatic retention ──────────────────────────────────────────────────────
test("pruneReports: deletes old run folders but always keeps the newest few of each kind, and touches nothing else", async () => {
  const { utimesSync, existsSync, rmSync } = await import("node:fs");
  const base = realpathSync(mkdtempSync(join(tmpdir(), "retention-")));
  const day = 86400, now = 2_000_000_000;
  const make = (name, ageDays, file = "r.txt") => {
    mkdirSync(join(base, name), { recursive: true });
    writeFileSync(join(base, name, file), "x");
    utimesSync(join(base, name), now - ageDays * day, now - ageDays * day);
  };
  make("audit-20260101-000000", 300); make("audit-20260201-000000", 200); make("audit-20260301-000000", 100); make("audit-20261201-000000", 5);
  make("inventory-20250101-000000", 900);                       // the only inventory run: old but the newest of its kind
  make("config-backup-2026-01-01-00-00-00", 400); make("config-backup-2026-12-01-00-00-00", 8);
  make("manual-notes", 900); make("audit-1", 900); make("audit-2026-final", 900); make("incident-2026-q1", 900);              // not run folders: never eligible
  writeFileSync(join(base, "loose-file.txt"), "x");
  symlinkSync(outside, join(base, "audit-20200101-000000"));    // symlinks are never followed or removed
  const saved = process.env.MCP_REPORTS_DIR;
  process.env.MCP_REPORTS_DIR = base;
  try {
    assert.deepEqual(rf.pruneReports({ maxAgeDays: 0, keepLatest: 1, nowSeconds: now }), [], "0 days means off");
    const removed = rf.pruneReports({ maxAgeDays: 30, keepLatest: 2, nowSeconds: now }).sort();
    assert.deepEqual(removed, ["audit-20260101-000000", "audit-20260201-000000"], "only old folders beyond the newest two of their kind");
    assert.ok(existsSync(join(base, "audit-20260301-000000")) && existsSync(join(base, "audit-20261201-000000")));
    assert.ok(existsSync(join(base, "inventory-20250101-000000")), "the newest of a kind survives however old");
    assert.ok(existsSync(join(base, "config-backup-2026-01-01-00-00-00")), "two config backups, keep 2: both stay");
    for (const stay of ["manual-notes", "audit-1", "loose-file.txt", "audit-20200101-000000"]) assert.ok(existsSync(join(base, stay)), stay);
    assert.ok(existsSync(join(outside, "secret.txt")), "nothing behind the symlink was touched");
    assert.deepEqual(rf.pruneReports({ maxAgeDays: 30, keepLatest: 1, nowSeconds: now }).sort(), ["audit-20260301-000000", "config-backup-2026-01-01-00-00-00"]);
  } finally { process.env.MCP_REPORTS_DIR = saved; }
});

test("retentionFromEnv: off by default, clamps nonsense, and never keeps fewer than one", () => {
  assert.deepEqual(rf.retentionFromEnv({}), { maxAgeDays: 0, keepLatest: 3 });
  assert.deepEqual(rf.retentionFromEnv({ MCP_REPORTS_MAX_AGE_DAYS: "45", MCP_REPORTS_KEEP_LATEST: "5" }), { maxAgeDays: 45, keepLatest: 5 });
  assert.deepEqual(rf.retentionFromEnv({ MCP_REPORTS_MAX_AGE_DAYS: "-3", MCP_REPORTS_KEEP_LATEST: "0" }), { maxAgeDays: 0, keepLatest: 1 });
  assert.deepEqual(rf.retentionFromEnv({ MCP_REPORTS_MAX_AGE_DAYS: "abc", MCP_REPORTS_KEEP_LATEST: "x" }), { maxAgeDays: 0, keepLatest: 3 });
});

test("the write audit folder inside reports/ is not reachable through the report tools", () => {
  const auditRoot = join(root, "audit_log");
  mkdirSync(auditRoot, { recursive: true });
  writeFileSync(join(auditRoot, "2026-12-12.jsonl"), '{"tool":"itam_delete_user"}\n');
  const before = process.env.MCP_WRITE_AUDIT_DIR;
  process.env.MCP_WRITE_AUDIT_DIR = auditRoot;
  try {
    assert.throws(() => rf.confineToReports("audit_log"), /reports/i);
    assert.throws(() => rf.confineToReports("audit_log/2026-12-12.jsonl"), /reports/i);
    assert.throws(() => rf.readReportChunk("audit_log/2026-12-12.jsonl"), /reports/i);
    assert.throws(() => rf.listReportFiles("audit_log"), /reports/i);
    assert.ok(!rf.listReportFiles().files.some(f => f.path.startsWith("audit_log")), "not listed");
    assert.ok(rf.listReportFiles().files.some(f => f.path.startsWith("audit-1/")), "real reports still are");
    process.env.MCP_WRITE_AUDIT_DIR = "reports/audit_log"; // the same folder, written the way the docs spell reports paths
    assert.throws(() => rf.readReportChunk("audit_log/2026-12-12.jsonl"), /reports/i);
  } finally {
    if (before === undefined) delete process.env.MCP_WRITE_AUDIT_DIR; else process.env.MCP_WRITE_AUDIT_DIR = before;
  }
});

test("private files in any letter case are never listed or archived", async () => {
  const { execFileSync } = await import("node:child_process");
  const dir = join(root, "priv");
  mkdirSync(join(dir, "sub"), { recursive: true });
  for (let i = 0; i < 14; i++) writeFileSync(join(dir, `f${i}.txt`), "x\n");
  for (const name of [".credentials.enc", ".CREDENTIALS.ENC", ".Credentials.Enc.lock", ".accounts.json", "fly-users.txt", "fly-app-token.txt"]) writeFileSync(join(dir, name), "secret");
  writeFileSync(join(dir, "sub", ".Credentials.ENC"), "secret");
  assert.equal(rf.isPrivateFileName(".CREDENTIALS.ENC"), true);
  assert.equal(rf.isPrivateFileName(".credentials.enc.unreadable-2026"), true);
  const listed = rf.listReportFiles("priv").files.map(f => f.path.toLowerCase());
  assert.ok(!listed.some(p => p.includes("credentials") || p.includes("accounts") || p.includes("token") || p.includes("fly-users")), listed.join(","));
  const out = await rf.describeOutput(dir, { remote: true });
  assert.ok(out.archive, "a big folder is archived");
  const members = execFileSync("tar", ["-tzf", join(root, out.archive.path)]).toString().toLowerCase();
  assert.ok(!/credentials|accounts|token|fly-users/.test(members), members);
  assert.ok(members.includes("f1.txt"));
});

test("a custom MCP_ACCOUNTS_FILE name is private too", () => {
  process.env.MCP_ACCOUNTS_FILE = "/somewhere/people-db.json";
  try {
    assert.equal(rf.isPrivateFileName("people-db.json"), true);
    assert.equal(rf.isPrivateFileName("PEOPLE-DB.json.tmp"), true);
    assert.equal(rf.isPrivateFileName("report.md"), false);
  } finally { delete process.env.MCP_ACCOUNTS_FILE; }
});
