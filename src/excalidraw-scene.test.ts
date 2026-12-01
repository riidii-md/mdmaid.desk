import assert from "node:assert/strict";
import test from "node:test";

import { isExcalidrawAssetSource, parseExcalidrawScene } from "./excalidraw-scene.js";

const scene = (element: Record<string, unknown> = {}) => JSON.stringify({
  type: "excalidraw", version: 2,
  elements: [{ type: "rectangle", id: "box", x: 0, y: 0, width: 200, height: 100, ...element }],
});

test("fetches referenced scenes only from the current document's opaque media routes", () => {
  const id = "doc-11111111111111111111";
  const route = `/d/${id}/media/source-11111111111111111111`;
  assert.equal(isExcalidrawAssetSource(route, id), true);
  assert.equal(isExcalidrawAssetSource(route + "?space=work&view=docs&actions=1", id), true);
  for (const source of ["/api/v1/documents", "https://example.com/a", "//example.com/a", "file:///tmp/a", route + "?token=secret", route + "?space=work&space=other", route + "?view=other", route + "#fragment", route.replace(id, "doc-22222222222222222222")])
    assert.equal(isExcalidrawAssetSource(source, id), false, source);
});

test("accepts bounded Excalidraw scenes and retains only presentation state", () => {
  const parsed = parseExcalidrawScene(JSON.stringify({
    ...JSON.parse(scene()),
    appState: { viewBackgroundColor: "#ffffff", exportBackground: false, collaborators: { private: true } },
  }));
  assert.equal(parsed.elements[0]?.type, "rectangle");
  assert.deepEqual(parsed.appState, { viewBackgroundColor: "#ffffff", exportBackground: false });
  assert.deepEqual(parsed.files, {});
  assert.equal(parseExcalidrawScene('{"type":"excalidraw","version":2,"elements":[]}').elements.length, 0);
});

test("rejects malformed, oversized and unsupported scenes before rendering", () => {
  for (const source of [
    "broken", "null", "[]", "{}", '{"type":"excalidraw","version":1,"elements":[]}',
    scene({ type: "embeddable" }), scene({ type: "iframe" }),
    scene({ x: "10" }), scene({ width: -1 }), scene({ height: 100_001 }),
    scene({ x: 1e100 }), scene({ points: [[0, "bad"]] }),
    scene({ strokeColor: "url(https://example.com/leak)" }),
    scene({ fontSize: 1e9 }), scene({ opacity: 101 }), scene({ lineHeight: -1 }),
    JSON.stringify({ type: "excalidraw", version: 2, elements: Array(1001).fill({ type: "rectangle" }) }),
    " ".repeat(512 * 1024 + 1),
  ]) assert.throws(() => parseExcalidrawScene(source), /Excalidraw/);
});

test("rejects external image resources and strips scene links and custom data", () => {
  const parsed = parseExcalidrawScene(scene({ link: "https://example.com/leak", customData: { private: true } }));
  assert.equal("link" in parsed.elements[0]!, false);
  assert.equal("customData" in parsed.elements[0]!, false);
  const image = { type: "image", fileId: "picture", x: 0, y: 0, width: 10, height: 10 };
  const withImage = (dataURL: string) => JSON.stringify({ type: "excalidraw", version: 2, elements: [image],
    files: { picture: { id: "picture", mimeType: "image/png", dataURL, created: 0 } } });
  assert.equal(parseExcalidrawScene(withImage("data:image/png;base64,AAAA")).files.picture?.dataURL, "data:image/png;base64,AAAA");
  for (const url of ["https://example.com/a.png", "file:///tmp/a.png", "data:image/svg+xml;base64,AAAA"])
    assert.throws(() => parseExcalidrawScene(withImage(url)), /Excalidraw/);
  assert.throws(() => parseExcalidrawScene(JSON.stringify({ type: "excalidraw", version: 2, elements: [image] })), /Excalidraw/);
});
