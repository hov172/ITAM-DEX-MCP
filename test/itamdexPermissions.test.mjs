// ITAM/DEX permission awareness against a local mock: probe 403 → hidden, scope claim → hidden, call-time 403 remembered.
import http from "node:http";
const seen = [];
const srv = http.createServer((req, res) => {
  seen.push(`${req.method} ${req.url}`);
  const denied = req.url.startsWith("/api/v2/product") || req.url.startsWith("/api/v2/purchase/items/NOPE");
  res.writeHead(denied ? 403 : 200, { "content-type": "application/json" });
  res.end(denied ? "{}" : "[]");
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;

process.env.ITAM_TEST_MODE = "true";
process.env.SIMPLEMDM_API_KEY = "test-dummy-key";
process.env.ITAMDEX_BASE_URL = `http://127.0.0.1:${srv.address().port}/api/v2`;
process.env.ITAMDEX_TOKEN = jwt({ scope: ["table.computer.view", "table.purchase.view", "table.purchase.read"] });
process.env.ITAM_ALLOW_WRITES = "true";

import { test, after } from "node:test";
import assert from "node:assert/strict";
const m = await import("../dist/integrations/itamdex.js");
after(() => srv.close());

test("token scope hides tools whose table right is missing", () => {
  assert.equal(m.itamToolVisible("itam_list_computers"), true);
  assert.equal(m.itamToolVisible("itam_list_users"), false, "no table.user.view");
  assert.equal(m.itamToolVisible("itam_modify_computer"), false, "view only, no modify");
  assert.equal(m.itamToolVisible("itam_get_computer"), false, "view lists records but one record's detail needs read");
  assert.equal(m.itamToolVisible("itam_list_remediation_scripts"), true, "unknown right stays visible");
});

test("probe sends only GETs and reports per-resource access", async () => {
  const r = await m.probeItamPermissions();
  assert.ok(seen.length > 0 && seen.every((s) => s.startsWith("GET ")), seen.join(", "));
  assert.equal(r.read_access.product, "denied");
  assert.equal(r.read_access.computer, "allowed");
  assert.ok(r.hidden_tools.includes("itam_list_products"));
  assert.ok(r.hidden_tools.includes("itam_get_product"));
});

test("a 403 on one record does not hide the tool for every other record", async () => {
  assert.equal(m.itamToolVisible("itam_get_purchase"), true);
  await assert.rejects(m.itamHandler("itam_get_purchase")({ purchase_id: "NOPE" }), /lacks permission \(needs table\.purchase\.read\)/);
  assert.equal(m.itamToolVisible("itam_get_purchase"), true, "a record-level 403 is not remembered");
});

test("dry-run plan names the request without sending it", () => {
  const before = seen.length;
  const plan = m.itamPlan("itam_modify_computer", { computer_id: "C1", body: { x: 1 } });
  assert.equal(plan.request.method, "PATCH");
  assert.match(plan.request.url, /\/computer\/items\/C1$/);
  assert.equal(seen.length, before);
});

test("a token whose scope is database tags (not rights) does not hide anything", async () => {
  // Shape of a real ITAM/DEX token: scope is a comma list of tags, plus admin/guest flags.
  const tagToken = jwt({ iss: "KS", admin: true, scope: "kswbkprm1,dbasprod1,dbasmaid1", rlg: "api" });
  const { spawnSync } = await import("node:child_process");
  const out = spawnSync(process.execPath, ["--input-type=module", "-e",
    `const m=await import("./dist/integrations/itamdex.js");console.log(m.itamToolVisible("itam_list_users"),m.itamToolVisible("itam_modify_computer"))`],
    { env: { ...process.env, ITAMDEX_TOKEN: tagToken }, encoding: "utf8" });
  assert.equal(out.stdout.trim(), "true true", out.stderr);
});
