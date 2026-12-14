// The ITAM-only server: its tool list, the write gate and the allow list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ENTRY = new URL("../dist/index.js", import.meta.url).pathname;

/** Start the server on stdio, send the requests, return the replies keyed by id. */
function talk(requests, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ENTRY], {
      env: { PATH: process.env.PATH, ITAMDEX_TOKEN: "h.e30.s", MCP_WRITE_AUDIT_DIR: mkdtempSync(join(tmpdir(), "itam-audit-")), ...env },
      stdio: ["pipe", "pipe", "ignore"],
    });
    const replies = {};
    let buf = "";
    child.stdout.on("data", (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        const m = JSON.parse(line);
        if (m.id != null) replies[m.id] = m;
        if (Object.keys(replies).length === requests.length + 1) { child.kill(); resolve(replies); }
      }
    });
    child.on("error", reject);
    setTimeout(() => { child.kill(); reject(new Error("timed out")); }, 15_000);
    const init = { jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "1" } } };
    child.stdin.write(JSON.stringify(init) + "\n");
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    for (const r of requests) child.stdin.write(JSON.stringify(r) + "\n");
  });
}

const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
const call = (id, name, args) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });

test("lists only ITAM tools and nothing that needs SimpleMDM", async () => {
  const r = await talk([list]);
  const names = r[1].result.tools.map((t) => t.name);
  assert.ok(names.length > 150, `got ${names.length}`);
  assert.deepEqual(names.filter((n) => !n.startsWith("itam_")).sort(), ["export_itam_report", "generate_itam_audit_report"]);
  for (const n of ["get_itam_mdm_drift", "generate_itam_drift_report", "itam_stale_cleanup_plan", "list_devices", "wipe_device"]) assert.ok(!names.includes(n), n);
  assert.ok(!r[1].result.tools.some((t) => /simplemdm|munkireport/i.test(t.name + t.description)));
});

test("write tools are tagged with their risk tier and carry dry_run", async () => {
  const r = await talk([list]);
  const del = r[1].result.tools.find((t) => t.name === "itam_delete_computer");
  assert.match(del.description, /\[risk tier: (high|critical)\]/);
  assert.ok(del.inputSchema.properties.dry_run && del.inputSchema.properties.confirm_token);
  assert.equal(del.annotations.readOnlyHint, false);
  assert.equal(r[1].result.tools.find((t) => t.name === "itam_list_computers").annotations.readOnlyHint, true);
});

test("a write is refused while writes are off", async () => {
  const r = await talk([call(1, "itam_delete_computer", { computer_id: "abc" })]);
  assert.equal(r[1].result.isError, true);
});

test("with writes on, a high-tier write is only planned until a confirm token is used", async () => {
  const r = await talk([call(1, "itam_delete_computer", { computer_id: "abc" })], { ITAM_ALLOW_WRITES: "true" });
  const body = JSON.parse(r[1].result.content[0].text);
  assert.equal(body.write_gate, "confirmation_required");
  assert.equal(body.executed, false);
  assert.ok(body.confirm_token);
});

test("dry_run returns a plan and executes nothing", async () => {
  const r = await talk([call(1, "itam_delete_computer", { computer_id: "abc", dry_run: true })], { ITAM_ALLOW_WRITES: "true" });
  assert.equal(JSON.parse(r[1].result.content[0].text).write_gate, "dry_run");
});

test("the allow list trims the tool list and blocks calls to everything else", async () => {
  const r = await talk([list, call(2, "itam_list_users", {})], { ITAM_TOOL_ALLOWLIST: "itam_list_computers,itam_check_*" });
  assert.deepEqual(r[1].result.tools.map((t) => t.name).sort(), ["itam_check_permissions", "itam_check_report", "itam_list_computers"]);
  assert.match(r[2].result.content[0].text, /not exposed/);
});

test("refuses to start without ITAM credentials", async () => {
  const code = await new Promise((res) => spawn(process.execPath, [ENTRY], { env: { PATH: process.env.PATH }, stdio: "ignore" }).on("exit", res));
  assert.notEqual(code, 0);
});
