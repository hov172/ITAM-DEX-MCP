// ITAM/DEX software audit, license compliance, report-row merging and user connections (pure logic).
process.env.ITAM_TEST_MODE = "true";
process.env.SIMPLEMDM_API_KEY = "test-dummy-key";
process.env.ITAMDEX_BASE_URL = "http://127.0.0.1:1/api/v2";
process.env.ITAMDEX_USERNAME = "u";
process.env.ITAMDEX_PASSWORD = "p";

import { test } from "node:test";
import assert from "node:assert/strict";

const s = await import("../dist/itamSoftware.js");
const { ITAM_AUDIT_TOOLS } = await import("../dist/integrations/itamAudit.js");
const NOW = new Date(Date.UTC(2026, 11, 10, 23, 59));

test("mergeColumnRows rebuilds rows from one-array-per-column, ordered by row index", () => {
  const cols = [{ code: "name", name: "Name" }, { code: "ownd", name: "Entitled" }];
  const rows = s.mergeColumnRows(cols, [
    [{ ident: "10", type: "row", name: "B" }, { ident: "2", type: "row", name: "A" }],
    [{ ident: "2", type: "row", entitled: 5 }, { ident: "10", type: "row", entitled: 7 }], // value key is a readable name, not the column code
  ]);
  assert.deepEqual(rows, [{ Name: "A", Entitled: 5 }, { Name: "B", Entitled: 7 }]);
});

test("mergeColumnRows keeps duplicate column names apart and honours maxRows", () => {
  const cols = [{ code: "a", name: "Count" }, { code: "b", name: "Count" }];
  const rows = s.mergeColumnRows(cols, [[{ ident: "0", a: 1 }, { ident: "1", a: 3 }], [{ ident: "0", b: 2 }, { ident: "1", b: 4 }]], 1);
  assert.deepEqual(rows, [{ "Count (a)": 1, "Count (b)": 2 }]);
});

test("mergeColumnRows records a missing value as null", () => {
  const rows = s.mergeColumnRows([{ code: "x", name: "X" }], [[{ ident: "0" }]]);
  assert.deepEqual(rows, [{ X: null }]);
});

test("classifyCompliance uses Deficit/Surplus, falls back to Entitled vs Consumed", () => {
  assert.equal(s.classifyCompliance({ Deficit: 3, Surplus: 0 }), "under-licensed");
  assert.equal(s.classifyCompliance({ Deficit: 0, Surplus: 4 }), "over-licensed");
  assert.equal(s.classifyCompliance({ Deficit: 0, Surplus: 0, Entitled: 5, Consumed: 5 }), "compliant");
  assert.equal(s.classifyCompliance({ Deficit: 0, Surplus: 0, Entitled: 0, Consumed: 0 }), "no-data");
  assert.equal(s.classifyCompliance({ Entitled: 2, Consumed: 9 }), "under-licensed");
  assert.equal(s.classifyCompliance({ Entitled: 9, Consumed: 2 }), "over-licensed");
});

test("summarizeCompliance counts statuses and totals", () => {
  const r = s.summarizeCompliance([{ Deficit: 2, Surplus: 0 }, { Deficit: 0, Surplus: 5 }, { Deficit: 0, Surplus: 0, Entitled: 1, Consumed: 1 }]);
  assert.deepEqual([r.products, r.under_licensed, r.over_licensed, r.compliant, r.total_deficit, r.total_surplus], [3, 1, 1, 1, 2, 5]);
  assert.equal(r.rows[0].Status, "under-licensed");
});

const prod = (name, installs, over = {}) => ({ name, version: "", publisher: "P", installs, status: 2, category: "", endLife: "", supportEnd: "", ...over });

test("summarizeProducts ranks installs and flags end-of-life / support-ended software still installed", () => {
  const r = s.summarizeProducts([
    prod("A", 5), prod("B", 50), prod("Gone", 3, { endLife: "1/01/2020 00:00:00" }), prod("OldSupport", 9, { supportEnd: "6/01/2025 00:00:00" }),
    prod("Future", 4, { endLife: "1/01/2030 00:00:00" }), prod("Unused", 0, { endLife: "1/01/2020 00:00:00" }),
  ], NOW, 3);
  assert.deepEqual(r.top_installed.map((p) => p.name), ["B", "OldSupport", "A"]);
  assert.deepEqual(r.end_of_life_installed.map((p) => p.name), ["Gone"]);
  assert.deepEqual(r.support_ended_installed.map((p) => p.name), ["OldSupport"]);
  assert.equal(r.installed_products, 5);
  assert.equal(r.total_installs, 71);
});

test("summarizeProducts rolls installs up by publisher and category", () => {
  const r = s.summarizeProducts([prod("A", 5, { publisher: "X", category: "Web" }), prod("B", 7, { publisher: "X", category: "Web" }), prod("C", 1, { publisher: "" })], NOW);
  assert.deepEqual(r.top_publishers[0], { publisher: "X", products: 2, installs: 12 });
  assert.equal(r.top_publishers.at(-1).publisher, "(unknown)");
  assert.deepEqual(r.top_categories[0], { category: "Web", installs: 12 });
});

