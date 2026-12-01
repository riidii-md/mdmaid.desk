import assert from "node:assert/strict";
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { discoverDocumentSourceLinks } from "./source-links.js";

test("authorizes raw HTML links and pictures while ignoring code examples", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "mdmaid-html-links-")));
  try {
    const workspace = join(root, "workspace");
    await mkdir(workspace);
    await writeFile(join(workspace, "picture.png"), "fixture");
    const discover = (content: string) => discoverDocumentSourceLinks({ content: Buffer.from(content),
      documentId: "doc-11111111111111111111", documentPath: join(workspace, "doc.md"), workspaceRoot: workspace });
    const links = await discover([
      '<a href="source.ts#L2">Source</a> <img src="picture.png" alt="Picture">', "",
      '<a href="other.ts?a=1&amp;b=2">Other</a>', "",
      '```html', '<img src="../../outside.png">', '```', "",
      '`<a href="../../outside.ts">code</a>`', "",
      '<!-- <img src="../../comment.png"> -->',
    ].join("\n"));
    assert.deepEqual(links.map(({ href }) => href), ["other.ts?a=1&b=2", "picture.png", "source.ts#L2"]);
    await assert.rejects(discover('<img src="../outside.png">'), /outside workspace/);
    await assert.rejects(discover('<a href="..&#47;outside.ts">escape</a>'), /outside workspace/);
    await symlink(join(workspace, "picture.png"), join(workspace, "alias.png"));
    await assert.rejects(discover('<img src="alias.png">'), /symlink/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
