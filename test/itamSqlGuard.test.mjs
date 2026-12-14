// POST /sql/query is treated as a read, so what is sent must be what was checked (audit 0.41.3).
import http from "node:http";
const seen = [];
const srv = http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { seen.push(`${req.method} ${req.url} ${b}`); res.writeHead(200, { "content-type": "application/json" }); res.end("[]"); });
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
process.env.ITAM_TEST_MODE = "true";
process.env.SIMPLEMDM_API_KEY = "test-dummy-key";
process.env.ITAMDEX_BASE_URL = `http://127.0.0.1:${srv.address().port}/api/v2`;
process.env.ITAMDEX_TOKEN = "h.e30.s";

import { test, after } from "node:test";
import assert from "node:assert/strict";
const m = await import("../dist/integrations/itamdex.js");
after(() => srv.close());
const sql = m.itamHandler("itam_post_an_sql_query");

test("a base64 body cannot smuggle a write statement past the read-only check", async () => {
  const evil = Buffer.from("DELETE FROM KSComputers").toString("base64");
  await assert.rejects(sql({ body: "select 1", body_base64: evil }), /body_base64 is not accepted/);
  assert.equal(seen.length, 0, "nothing reached ITAM");
});

test("every query/sql field of an object body is checked", async () => {
  await assert.rejects(sql({ body: { query: "select 1", sql: "delete from KSComputers" } }), /single read-only statement/);
  await assert.rejects(sql({ body: {} }), /needs a query or sql/);
  assert.equal(seen.length, 0);
});

test("a plain select still goes through", async () => {
  await sql({ body: "select 1" });
  assert.equal(seen.length, 1);
});

test("path parameters made only of dots are refused", async () => {
  await assert.rejects(m.itamHandler("itam_get_computer")({ computer_id: ".." }), /simple identifier/);
  await assert.rejects(m.itamHandler("itam_get_computer")({ computer_id: "." }), /simple identifier/);
});

test("selectColumns: EXTRACT(.. FROM ..) stays inside the list, bare aliases are used", async () => {
  const { selectColumns } = await import("../dist/integrations/itamCross.js");
  assert.deepEqual(selectColumns("SELECT EXTRACT(YEAR FROM d) y, COUNT(*) n FROM t"), ["y", "n"]);
  assert.deepEqual(selectColumns("SELECT a, b AS bee FROM t"), ["a", "bee"]);
  assert.equal(selectColumns("SELECT * FROM t"), null);
});
