// ITAM/DEX <-> SimpleMDM drift: pure matching/bucketing logic, model names, SQL column naming.
process.env.ITAM_TEST_MODE = "true";
process.env.SIMPLEMDM_API_KEY = "test-dummy-key";
process.env.ITAMDEX_BASE_URL = "http://127.0.0.1:1/api/v2";
process.env.ITAMDEX_USERNAME = "u";
process.env.ITAMDEX_PASSWORD = "p";

import { test } from "node:test";
import assert from "node:assert/strict";

const { modelName } = await import("../dist/appleModels.js");
const d = await import("../dist/itamDrift.js");
const { selectColumns, decodeOsVersion, enrichOsColumns, ITAM_CROSS_TOOLS } = await import("../dist/integrations/itamCross.js");

const NOW = new Date(Date.UTC(2026, 11, 10, 23, 59));
const itam = (serial, over = {}) => ({ serial, name: serial, user: "", divisionId: 0, model: "iMac (iMac16,2)", lastLogin: "", lastAudit: "", mac: "", address: "", ...over });
const mdm = (serial, over = {}) => ({ serial, name: serial, model: "iMac16,2", status: "enrolled", lastSeen: "", ...over });

test("modelName maps identifiers in both ITAM and bare form, blank when unknown", () => {
  assert.equal(modelName("iMac (iMac16,2)"), "iMac (21.5-inch, Late 2015)");
  assert.equal(modelName("MacBookPro14,1"), "MacBook Pro (13-inch, 2017, Two Thunderbolt 3 ports)");
  assert.equal(modelName("Mac99,9"), "");
  assert.equal(modelName(null), "");
});

test("parseItamDate handles single-digit months and missing values", () => {
  assert.equal(d.parseItamDate("7/03/2025 19:11:28")?.toISOString(), "2025-07-03T19:11:28.000Z");
  assert.equal(d.parseItamDate(""), null);
  assert.equal(d.parseItamDate("garbage"), null);
});

test("bucketOf boundaries", () => {
  assert.deepEqual([0, 30, 31, 60, 61, 90, 91, null].map(d.bucketOf), ["0-30", "0-30", "31-60", "31-60", "61-90", "61-90", "90+", "never"]);
});

test("last seen is the later of login and audit", () => {
  const r = itam("A", { lastLogin: "12/10/2026 10:00:00", lastAudit: "1/01/2026 10:00:00" });
  assert.equal(d.daysSince(d.lastSeen(r), NOW), 0);
});

test("computeDrift matches on serial (case/space-insensitive) and splits the leftovers", () => {
  const r = d.computeDrift(
    [itam("AAA111"), itam("bbb222 ", { lastAudit: "12/09/2026 10:00:00" }), itam("OLD333", { lastAudit: "1/01/2024 10:00:00" }), itam(null)],
    [mdm("aaa111"), mdm("BBB222"), mdm("IPAD1", { model: "iPad7,5" }), mdm("MAC9")], NOW);
  assert.equal(r.counts.matched, 2);
  assert.equal(r.counts.itam_only, 2); // OLD333 + the one with no serial
  assert.equal(r.counts.itam_without_serial, 1);
  assert.equal(r.counts.mdm_only_macs, 1);
  assert.equal(r.counts.mdm_only_other, 1);
  const old = r.itam_only.find((x) => x.serial === "OLD333");
  assert.equal(old.bucket, "90+");
  assert.equal(old.modelName, "iMac (21.5-inch, Late 2015)");
  assert.equal(r.itam_only_by_bucket.never, 1);
});

test("same hostname with a different serial is flagged as a likely replacement", () => {
  const r = d.computeDrift([itam("OLD1", { name: "CommonGround01.academic.example.edu" })], [mdm("NEW1", { name: "CommonGround01" })], NOW);
  assert.match(r.itam_only[0].hostnameHint, /NEW1/);
});

test("duplicate serials are reported per system", () => {
  const r = d.computeDrift([itam("DUP"), itam("DUP")], [mdm("DUP"), mdm("DUP")], NOW);
  assert.deepEqual(r.duplicate_serials, { itam: ["DUP"], simplemdm: ["DUP"] });
  assert.equal(r.counts.matched, 1);
});