test("summarizeLicensees matches policy ids by prefix and counts stale and never-used seats", () => {
  const names = new Map([["04000028BAADEC5000000000", "Adobe CC"]]);
  const r = s.summarizeLicensees([
    { computerId: "a", policyId: "04000028BAADEC5000", lastUsed: "1/01/2025 00:00:00", entitlements: 1 },
    { computerId: "b", policyId: "04000028BAADEC5000", lastUsed: "12/01/2026 00:00:00", entitlements: 1 },
    { computerId: "c", policyId: "04000028BAADEC5000", lastUsed: "", entitlements: 1 },
  ], names, NOW, 180);
  assert.deepEqual(r.policies[0], { policy_id: "04000028BAADEC5000", policy: "Adobe CC", seats: 3, stale: 1, never_used: 1 });
});

test("summarizeConnections finds unassigned machines, shared users and stale assignments", () => {
  const m = (name, user, lastLogin) => ({ name, user, lastLogin, division: "D", manufacturer: "Apple" });
  const r = s.summarizeConnections([m("a", "jo", "12/09/2026 10:00:00"), m("b", "jo", "1/01/2024 10:00:00"), m("c", "", ""), m("d", "sam", "")], NOW, 90);
  assert.equal(r.without_user, 1);
  assert.equal(r.distinct_users, 2);
  assert.deepEqual(r.shared_accounts, []);
  assert.deepEqual(r.users_with_multiple_computers, [{ user: "jo", computers: 2, names: ["a", "b"] }]);
  assert.equal(r.stale_user_assignments, 2); // b (old) and d (never)
});

test("audit tools are registered", () => {
  const names = ITAM_AUDIT_TOOLS.map((t) => t.name);
  for (const n of ["itam_report_options", "itam_build_custom_report", "itam_create_custom_report", "itam_report_catalog", "itam_report_data", "export_itam_report", "itam_license_compliance", "itam_software_audit", "itam_user_connections", "generate_itam_audit_report"]) assert.ok(names.includes(n), n);
});

test("a generic or very widely used account is reported as shared, not as a person", () => {
  const m = (name, user) => ({ name, user, lastLogin: "12/09/2026 10:00:00", division: "D", manufacturer: "Apple" });
  const lab = Array.from({ length: 30 }, (_, i) => m(`lab${i}`, "mdoe"));
  const r = s.summarizeConnections([...lab, m("k1", "user"), m("k2", "user"), m("x", "jo")], NOW);
  assert.deepEqual(r.shared_accounts, [{ user: "mdoe", computers: 30 }, { user: "user", computers: 2 }]);
  assert.equal(r.distinct_users, 1);
  assert.deepEqual(r.users_with_multiple_computers, []);
});

test("fieldKey turns a column name into the rows endpoint's field name", () => {
  assert.equal(s.fieldKey("Entitled"), "entitled");
  assert.equal(s.fieldKey("Unique Users"), "unique_users");
  assert.equal(s.fieldKey("Size (bytes)"), "size_bytes");
  assert.equal(s.fieldKey("  Peak Usage "), "peak_usage");
});

test("splitShow cuts the show string into 4-character column codes", () => {
  assert.deepEqual(s.splitShow("namevverdpctttastevnlstucdet"), ["name", "vver", "dpct", "ttas", "tevn", "lstu", "cdet"]);
  assert.deepEqual(s.splitShow(""), []);
});

const input = { moduleId: "24200", moduleName: "Compliance (PROD)", category: "prch", range: "py", columns: ["name", "ownd", "dply"], title: "My Compliance", notes: "n & n" };

test("buildTemplateBody follows ITAM's own template shape and encodes the report in the uri", () => {
  const t = s.buildTemplateBody(input);
  assert.deepEqual([t.name, t.moduleid, t.range, t.frequency, t.overwrite], ["My Compliance", "24200", "py", "n", 1]);
  const q = new URL(t.uri.replace("kcfg:///", "http://x/")).searchParams;
  assert.deepEqual([q.get("id"), q.get("time"), q.get("show"), q.get("slices"), q.get("title"), q.get("notes")], ["24200", "py", "nameownddply", ":", "My Compliance", "n & n"]);
  assert.ok(!t.uri.includes("+"), "spaces are %20, not +");
});

test("validateCustomReport flags a bad range, missing title/columns, bad code length, and unseen columns", () => {
  assert.deepEqual(s.validateCustomReport(input, new Set(["name", "ownd", "dply"])), []);
  const p = s.validateCustomReport({ ...input, title: " ", range: "zz", columns: ["na", "zzzz"] }, new Set(["name"])).join(" | ");
  assert.match(p, /title is required/);
  assert.match(p, /unknown time range "zz"/);
  assert.match(p, /must be 4 characters: na/);
  assert.match(p, /not seen in any saved report.*zzzz/);
  assert.match(s.validateCustomReport({ ...input, columns: [] }, new Set()).join(), /at least one column/);
});

test("every time range has a label", () => {
  for (const k of ["td", "pw", "tm", "pm", "tq", "ty", "py", "y", "e"]) assert.ok(s.TIME_RANGES[k], k);
});
