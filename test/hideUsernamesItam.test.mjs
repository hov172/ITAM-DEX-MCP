// With hiding on, the server learns the ITAM/DEX user list before the first result goes out, so a login is
// hidden under any column name or SQL alias, not only under the known user fields.
import http from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, after } from "node:test";
import assert from "node:assert/strict";

const USERS = [
  { id: "17", userID: "adm_kpatel", userName: "Kiran Patel", userDomain: "ADMIN" },
  { id: "18", userID: "stu_lee", userName: "Ann Lee", userDomain: "STUDENTS" },
];
let userListCalls = 0;
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  res.writeHead(200, { "content-type": "application/json" });
  if (u.pathname.startsWith("/api/v2/user/items")) {
    userListCalls++;
    const offset = Number(u.searchParams.get("offset") ?? 0);
    return res.end(JSON.stringify(offset === 0 ? USERS : []));
  }
  res.end("[]");
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
after(() => srv.close());

process.env.ITAM_TEST_MODE = "true";
process.env.SIMPLEMDM_API_KEY = "dummy-key";
process.env.ITAMDEX_BASE_URL = `http://127.0.0.1:${srv.address().port}/api/v2`;
process.env.ITAMDEX_TOKEN = "h.e30.s";
// The filter also learns names from any users.csv under the reports folder. An empty one keeps this test
// from picking up a real person (for example one named "admin") from the machine's own reports.
process.env.MCP_REPORTS_DIR = mkdtempSync(join(tmpdir(), "hide-itam-"));
process.env.MCP_HIDE_USERNAMES = "1";
process.env.MCP_HIDE_USERNAMES_KEY = "k".repeat(32);

const { withHiddenUsernames } = await import("../dist/index.js");
const call = (name, inner) => withHiddenUsernames(inner)({ params: { name, arguments: {} } }, {});

test("an SQL alias the filter does not know is hidden on the first call", async () => {
  const rows = [{ "Admin Account": "adm_kpatel", Who: "Kiran Patel", Domain: "ADMIN" }];
  const r = await call("itam_query", async () => ({ content: [{ type: "text", text: JSON.stringify({ rows }) }] }));
  const text = r.content[0].text;
  assert.doesNotMatch(text, /adm_kpatel|Kiran Patel/);
  assert.match(text, /"Domain":"ADMIN"/, "the domain is not a person");
});

test("the user list is loaded once, not on every call", async () => {
  await call("itam_query", async () => ({ content: [{ type: "text", text: '{"rows":[{"x":"stu_lee"}]}' }] }));
  const r = await call("itam_query", async () => ({ content: [{ type: "text", text: '{"rows":[{"x":"stu_lee"}]}' }] }));
  assert.doesNotMatch(r.content[0].text, /stu_lee/);
  assert.equal(userListCalls, 1);
});
