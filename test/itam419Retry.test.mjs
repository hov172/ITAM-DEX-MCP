// ITAM answers 419 to some requests under parallel load: reads retry, writes never do.
import http from "node:http";
const hits = { read: 0, readAlways: 0, write: 0 };
let active = 0, maxActive = 0;
const srv = http.createServer((req, res) => {
  const send = (code, body = "{}") => { res.writeHead(code, { "content-type": "application/json" }); res.end(body); };
  if (req.method === "GET" && req.url.startsWith("/api/v2/computer/items/FLAKY")) return send(++hits.read <= 2 ? 419 : 200, '{"ident":"FLAKY"}');
  if (req.method === "GET" && req.url.startsWith("/api/v2/computer/items/ALWAYS")) { hits.readAlways++; return send(419); }
  if (req.method === "POST") { hits.write++; return send(419); }
  if (req.url.startsWith("/api/v2/computer/items/SLOW")) { active++; maxActive = Math.max(maxActive, active); return setTimeout(() => { active--; send(200, "{}"); }, 40); }
  send(200, "[]");
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
process.env.ITAM_TEST_MODE = "true";
process.env.SIMPLEMDM_API_KEY = "test-dummy-key";
process.env.ITAMDEX_BASE_URL = `http://127.0.0.1:${srv.address().port}/api/v2`;
process.env.ITAMDEX_TOKEN = "h.e30.s";
process.env.ITAM_ALLOW_WRITES = "true";

import { test, after } from "node:test";
import assert from "node:assert/strict";
const m = await import("../dist/integrations/itamdex.js");
after(() => srv.close());

test("a read that gets 419 twice is retried and succeeds", async () => {
  const r = await m.itamHandler("itam_get_computer")({ computer_id: "FLAKY" });
  assert.equal(r.ident, "FLAKY");
  assert.equal(hits.read, 3);
});

test("a read that always gets 419 gives up with the credentials error after the retries", async () => {
  await assert.rejects(m.itamHandler("itam_get_computer")({ computer_id: "ALWAYS" }), /HTTP 419 even after retries/);
  assert.equal(hits.readAlways, 4, "1 try + 3 retries");
});

test("a write that gets 419 is sent exactly once", async () => {
  await assert.rejects(m.itamHandler("itam_create_computer")({ body: { name: "x" } }), /HTTP 419/);
  assert.equal(hits.write, 1);
});

test("requests to ITAM are capped in flight, however many callers ask at once", async () => {
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => m.itamHandler("itam_get_computer")({ computer_id: "SLOW" + i })));
  assert.equal(results.length, 20, "every call completes: none is dropped while waiting for a slot");
  assert.ok(maxActive >= 2, `some parallelism is kept (saw ${maxActive})`);
  assert.ok(maxActive <= 4, `never more than 4 at once (saw ${maxActive})`);
});
