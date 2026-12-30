import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

const executable = fileURLToPath(new URL("./terminal-render.js", import.meta.url));

function render(input: string | Buffer, args: string[], home?: string) {
  return spawnSync(process.execPath, [executable, ...args], {
    input, encoding: "utf8", env: { ...process.env, ...(home ? { HOME: home, XDG_STATE_HOME: home } : {}) },
  });
}

test("renders Markdown and diagrams without opening a workspace or a terminal", () => {
  const home = mkdtempSync(join(tmpdir(), "desk-render-"));
  try {
    const result = render([
      "# Heading", "", "**Text**\x1b]52;c;hidden\x07", "",
      "```mermaid", "flowchart LR", "A[Alpha] --> B[Beta]", "```",
    ].join("\n"), ["--width", "42"], home);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Heading/);
    assert.match(result.stdout, /Alpha/);
    assert.match(result.stdout, /Beta/);
    assert.doesNotMatch(result.stdout, /\x1b|hidden|flowchart|\*\*Text\*\*/);
    assert.deepEqual(readdirSync(home), []);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("renders unified review lines with native numbering and preserves wide content", () => {
  const result = render([
    "# Review", "", "```diff", "diff --git a/test.ts b/test.ts", "--- a/test.ts", "+++ b/test.ts",
    "@@ -8 +8 @@", "-old", "+const example = 'keep this entire line';", "```",
  ].join("\n"), ["--width", "30", "--color"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\x1b\[/);
  const text = stripVTControlCharacters(result.stdout);
  assert.match(text, /Review/);
  assert.match(text, /test.ts/);
  assert.match(text, /8\s+- old/);
  assert.match(text, /8\s+\+ const example = 'keep this entire line';/);
  assert.doesNotMatch(text, /diff --git/);
});

test("rejects unexpected options, invalid dimensions, invalid UTF-8 and excess input", () => {
  for (const args of [["file.md"], ["--width", "-1"], ["--width", "999999"], ["--width"]]) {
    const result = render("sensitive text", args);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, /sensitive text/);
  }
  for (const input of [Buffer.from([0xff]), Buffer.alloc(1024 * 1024 + 1)]) {
    const result = render(input, []);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, "");
  }
});

test("keeps unrecognized diff snippets and neighboring prose in place", () => {
  const result = render("Before\n\n```diff\n+example\n```\n\nAfter", []);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Before[\s\S]*example[\s\S]*After/);
});
