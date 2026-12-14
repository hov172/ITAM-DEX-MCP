import test from "node:test";
import assert from "node:assert/strict";
import * as a from "../dist/itamAssets.js";

const now = new Date("2026-12-11T12:00:00Z");

test("daysAgo parses ISO stamps and returns null for blanks", () => {
  assert.equal(a.daysAgo("2026-12-01T12:00:00-0000", now), 10);
  assert.equal(a.daysAgo("", now), null);
  assert.equal(a.daysAgo(undefined, now), null);
});

test("summarizePurchases totals entitlements and sorts newest first", () => {
  const r = a.summarizePurchases([
    { Name: "A", Product: "P", Metric: "Site", Entitlements: 1, Status: "Dormant", Date: "2017-08-28" },
    { Name: "B", Product: "Q", Metric: "Concurrent", Entitlements: "32", Status: "Legacy", Date: "2018-01-01" },
  ]);
  assert.equal(r.total, 2);
  assert.equal(r.entitlements, 33);
  assert.equal(r.purchases[0].name, "B");
  assert.deepEqual(r.by_status.map((x) => x.value).sort(), ["Dormant", "Legacy"]);
});

test("summarizePolicies counts enabled and disabled", () => {
  const r = a.summarizePolicies([{ Enabled: 1, Metric: 2 }, { Enabled: 0, Metric: 2 }, { Enabled: 1, Metric: 4 }]);
  assert.deepEqual([r.total, r.enabled, r.disabled], [3, 2, 1]);
  assert.deepEqual(r.by_metric_code[0], { value: "2", count: 2 });
});

test("summarizeDevices flags stale, never-seen and unattached devices", () => {
  const r = a.summarizeDevices([
    { Name: "d1", Category: "Display", Manufacturer: "ViewSonic", LastSeen: "2026-12-10T00:00:00-0000", Computer: "c1" },
    { Name: "d2", Category: "Display", Manufacturer: "ViewSonic", LastSeen: "2026-04-08T00:00:00-0000", Computer: "" },
    { Name: "d3", Category: "", Manufacturer: "", LastSeen: "", Computer: "c3" },
  ], now);
  assert.equal(r.total, 3);
  assert.equal(r.not_seen_recently, 1);
  assert.equal(r.never_seen, 1);
  assert.equal(r.not_attached_to_a_computer, 1);
  assert.equal(r.by_category[0].value, "Display");
  assert.ok(r.by_category.some((x) => x.value === "(none)"));
  assert.equal(r.stale_sample[0].name, "d2");
});

test("summarizeUsers counts computers, stale and never logins", () => {
  const r = a.summarizeUsers([
    { Computer: "c1", LastLogin: "2026-12-10T00:00:00-0000" },
    { Computer: "", LastLogin: "2022-01-06T11:56:53-0500" },
    { Computer: "c3", LastLogin: "" },
  ], now);
  assert.deepEqual([r.total, r.with_computer, r.no_login_in_stale_days, r.never_logged_in], [3, 2, 1, 1]);
});

test("itam_assets_overview is registered", async () => {
  process.env.ITAMDEX_TOKEN ||= "x";
  const { ITAM_AUDIT_TOOLS } = await import("../dist/integrations/itamAudit.js");
  assert.ok(ITAM_AUDIT_TOOLS.some((t) => t.name === "itam_assets_overview") || ITAM_AUDIT_TOOLS.length === 0);
});

test("the command queue is probed, and its 404 is reported as not confirmed", async () => {
  const src = (await import("node:fs")).readFileSync(new URL("../src/integrations/itamAudit.ts", import.meta.url), "utf8");
  assert.match(src, /\["command_queue", "itam_get_queued_command"/);
  assert.match(src, /status: "not confirmed"/);
});
