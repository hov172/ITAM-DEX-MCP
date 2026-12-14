import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dockerignore = readFileSync(new URL("../.dockerignore", import.meta.url), "utf8");
const dockerfile = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8");

test("the image carries the reveal script, so Docker users need no Node install to use it", () => {
  assert.match(dockerfile, /COPY[^\n]*scripts\/reveal-usernames\.mjs/);
});

test("the reveal script sits where it can find the compiled code (../dist) and the reports folder", () => {
  // The script loads ../dist/safety/hideUsernames.js and reads ./reports from the folder above it.
  assert.match(dockerfile, /COPY[^\n]*\/app\/dist \.\/dist/);
  assert.match(dockerfile, /COPY[^\n]*scripts\/reveal-usernames\.mjs[^\n]*\.\/scripts\//);
});

test("setup and admin scripts stay out of the image", () => {
  assert.doesNotMatch(dockerfile, /COPY[^\n]*scripts\/admin-ui/);
  assert.doesNotMatch(dockerfile, /COPY[^\n]*fly-setup/);
  assert.doesNotMatch(dockerfile, /COPY[^\n]*scripts\/admin-ui\.mjs/);
});

test("the .dockerignore lets the reveal script into the build context while the rest of scripts/ stays out", () => {
  const lines = dockerignore.split("\n").map(l => l.trim());
  assert.ok(lines.includes("scripts"), "scripts/ is excluded");
  assert.ok(lines.indexOf("!scripts/reveal-usernames.mjs") > lines.indexOf("scripts"), "the reveal script is re-included after it");
});
