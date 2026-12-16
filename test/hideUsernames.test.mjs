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

test("only user fields are coded: names in other fields and free text are left alone", () => {
  const h = createUsernameHider(KEY);
  const out = h.redact({ username: "jsmith", full_name: "Jane Smith", name: "Jane Smith's MacBook", log: "login by jsmith at 9am", group: "jsmith lab" });
  assert.match(out.username, /^user-[0-9a-f]{8}$/);
  assert.match(out.full_name, /^user-[0-9a-f]{8}$/);
  assert.equal(out.name, "Jane Smith's MacBook");
  assert.equal(out.log, "login by jsmith at 9am");
  assert.equal(out.group, "jsmith lab");
});
test("plain text: only the user columns of a table are coded", () => {
  const h = createUsernameHider(KEY);
  const csv = h.redactText("serial,device,username,full_name\nC02X,Mac1,bdoe,Bob Doe\n");
  assert.match(csv, /^serial,device,username,full_name\nC02X,Mac1,user-[0-9a-f]{8},user-[0-9a-f]{8}\n$/);
  assert.equal(h.redactText("Bob Doe uses bdoe"), "Bob Doe uses bdoe", "free text is left alone");
});
test("restore turns a code in arguments back into the real name", () => {
  const h = createUsernameHider(KEY);
  const code = h.redact({ username: "jsmith" }).username;
  assert.deepEqual(h.restore({ search: code, n: 3 }), { search: "jsmith", n: 3 });
});

test("usernames in the report user-connections.csv are learned, so their codes can be restored", () => {
  const root = mkdtempSync(join(tmpdir(), "hide-"));
  mkdirSync(join(root, "run1"));
  writeFileSync(join(root, "run1", "user-connections.csv"), 'User,Computers,Names\n"kdoe",2,"Mac1, Mac2"\n');
  const code = createUsernameHider(KEY).redact({ user: "kdoe" }).user;
  const h = createUsernameHider(KEY);
  h.learnFromReports(root);
  assert.equal(h.restore({ a: code }).a, "kdoe");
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
    assert.equal(err.isError, true);
    assert.doesNotMatch(asText(err), /wanderson/, "a learned name in an error message is coded");
    assert.match(asText(err), /^Error: no device for user-[0-9a-f]{8}$/, "the rest of the error is left as it was");

  } finally { delete process.env.MCP_HIDE_USERNAMES; }
});

test("wrapper leaves results alone when the setting is off", async () => {
  delete process.env.MCP_HIDE_USERNAMES;
  const r = await call("itam_user_connections", {}, async () => ({ content: [{ type: "text", text: '{"username":"wanderson"}' }] }));
  assert.match(asText(r), /wanderson/);
});

test("ITAM SQL login columns (userID and directory attributes) are hidden", () => {
  const h = createUsernameHider(KEY);
  const out = h.redact({ rows: [
    { userID: "adm_jsmith", userDomain: "ADMIN" },
    { sAMAccountName: "bdoe", "User Principal Name": "bdoe@corp.com", LastLoggedOnUser: "ADMIN\\cwong" },
  ] });
  const text = JSON.stringify(out);
  assert.doesNotMatch(text, /adm_jsmith|bdoe|cwong/i);
  assert.equal(out.rows[0].userDomain, "ADMIN", "the domain itself is not a person");
});

test("a DOMAIN\\login in a user field is coded and restores to the same text", () => {
  const h = createUsernameHider(KEY);
  const out = h.redact({ computerUserName: "ADMIN\\jdoe", note: "the domain is ADMIN" });
  assert.match(out.computerUserName, /^user-[0-9a-f]{8}$/);
  assert.equal(out.note, "the domain is ADMIN");
  assert.equal(h.restore(out).computerUserName, "ADMIN\\jdoe");
});
test("first and last names become codes in place but ordinary words survive", () => {
  const h = createUsernameHider(KEY);
  const out = h.redact({ userFirstName: "Will", userLastName: "May", note: "We will meet in May" });
  assert.match(out.userFirstName, /^user-[0-9a-f]{8}$/);
  assert.match(out.userLastName, /^user-[0-9a-f]{8}$/);
  assert.equal(out.note, "We will meet in May");
  assert.deepEqual(h.restore({ a: out.userFirstName }), { a: "Will" });
});


test("device, app and group names are never coded, and neither is free text around a table", () => {
  const h = createUsernameHider(KEY);
  const rec = h.redact({ data: [{ attributes: { name: "Bob Doe's iMac", serial_number: "C02X", model: "iMac20,1", username: "bdoe" } }] }).data[0].attributes;
  assert.equal(rec.name, "Bob Doe's iMac");
  assert.match(rec.username, /^user-[0-9a-f]{8}$/);
  const md = "| device | owner |\n| --- | --- |\n| Bob Doe's iMac (C02X) | bdoe |\n\nBob Doe logged in to Bob Doe's iMac.";
  const out = h.redact({ report: md }).report;
  assert.match(out, /\| Bob Doe's iMac \(C02X\) \| user-[0-9a-f]{8} \|/);
  assert.match(out, /\nBob Doe logged in to Bob Doe's iMac\.$/);
  const html = h.redactText("<table><tr><th>serial</th><th>username</th></tr><tr><td>C02X</td><td>bdoe</td></tr></table><p>bdoe</p>");
  assert.match(html, /<td>user-[0-9a-f]{8}<\/td><\/tr><\/table><p>bdoe<\/p>$/);
});
