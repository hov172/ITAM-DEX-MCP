// Review round 4: list answers that are not lists, long Retry-After, and 419 on the credential check.
import http from "node:http";
const hits = { retryAfter: 0, flaky: 0, always: 0, notList: 0 };
const srv = http.createServer((req, res) => {
  const send = (code, body = "[]", headers = {}) => { res.writeHead(code, { "content-type": "application/json", ...headers }); res.end(body); };
  if (req.url.startsWith("/api/v2/computer/items")) { hits.notList++; return send(200, '{"proxy":"sign-in"}'); }
  if (req.url.startsWith("/flaky/report/items")) return send(++hits.flaky <= 2 ? 419 : 200);
  if (req.url.startsWith("/always/report/items")) { hits.always++; return send(419); }
  if (req.url.startsWith("/slow")) { hits.retryAfter++; return send(429, "{}", { "retry-after": "120" }); }
  send(200);
});
await new Promise(r => srv.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${srv.address().port}`;
process.env.ITAM_TEST_MODE = "true";
process.env.SIMPLEMDM_API_KEY = "test-dummy-key";
process.env.ITAMDEX_BASE_URL = `${base}/api/v2`;
process.env.ITAMDEX_TOKEN = "h.e30.s";

import { test, after } from "node:test";
import assert from "node:assert/strict";
const { listAllPages } = await import("../dist/integrations/itamCross.js");
const { fetchWithRetry } = await import("../dist/http.js");
const { verifyCredentials } = await import("../dist/credentialCheck.js");
after(() => srv.close());

test("a list call whose answer is not a list throws instead of reporting an empty, complete list", async () => {
  await assert.rejects(() => listAllPages("itam_list_computers", {}), /did not return a list/);
  assert.equal(hits.notList, 1);
});

test("a Retry-After longer than the wait budget is returned at once, not retried early", async () => {
  const res = await fetchWithRetry("itam", `${base}/slow`, { method: "GET" });
  assert.equal(res.status, 429);
  assert.equal(hits.retryAfter, 1, "no early retries");
});

test("credential check: a 419 that clears is retried and accepted", async () => {
  const got = await verifyCredentials({ ITAMDEX_TOKEN: "h.e30.s" }, { itamUrl: `${base}/flaky` });
  assert.deepEqual(got, {});
  assert.equal(hits.flaky, 3);
});

test("credential check: a persistent 419 is reported as inconclusive, after bounded retries", async () => {
  const got = await verifyCredentials({ ITAMDEX_TOKEN: "h.e30.s" }, { itamUrl: `${base}/always` });
  assert.match(got.error, /rejected this login or is throttling/);
  assert.equal(hits.always, 3);
});
