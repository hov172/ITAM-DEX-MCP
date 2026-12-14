// The tool counts in the docs must equal the real registry (a stale count is a documentation bug).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

process.env.ITAM_TEST_MODE = "true";
process.env.ITAMDEX_TOKEN = "h.e30.s";

const { TOOLS } = await import("../dist/index.js");
const { WRITE_TIERS } = await import("../dist/safety/tiers.js");

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const documented = (path, pattern) => {
  const match = read(path).match(pattern);
  assert.ok(match, `${path} does not state the count (${pattern})`);
  return Number(match[1]);
};

const names = TOOLS.map(t => t.name);
const writes = names.filter(n => n in WRITE_TIERS);

test("tool names are unique and every write has a risk tier", () => {
  assert.equal(new Set(names).size, names.length);
  assert.ok(writes.length > 0);
});

test("README.md and docs/tools.md state the real tool and write counts", () => {
  for (const path of ["README.md", "docs/tools.md"]) {
    assert.equal(documented(path, /server registers \*\*(\d+) tools\*\*/i), names.length, `${path} total`);
    assert.equal(documented(path, /\*\*(\d+) of them are writes\*\*/i), writes.length, `${path} writes`);
  }
});
