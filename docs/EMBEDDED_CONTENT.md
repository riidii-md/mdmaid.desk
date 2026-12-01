# Embedded HTML and Excalidraw

The web reader supports static HTML inside Markdown and Excalidraw scenes in
`excalidraw` code fences or workspace-local `.excalidraw` files. Both remain
visible in downloaded HTML and browser print or Save as PDF exports. Downloaded
HTML works offline with JavaScript disabled.

Open [the complete example](../examples/embedded-content.md) with its adjacent
[native scene file](../examples/request-flow.excalidraw) to try both forms,
including labels, a bound connector, and an embedded picture.

## Supported HTML

Write HTML directly in Markdown. Fenced `html` blocks remain code examples.

```html
<section style="display: grid; gap: 12px">
  <details>
    <summary>Implementation notes</summary>
    <p>Useful <mark>context</mark> for the reader.</p>
  </details>
  <p style="color: #345678; text-align: center">A short callout.</p>
</section>
```

The sanitizer allows normal prose, headings, lists, tables, links, images,
figures, keyboard text, highlighting, and disclosure widgets. Table cell spans
and ordered-list starting numbers are preserved. Inline styles support colors,
text alignment and emphasis, bounded sizes and spacing, borders, and basic
flex/grid layouts. Arbitrary classes, stylesheets, scripts, event handlers,
forms, frames, positioned overlays, and CSS resource URLs are removed.

Relative HTML links and images follow the same workspace authorization and
opaque authenticated routes as Markdown links. Code examples and HTML comments
do not register file references. Use workspace-local PNG, JPEG, GIF, WebP or SVG
images, or base64 image data, for portable exports. External images cannot be
embedded by the export pipeline.

Exports expand disclosure widgets so their contents appear in print. The live
reader retains its own open/closed state.

## Excalidraw input

Reference a native scene using Markdown image syntax:

```markdown
![Request flow](request-flow.excalidraw)
```

The file must be inside the document's authorized workspace. Desk resolves and
authorizes its real path on every read, then serves bounded, validated UTF-8
JSON through the document's authenticated media route. A missing or malformed
asset produces a local diagram error. Linked scenes are live references and
are read again for export; reload the reader after editing an asset.

Paste the JSON from an Excalidraw scene into a fence:

````markdown
```excalidraw
{
  "type": "excalidraw",
  "version": 2,
  "elements": [
    {
      "id": "box",
      "type": "rectangle",
      "x": 10,
      "y": 10,
      "width": 220,
      "height": 100,
      "backgroundColor": "#d3f9d8",
      "fillStyle": "solid"
    }
  ]
}
```
````

Rectangles, ellipses, diamonds, lines, arrows, freehand strokes, text, images,
and frames use the official Excalidraw utility renderer. Labels use the bundled
reader font so they remain available offline. The web reader loads the renderer
only when a nonempty scene is present. Its bundled browser module is about
19 MiB, served from the local daemon; ordinary Markdown does not request it.
Offline exports contain static SVG and do not need the runtime module.

Each scene is limited to 524,288 UTF-16 code units of JSON, 1,000 elements,
100 image files, and 20,000 points. Coordinates and dimensions must be finite and bounded.
A document supports up to 32 diagrams. Image elements must include their raster
data in the scene's `files` map as base64 PNG, JPEG, GIF, or WebP. Remote files,
SVG image payloads, editor embeds, and iframes are unsupported. Scene links,
custom metadata, and unrelated editor state are discarded. Remote scene URLs
and Obsidian compressed scene blocks are unsupported.

An invalid scene displays a diagnostic beside its source without hiding the
rest of the document. An export containing an invalid scene reports a failure.

Markdown parsing and source maps stay in `mdmaid`. Desk enhances the resulting
code fences, validates scene input, and coordinates the official Excalidraw
exporter. It does not implement shape drawing or a second Markdown renderer.

## Text rendering in the TUI

**Text output is feasible.** The current TUI still shows Excalidraw fences as
code. The most direct next step is to convert structured diagrams to the
graph model already used by the Mermaid terminal renderer.

Excalidraw stores shape IDs, label container IDs, and arrow endpoint bindings.
These provide a semantic graph without recognizing pixels. See the upstream
[element types](https://github.com/excalidraw/excalidraw/blob/master/packages/element/src/types.ts).
The existing [beautiful-mermaid renderer](https://github.com/lukilabs/beautiful-mermaid)
already produces ASCII or Unicode diagrams.

A local prototype mapped two rectangles, their bound text, and one bound arrow
to Mermaid, then called the installed `mdmaid/tui` renderer. It produced this
output without warnings:

```text
┌───────┐     ┌────────┐
│       │     │        │
│ Queue ├────►│ Reader │
│       │     │        │
└───────┘     └────────┘
```

This demonstrates the basic conversion; it is not a production adapter or proof
that every freeform scene can be represented as a flowchart.

| Approach | What it preserves | Main limitation |
| --- | --- | --- |
| Convert bound shapes and arrows to the existing graph renderer | Labels, connections, arrow direction, readable boxes | The backend lays out the graph again, so original positions change |
| Project scene geometry onto a character grid | Relative positions, unbound lines, simple freeform layouts | Labels can collide; rotation, curves and overlapping shapes require approximation |

Start with the semantic conversion for flowcharts. Resolve bound text through
`containerId`, arrows through `startBinding.elementId` and
`endBinding.elementId`, and retain isolated labels. Generate internal node IDs
and escape labels rather than using scene text as Mermaid syntax. Handle
double-ended arrows, missing bindings, deleted elements, frames, and Unicode
cell widths explicitly. Unsupported elements should produce warnings and a
readable text/source fallback, so the TUI never invents connections.

A later geometry adapter can cover scenes whose spatial arrangement conveys
meaning. It would scale coordinates to terminal cells, reserve room for labels,
draw boxes and quantized line segments, merge line junctions, and use the
existing scrollable wide-block presentation. This is a design direction;
collision handling and readability still need fixture-based validation.

Both adapters belong in `mdmaid`, where rendering primitives are owned. Desk
would consume their terminal output and structured warnings through the same
API as Mermaid, retaining source locations and current width/scroll behavior.
No terminal image protocol is needed.
