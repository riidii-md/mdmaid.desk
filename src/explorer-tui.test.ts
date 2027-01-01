import { stripVTControlCharacters } from "node:util";
import stringWidth from "string-width";
import test from "node:test";
import assert from "node:assert/strict";
import { ExplorerTui } from "./explorer-tui.js";
import { setImmediate } from "node:timers/promises";

test("Explorer TUI supports mouse, narrow panes, links, Back and safe source", async () => {
  const tui = new ExplorerTui(
    async ({ op, path }) => {
      if (op === "roots") return { roots: [{ id: "one", label: "Demo" }] };
      if (op === "list")
        return { entries: [{ path: "demo.md", kind: "file" }], skipped: {} };
      return {
        file: {
          path,
          version: "1",
          size: 10,
          kind: "markdown",
          content: path + "\x1b]52;c;bad\x07",
          links: ["next.md"],
        },
      };
    },
    () => {},
  );
  tui.render(90, 20);
  await tui.model.start();
  await setImmediate();
  assert.match(tui.render(90, 20), /demo.md/);
  const frame = tui.render(90, 20);
  assert.match(frame, /mdmaid\.desk/);
  assert.match(frame, /FILES/);
  assert.match(frame, /READER/);
  assert.equal(frame.split("\n").length, 20);
  assert.ok(frame.split("\n").every((line) => stringWidth(line) === 90));
  tui.mouse({
    x: 4,
    y: frame.split("\n").findIndex((line) => line.includes("demo.md")) + 1,
    button: "left",
  });
  await setImmediate();
  const narrow = stripVTControlCharacters(tui.render(35, 20));
  assert.match(narrow, /READER/);
  assert.match(narrow, /demo.md/);
  assert.doesNotMatch(narrow, /bad/);
  tui.key("l");
  tui.key("enter");
  await setImmediate();
  assert.match(tui.render(35, 20), /next.md/);
  tui.key("b");
  await setImmediate();
  assert.equal(tui.model.selected, "demo.md");
  tui.key("\t");
  assert.match(tui.render(35, 20), /demo.md/);
  tui.model.stop();
});

test("removing an expanded directory leaves its siblings available", async () => {
  const tui = new ExplorerTui(
    async ({ op, path }) => {
      if (op === "roots") return { roots: [{ id: "one", label: "Demo" }] };
      if (path === "gone") throw new Error("missing");
      return { entries: [{ path: "kept", kind: "file" }], skipped: {} };
    },
    () => {},
  );
  await tui.model.start();
  tui.model.expanded.add("gone");
  await tui.model.refresh();
  assert.deepEqual(
    tui.model.rows().map((row) => row.path),
    ["kept"],
  );
  assert.equal(tui.model.expanded.has("gone"), false);
});

test("rapid switching discards late content from the previous selection", async () => {
  let release!: () => void;
  const slow = new Promise<void>((done) => {
    release = done;
  });
  const tui = new ExplorerTui(
    async ({ path }) => {
      if (path === "old") await slow;
      return {
        file: { path, kind: "text", content: path, size: 3, version: "1" },
      };
    },
    () => {},
  );
  tui.model.open("old");
  tui.model.open("new");
  await setImmediate();
  release();
  await setImmediate();
  assert.equal(tui.model.file?.content, "new");
});