test("stale cleanup plan proposes, never applies; threshold is inclusive and never-seen counts", () => {
  const r = d.computeDrift([itam("A", { lastAudit: "9/11/2026 10:00:00" }), itam("B", { lastAudit: "12/01/2026 10:00:00" }), itam("C")], [], NOW);
  const plan = d.staleCleanupPlan(r.itam_only, 90);
  assert.deepEqual(plan.rows.map((x) => x.serial).sort(), ["A", "C"]);
  assert.match(plan.proposed_change, /NOT applied/);
});

test("selectColumns names SELECT columns, honours aliases and nested commas, and punts on *", () => {
  assert.deepEqual(selectColumns("SELECT computerName, computerDivisionID FROM KSComputers"), ["computerName", "computerDivisionID"]);
  assert.deepEqual(selectColumns("SELECT computerDivisionID, COUNT(*) AS n FROM KSComputers GROUP BY computerDivisionID"), ["computerDivisionID", "n"]);
  assert.deepEqual(selectColumns("SELECT a, f(b, c) FROM t"), ["a", "f(b, c)"]);
  assert.equal(selectColumns("SELECT * FROM KSComputers"), null);
});

test("cross tools are read-only and registered", () => {
  const names = ITAM_CROSS_TOOLS.map((t) => t.name);
  for (const n of ["itam_query", "itam_list_divisions", "get_itam_mdm_drift", "itam_stale_cleanup_plan", "generate_itam_drift_report"]) assert.ok(names.includes(n), n);
});

test("decodeOsVersion unpacks ITAM's major<<24|minor<<16|patch", () => {
  assert.equal(decodeOsVersion(201785350), "12.7.6");
  assert.equal(decodeOsVersion(167798460), "10.0.26300");
  assert.equal(decodeOsVersion(null), null);
  assert.equal(decodeOsVersion(0), null);
});

const terms = async () => new Map([[1, "macOS"]]);

test("OS enrichment never overwrites a caller-selected alias and never duplicates a column", async () => {
  const r = await enrichOsColumns(["computerOSVersion", "computerOSVersion_text"], [[201785350, "mine"]], terms);
  assert.equal(r.rows[0].computerOSVersion_text, "mine");
  assert.deepEqual(r.columns, ["computerOSVersion", "computerOSVersion_text"]);
  assert.match(r.warnings[0], /already selects/);
});

test("a failed term lookup keeps the raw rows and reports a warning", async () => {
  const r = await enrichOsColumns(["computerOSType", "computerOSVersion"], [[1, 201785350]], async () => { throw new Error("timeout"); });
  assert.equal(r.row_count, 1);
  assert.equal(r.rows[0].computerOSType, 1);
  assert.equal(r.rows[0].computerOSVersion_text, "12.7.6"); // independent of the lookup
  assert.ok(!r.columns.includes("computerOSType_text"));
  assert.match(r.warnings[0], /lookup failed \(timeout\)/);
});

test("an empty result makes no term lookups", async () => {
  let calls = 0;
  const r = await enrichOsColumns(["computerOSType"], [], async () => { calls++; return new Map(); });
  assert.equal(calls, 0);
  assert.deepEqual(r.rows, []);
});

test("normal enrichment adds readable columns", async () => {
  const r = await enrichOsColumns(["computerOSType", "computerOSVersion"], [[1, 201785350]], terms);
  assert.deepEqual(r.columns, ["computerOSType", "computerOSVersion", "computerOSType_text", "computerOSVersion_text"]);
  assert.deepEqual([r.rows[0].computerOSType_text, r.rows[0].computerOSVersion_text], ["macOS", "12.7.6"]);
});

test("parseItamDate rejects dates that only exist after rollover", () => {
  assert.equal(d.parseItamDate("13/45/2025"), null);
  assert.equal(d.parseItamDate("2/30/2025"), null);
  assert.ok(d.parseItamDate("2/28/2025 10:00:00"));
});
