import assert from "node:assert/strict";
import test from "node:test";
import { annotationStatus, normalizedPoint, parsePrototypeAnnotations as parseAnnotations, targetKey } from "./web-annotations.js";

const context = { id: "doc-11111111111111111111", revision: 2, witness: `witness-${"a".repeat(64)}` };
const mark = {
  id: "annotation-11111111111111111111", documentId: context.id,
  revision: 2, witness: context.witness, tool: "pen",
  target: { kind: "image", key: targetKey("image-one"), label: "A diagram" }, points: [{ x: 0.2, y: 0.4 }, { x: 0.8, y: 0.6 }],
  layout: { width: 600, height: 300 },
};

test("prototype storage preserves bounded geometry, excerpts and canonical comment links", () => {
  const saved = { ...mark, commentId: "comment-11111111111111111111" };
  assert.deepEqual(parseAnnotations(JSON.stringify({ version: 1, marks: [saved] }), context.id), [saved]);
  assert.deepEqual(parseAnnotations(null, context.id), []);
  assert.deepEqual(parseAnnotations("{", context.id), []);
});

test("prototype storage preserves chosen colors and accepts existing marks without colors", () => {
  for (const color of ["red", "yellow", "green", "blue", "purple", "black"]) {
    const saved = { ...mark, color };
    assert.deepEqual(parseAnnotations(JSON.stringify({ version: 1, marks: [saved] }), context.id), [saved]);
  }
  assert.deepEqual(parseAnnotations(JSON.stringify({ version: 1, marks: [mark] }), context.id), [mark]);
  for (const color of ["orange", "url(example.com)", "__proto__", null, 42]) {
    assert.deepEqual(parseAnnotations(JSON.stringify({ version: 1, marks: [{ ...mark, color }] }), context.id), []);
  }
});

test("prototype storage rejects cross-document data and malformed or excessive geometry", () => {
  for (const invalid of [
    { ...mark, documentId: "doc-22222222222222222222" },
    { ...mark, points: [{ x: -0.1, y: 0 }] },
    { ...mark, points: [{ x: 1.1, y: 0 }] },
    { ...mark, points: [{ x: null, y: 0 }] },
    { ...mark, points: Array.from({ length: 2049 }, () => ({ x: 0, y: 0 })) },
    { ...mark, revision: 0 }, { ...mark, tool: "script" },
    { ...mark, target: { kind: "image", key: "x", html: "<svg>" } },
    { ...mark, layout: { width: 0, height: 3 } },
  ]) assert.deepEqual(parseAnnotations(JSON.stringify({ version: 1, marks: [invalid] }), context.id), []);
  assert.deepEqual(parseAnnotations(JSON.stringify({ version: 1, marks: Array(201).fill(mark) }), context.id), []);
});

test("pointer normalization rejects leaving the target instead of clipping a gesture", () => {
  const rect = { left: 100, top: 200, width: 400, height: 200 };
  assert.deepEqual(normalizedPoint(200, 250, rect), { x: 0.25, y: 0.25 });
  assert.equal(normalizedPoint(99, 250, rect), undefined);
  assert.equal(normalizedPoint(200, 401, rect), undefined);
  assert.equal(normalizedPoint(200, 250, { ...rect, width: 0 }), undefined);
  assert.equal(normalizedPoint(NaN, 250, rect), undefined);
});

test("revision, ambiguity and flowing text layout changes never silently move ink", () => {
  const saved = parseAnnotations(JSON.stringify({ version: 1, marks: [mark] }), context.id)[0]!;
  assert.equal(annotationStatus(saved, context, 1, { width: 300, height: 150 }), "attached");
  assert.equal(annotationStatus(saved, { ...context, revision: 3 }, 1, saved.layout), "stale revision");
  assert.equal(annotationStatus(saved, { ...context, witness: "other" }, 1, saved.layout), "stale revision");
  assert.equal(annotationStatus(saved, context, 0, saved.layout), "unresolved target");
  assert.equal(annotationStatus(saved, context, 2, saved.layout), "ambiguous target");
  assert.equal(annotationStatus({ ...saved, target: { kind: "block", key: targetKey("block"), label: "block" } }, context, 1, { width: 300, height: 500 }), "layout changed");
  assert.equal(annotationStatus({ ...saved, tool: "highlight", target: { kind: "text", exact: "hello", anchor: { kind: "markdown-selection-v1", start: { ref: "m1-s1", offset: 0 }, end: { ref: "m1-s1", offset: 5 } } } }, context, 1, { width: 300, height: 500 }), "attached");
});

test("target identity is deterministic and distinguishes document content", () => {
  assert.equal(targetKey("A"), targetKey("A"));
  assert.notEqual(targetKey("A"), targetKey("B"));
});

test("blank document space persists against its original layout and revision", () => {
  const page = { ...mark, target: { kind: "page", key: targetKey("document-space-v1"), label: "Document space" } };
  const saved = parseAnnotations(JSON.stringify({ version: 1, marks: [page] }), context.id)[0]!;
  assert.deepEqual(saved, page);
  assert.equal(annotationStatus(saved, context, 1, page.layout), "attached");
  assert.equal(annotationStatus(saved, context, 1, { width: 500, height: 300 }), "layout changed");
  assert.equal(annotationStatus(saved, context, 1, { width: 600, height: 400 }), "layout changed");
  assert.equal(annotationStatus(saved, { ...context, revision: 3 }, 1, page.layout), "stale revision");
  assert.deepEqual(parseAnnotations(JSON.stringify({ version: 1, marks: [{ ...page, target: { ...page.target, key: "deadbeef" } }] }), context.id), []);
});
