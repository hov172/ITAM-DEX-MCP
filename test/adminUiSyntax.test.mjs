// The admin page script must parse. A stray paste once left it with a syntax error, which the string-based
// tests missed and which left the page stuck on "Connecting".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";

test("scripts/admin-ui/app.js is valid JavaScript", () => {
  const src = readFileSync(new URL("../scripts/admin-ui/app.js", import.meta.url), "utf8");
  assert.doesNotThrow(() => new Script(src, { filename: "app.js" }));
});
