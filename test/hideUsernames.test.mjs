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

test("a DOMAIN\\login also hides the bare login elsewhere", () => {
  const h = createUsernameHider(KEY);
  h.redact({ computerUserName: "ADMIN\\jdoe" });
  const out = h.redactText("jdoe signed in; the domain is ADMIN");
  assert.doesNotMatch(out, /jdoe/);
  assert.match(out, /ADMIN/);
});

test("first and last names become codes in place but ordinary words survive", () => {
  const h = createUsernameHider(KEY);
  const out = h.redact({ userFirstName: "Will", userLastName: "May", note: "We will meet in May" });
  assert.match(out.userFirstName, /^user-[0-9a-f]{8}$/);
  assert.match(out.userLastName, /^user-[0-9a-f]{8}$/);
  assert.equal(out.note, "We will meet in May");
  assert.deepEqual(h.restore({ a: out.userFirstName }), { a: "Will" });
});

test("learnPeople learns a user directory so any column or alias is hidden", () => {
  const h = createUsernameHider(KEY);
  const added = h.learnPeople([
    { id: "4821", userID: "adm_kpatel", userName: "Kiran Patel", userDomain: "ADMIN", userDivision: "Staff" },
    { ident: "9b2d6f0e-1c3a-4e5b-8f7a-0c1d2e3f4a5b", accountLogin: "stu_lee", firstName: "Ann", lastName: "Lee" },
  ]);
  assert.ok(added >= 4);
  const out = h.redact({ rows: [{ "Admin Account": "adm_kpatel", Who: "Kiran Patel", n: "4821", x: "stu_lee", y: "Ann Lee", d: "ADMIN", g: "Staff" }] });
  const row = out.rows[0];
  for (const k of ["Admin Account", "Who", "x", "y"]) assert.match(row[k], /^user-[0-9a-f]{8}$/, k);
  assert.equal(row.n, "4821", "numeric ids are not names");
  assert.equal(row.d, "ADMIN");
  assert.equal(row.g, "Staff");
  assert.equal(h.restore({ v: row["Admin Account"] }).v, "adm_kpatel");
});

test("device names stay readable even when they hold a learned person's name", () => {
  const h = createUsernameHider(KEY);
  h.redact({ username: "bdoe", full_name: "Bob Doe" });
  const out = h.redact({
    data: [{ attributes: { name: "Bob Doe's iMac", serial_number: "C02X", model: "iMac20,1", username: "bdoe" } }],
    rows: [{ ComputerName: "bdoe-laptop", user: "bdoe" }, { device_name: "Bob Doe Lab", hostname: "bdoe-mac" }],
    group: { name: "Bob Doe" }, log: "Bob Doe logged in",
  });
  const d = out.data[0].attributes;
  assert.equal(d.name, "Bob Doe's iMac");
  assert.match(d.username, /^user-[0-9a-f]{8}$/, "the username on a device is still coded");
  assert.equal(out.rows[0].ComputerName, "bdoe-laptop");
  assert.match(out.rows[0].user, /^user-[0-9a-f]{8}$/);
  assert.deepEqual([out.rows[1].device_name, out.rows[1].hostname], ["Bob Doe Lab", "bdoe-mac"]);
  assert.doesNotMatch(JSON.stringify([out.group, out.log]), /Bob Doe/, "a name outside a device record is still coded");
});

test("device names stay readable inside report text, and the person's own name elsewhere is still coded", () => {
  const h = createUsernameHider(KEY);
  h.redact({ username: "bdoe", full_name: "Bob Doe" });
  h.redact({ data: [{ attributes: { name: "Bob Doe's iMac", serial_number: "C02X" } }, { attributes: { name: "bdoe", serial_number: "C02Y" } }] });
  const md = "| device | owner |\n| --- | --- |\n| Bob Doe's iMac (C02X) | bdoe |\n\nBob Doe logged in to Bob Doe's iMac.";
  const out = h.redact({ report: md }).report;
  assert.match(out, /\| Bob Doe's iMac \(C02X\) \| user-[0-9a-f]{8} \|/, "device name kept, owner coded");
  assert.match(out, /^.*\n\nuser-[0-9a-f]{8} logged in to Bob Doe's iMac\.$/s, "the person is coded, the device name is not");
  const live = createUsernameHider(KEY);
  live.redact({ username: "bdoe", full_name: "Bob Doe" });
  live.redact({ data: [{ attributes: { name: "Lab Bob Doe Mac", serial_number: "C02Z" } }] });
  assert.match(live.redact({ note: "Lab Bob Doe Mac was reset by Bob Doe" }).note, /^Lab Bob Doe Mac was reset by user-[0-9a-f]{8}$/);
  assert.doesNotMatch(h.redact({ x: "bdoe" }).x, /bdoe/, "a device named like a username is still coded");
});
