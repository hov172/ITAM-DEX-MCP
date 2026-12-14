import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { createUsernameHider, hideUsernamesEnabled } = await import("../dist/safety/hideUsernames.js");
const KEY = "k".repeat(32);

test("replaces user fields with the same stable code every time", () => {
  const h = createUsernameHider(KEY);
  const a = h.redact({ data: [{ attributes: { UserName: "jsmith", FullName: "Jane Smith", PrimaryEmail: "jane@corp.com" } }] });
  const b = h.redact({ username: "JSmith" });
  const text = JSON.stringify(a);
  assert.doesNotMatch(text, /jsmith|Jane Smith|jane@corp\.com/i);
  assert.match(a.data[0].attributes.UserName, /^user-[0-9a-f]{8}$/);
  assert.equal(b.username, a.data[0].attributes.UserName, "case-insensitive and stable");
});

test("second pass hides learned names inside free text and other fields", () => {
  const h = createUsernameHider(KEY);
  h.redact({ username: "jsmith", full_name: "Jane Smith" });
  const out = h.redact({ name: "Jane Smith's MacBook", log: "login by jsmith at 9am; jsmithson is someone else" });
  assert.doesNotMatch(JSON.stringify(out), /Jane Smith|by jsmith/);
  assert.match(out.log, /jsmithson/, "a longer word is left alone");
});

test("redacts plain text and learns CSV columns", () => {
  const h = createUsernameHider(KEY);
  h.redactText("computer,User,FullName\nMac1,bdoe,Bob Doe\n");
  assert.doesNotMatch(h.redactText("Bob Doe uses bdoe"), /Bob|bdoe/);
});

test("restore turns a code in arguments back into the real name", () => {
  const h = createUsernameHider(KEY);
  const code = h.redact({ username: "jsmith" }).username;
  assert.deepEqual(h.restore({ search: code, n: 3 }), { search: "jsmith", n: 3 });
});

test("learns usernames from report user-connections.csv files on disk", () => {
  const root = mkdtempSync(join(tmpdir(), "hide-"));
  mkdirSync(join(root, "run1"));
  writeFileSync(join(root, "run1", "user-connections.csv"), 'User,Computers,Names\n"kdoe",2,"Mac1, Mac2"\n');
  const h = createUsernameHider(KEY);
  h.learnFromReports(root);
  assert.doesNotMatch(h.redactText("kdoe owns Mac1"), /kdoe/);
});

test("short or empty values are not learned, so ordinary words survive", () => {
  const h = createUsernameHider(KEY);
  h.redact({ username: "al", full_name: "" });
  assert.equal(h.redactText("al is here"), "al is here");
});

test("setting is read from the environment per call", () => {
  delete process.env.MCP_HIDE_USERNAMES;
  assert.equal(hideUsernamesEnabled(), false);
  process.env.MCP_HIDE_USERNAMES = "1";
  assert.equal(hideUsernamesEnabled(), true);
  delete process.env.MCP_HIDE_USERNAMES;
});

process.env.ITAM_TEST_MODE = "true";
process.env.ITAMDEX_TOKEN = "h.e30.s";
const { withHiddenUsernames } = await import("../dist/index.js");

const call = (name, args, inner) => withHiddenUsernames(inner)({ params: { name, arguments: args } }, {});
const asText = (r) => r.content[0].text;

test("wrapper hides names in results, errors and plain text, and restores codes in arguments", async () => {
  process.env.MCP_HIDE_USERNAMES = "1";
  try {
    const seen = [];
    const first = await call("itam_user_connections", { device_id: 1 }, async () => ({
      content: [{ type: "text", text: JSON.stringify([{ attributes: { UserName: "wanderson", FullName: "Wes Anderson" } }]) }],
    }));
    assert.doesNotMatch(asText(first), /wanderson|Wes Anderson/);
    const code = JSON.parse(asText(first))[0].attributes.UserName;

    await call("itam_list_computers", { search: code }, async (req) => { seen.push(req.params.arguments.search); return { content: [{ type: "text", text: "{}" }] }; });
    assert.deepEqual(seen, ["wanderson"], "the tool receives the real name");

    const err = await call("itam_get_computer", {}, async () => ({ content: [{ type: "text", text: "Error: no device for wanderson" }], isError: true }));
    assert.doesNotMatch(asText(err), /wanderson/);
    assert.equal(err.isError, true);

  } finally { delete process.env.MCP_HIDE_USERNAMES; }
});

test("wrapper leaves results alone when the setting is off", async () => {
  delete process.env.MCP_HIDE_USERNAMES;
  const r = await call("itam_user_connections", {}, async () => ({ content: [{ type: "text", text: '{"username":"wanderson"}' }] }));
  assert.match(asText(r), /wanderson/);
});
