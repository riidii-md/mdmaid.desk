// Opt-in experiment. Visual marks stay in this browser; comments use canonical feedback.
import type { DocumentExportDecorator } from "./document-export.js";
export interface AnnotationPoint { x: number; y: number }
export interface AnnotationSelection {
  kind: "markdown-selection-v1";
  start: { ref: string; offset: number };
  end: { ref: string; offset: number };
}
export type AnnotationTarget =
  | { kind: "text"; anchor: AnnotationSelection; exact: string }
  | { kind: "image" | "diagram" | "block" | "page"; key: string; label: string };
const ANNOTATION_COLORS = {
  red: "#dc463b", yellow: "#f2ce43", green: "#4c9658",
  blue: "#3575d3", purple: "#9556c5", black: "#252521",
};
type AnnotationColor = keyof typeof ANNOTATION_COLORS;
export interface PrototypeAnnotation {
  id: string;
  documentId: string;
  revision: number;
  witness: string;
  tool: "highlight" | "pen" | "line" | "circle" | "arrow";
  color?: AnnotationColor;
  target: AnnotationTarget;
  points: AnnotationPoint[];
  layout: { width: number; height: number };
  commentId?: string;
}
interface AnnotationDocument { id: string; revision: number; witness: string }
export interface AnnotationFeedback {
  id: string; message: string; anchor: AnnotationSelection; exact: string; draft: boolean;
}
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const only = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).every((key) => keys.includes(key));
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
function boundary(value: unknown): boolean {
  return record(value) && only(value, ["ref", "offset"]) &&
    typeof value.ref === "string" && /^m1-s[1-9][0-9]*$/.test(value.ref) &&
    Number.isSafeInteger(value.offset) && Number(value.offset) >= 0;
}
function target(value: unknown): boolean {
  if (!record(value)) return false;
  if (value.kind !== "text") return only(value, ["kind", "key", "label"]) &&
    ["image", "diagram", "block", "page"].includes(String(value.kind)) &&
    typeof value.key === "string" && /^[a-f0-9]{8}$/.test(value.key) &&
    (value.kind !== "page" || value.key === targetKey("document-space-v1")) &&
    typeof value.label === "string" && value.label.length <= 160;
  const a = value.anchor;
  return only(value, ["kind", "anchor", "exact"]) &&
    typeof value.exact === "string" && value.exact.length > 0 && value.exact.length <= 16384 &&
    record(a) && only(a, ["kind", "start", "end"]) &&
    a.kind === "markdown-selection-v1" && boundary(a.start) && boundary(a.end);
}
export function parsePrototypeAnnotations(raw: string | null, documentId: string): PrototypeAnnotation[] {
  try {
    if (!raw || raw.length > 2 * 1024 * 1024) return [];
    const value: unknown = JSON.parse(raw);
    if (!record(value) || !only(value, ["version", "marks"]) || value.version !== 1 ||
        !Array.isArray(value.marks) || value.marks.length > 200) return [];
    const ids = new Set<string>();
    for (const item of value.marks) {
      if (!record(item) || !only(item, ["id", "documentId", "revision", "witness", "tool", "color", "target", "points", "layout", "commentId"]) ||
          typeof item.id !== "string" || !/^annotation-[a-f0-9]{20}$/.test(item.id) || ids.has(item.id) ||
          item.documentId !== documentId || !/^doc-[a-f0-9]{20}$/.test(documentId) ||
          !Number.isSafeInteger(item.revision) || Number(item.revision) < 1 ||
          typeof item.witness !== "string" || !/^witness-[a-f0-9]{64}$/.test(item.witness) ||
          !["highlight", "pen", "line", "circle", "arrow"].includes(String(item.tool)) ||
          (item.color !== undefined && (typeof item.color !== "string" || !Object.hasOwn(ANNOTATION_COLORS, item.color))) ||
          !target(item.target) || (item.tool === "highlight") !== (record(item.target) && item.target.kind === "text") ||
          !Array.isArray(item.points) || item.points.length > 2048 ||
          (item.tool !== "highlight" && item.points.length < 2) ||
          !item.points.every((p: unknown) => record(p) && only(p, ["x", "y"]) &&
            finite(p.x) && finite(p.y) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) ||
          !record(item.layout) || !only(item.layout, ["width", "height"]) ||
          ![item.layout.width, item.layout.height].every((v) => finite(v) && v > 0 && v < 1e7) ||
          (item.commentId !== undefined && (typeof item.commentId !== "string" || !/^comment-[a-f0-9]{20}$/.test(item.commentId)))) return [];
      ids.add(item.id);
    }
    return value.marks as unknown as PrototypeAnnotation[];
  } catch { return []; }
}
export function normalizedPoint(x: number, y: number, rect: { left: number; top: number; width: number; height: number }): AnnotationPoint | undefined {
  if (![x, y, rect.left, rect.top, rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0) return undefined;
  const p = { x: (x - rect.left) / rect.width, y: (y - rect.top) / rect.height };
  return p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1 ? p : undefined;
}
export function annotationStatus(mark: PrototypeAnnotation, current: AnnotationDocument, matches: number, layout?: { width: number; height: number }): string {
  if (mark.documentId !== current.id || mark.revision !== current.revision || mark.witness !== current.witness) return "stale revision";
  if (matches > 1) return "ambiguous target";
  if (matches !== 1) return "unresolved target";
  if ((mark.target.kind === "block" || mark.target.kind === "page") && layout &&
      (Math.abs(layout.width - mark.layout.width) > 1 || Math.abs(layout.height - mark.layout.height) > 1)) return "layout changed";
  return "attached";
}
export function targetKey(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, "0");
}
function elementTarget(element: Element): Exclude<AnnotationTarget, { kind: "text" }> {
  const kind = element.matches("img") ? "image" : element.matches(".mermaid") ? "diagram" : "block";
  const source = element.getAttribute("data-annotation-source") ?? element.getAttribute("src") ?? "";
  // Space/view parameters describe navigation, not the media identity.
  const text = kind === "image" ? source.startsWith("/d/") ? source.split(/[?#]/)[0]! : source : element.textContent ?? "";
  return { kind, key: targetKey(`${element.tagName}:${text}`), label: (element.getAttribute("alt") || text || kind).slice(0, 160) };
}
function matchingElements(root: HTMLElement, t: Exclude<AnnotationTarget, { kind: "text" }>): Element[] {
  if (t.kind === "page") return t.key === targetKey("document-space-v1") ? [root] : [];
  const selector = t.kind === "image" ? "img" : t.kind === "diagram" ? ".mermaid" : "p,li,pre,blockquote,h1,h2,h3,h4,h5,h6,td,th";
  return Array.from(root.querySelectorAll(selector)).filter((e) => elementTarget(e).key === t.key);
}
function textPoint(root: Element, ref: string, offset: number): { node: Node; offset: number } | undefined {
  const spans = Array.from(root.querySelectorAll<HTMLElement>("[data-mdmaid-source-ref]"));
  const span = spans.find((e) => e.dataset.mdmaidSourceRef === ref);
  if (!span) return undefined;
  const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (offset <= length) return { node, offset };
    offset -= length;
  }
  return undefined;
}
function selectionRange(root: HTMLElement, a: AnnotationSelection): Range | undefined {
  const start = textPoint(root, a.start.ref, a.start.offset), end = textPoint(root, a.end.ref, a.end.offset);
  if (!start || !end) return undefined;
  const range = document.createRange(); range.setStart(start.node, start.offset); range.setEnd(end.node, end.offset);
  return range.collapsed ? undefined : range;
}
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  return element;
}
function ink(mark: PrototypeAnnotation): SVGElement {
  const first = mark.points[0]!, last = mark.points.at(-1)!;
  const style = { fill: "none", stroke: ANNOTATION_COLORS[mark.color ?? "red"], "stroke-width": mark.target.kind === "page" ? 3 : .007, "stroke-linecap": "round", "stroke-linejoin": "round", ...(mark.target.kind === "page" ? { "vector-effect": "non-scaling-stroke" } : {}) };
  if (mark.tool === "circle") return svg("ellipse", { ...style, cx: (first.x + last.x) / 2, cy: (first.y + last.y) / 2, rx: Math.abs(last.x - first.x) / 2, ry: Math.abs(last.y - first.y) / 2 });
  const points = mark.tool === "pen" ? mark.points : [first, last];
  const group = svg("g");
  group.append(svg("polyline", { ...style, points: points.map((p) => `${p.x},${p.y}`).join(" ") }));
  if (mark.tool === "arrow") {
    const angle = Math.atan2(last.y - first.y, last.x - first.x);
    group.append(svg("polyline", { ...style, points: [angle - .5, angle + .5].map((a) => `${last.x - .04 * Math.cos(a)},${last.y - .04 * Math.sin(a)}`).join(` ${last.x},${last.y} `) }));
  }
  return group;
}
function exportHighlight(root: HTMLElement, anchor: AnnotationSelection, color: AnnotationColor = "yellow"): void {
  const range = selectionRange(root, anchor);
  if (!range) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const fragments: Array<{ node: Text; start: number; end: number }> = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : node.textContent?.length ?? 0;
    if (end > start) fragments.push({ node: node as Text, start, end });
  }
  for (const { node, start, end } of fragments.reverse()) {
    const piece = document.createRange(); piece.setStart(node, start); piece.setEnd(node, end);
    const mark = document.createElement("mark"); mark.className = "annotation-export-highlight";
    mark.style.backgroundColor = `${ANNOTATION_COLORS[color]}5c`;
    piece.surroundContents(mark);
  }
}

function exportCommentMarkers(content: HTMLElement, comments: AnnotationFeedback[], appendix: HTMLElement): void {
  const groups = new Map<string, AnnotationFeedback[]>();
  for (const comment of comments) {
    if (!comment.exact || selectionRange(content, comment.anchor)?.toString() !== comment.exact) continue;
    const key = `${comment.anchor.end.ref}:${comment.anchor.end.offset}`;
    const group = groups.get(key) ?? []; group.push(comment); groups.set(key, group);
  }
  const existing = Array.from(content.querySelectorAll<HTMLButtonElement>(".document-feedback-marker"));
  for (const [key, group] of groups) {
    const comment = group[0]!;
    const range = selectionRange(content, comment.anchor);
    if (!range) continue;
    const popup = document.createElement("div"); popup.className = "annotation-export-comment";
    popup.id = `annotation-export-comment-${crypto.randomUUID()}`;
    popup.setAttribute("popover", "auto"); popup.setAttribute("role", "dialog");
    popup.setAttribute("aria-label", "Comments on selected text");
    const heading = document.createElement("strong"); heading.textContent = `${group.length} comment${group.length === 1 ? "" : "s"}`;
    const close = document.createElement("button"); close.type = "button"; close.className = "action";
    close.textContent = "Close"; close.setAttribute("aria-label", "Close comments");
    close.setAttribute("popovertarget", popup.id); close.setAttribute("popovertargetaction", "hide");
    const header = document.createElement("div"); header.className = "annotation-panel-heading"; header.append(heading, close); popup.append(header);
    const quote = document.createElement("blockquote"); quote.textContent = comment.exact.slice(0, 160); popup.append(quote);
    for (const entry of group) {
      const p = document.createElement("p"); p.textContent = `${entry.draft ? "Draft · " : ""}${entry.message}`; popup.append(p);
    }
    appendix.append(popup);
    const copied = existing.find((marker) => marker.dataset.feedbackKey === key);
    const marker = copied ?? document.createElement("button");
    marker.type = "button"; marker.className = "document-feedback-marker annotation-export-comment-marker";
    marker.removeAttribute("aria-expanded"); marker.removeAttribute("aria-hidden"); marker.removeAttribute("aria-controls");
    marker.setAttribute("popovertarget", popup.id);
    marker.setAttribute("aria-label", `${group.length} comment${group.length === 1 ? "" : "s"} on “${comment.exact.slice(0, 160)}”`);
    if (!copied) { range.collapse(false); range.insertNode(marker); }
  }
  // Preserve the footprint of any marker whose comment cannot be resolved.
  for (const marker of existing.filter((marker) => !marker.hasAttribute("popovertarget"))) {
    const placeholder = document.createElement("span"); placeholder.className = marker.className;
    placeholder.style.cssText = marker.style.cssText; placeholder.setAttribute("aria-hidden", "true"); marker.replaceWith(placeholder);
  }
}

// Freeze the HTML layout for handwriting that cannot follow text reflow.
// Content remains selectable HTML; only its layout is held at the reader width.
function copyReaderLayout(source: HTMLElement): HTMLElement {
  const copy = source.cloneNode(true) as HTMLElement;
  const originals = [source, ...Array.from(source.querySelectorAll("*"))];
  const copies = [copy, ...Array.from(copy.querySelectorAll("*"))];
  const properties = [
    "font-family", "font-size", "font-weight", "font-style", "line-height",
    "letter-spacing", "white-space", "word-break", "overflow-wrap", "text-align",
    "vertical-align", "display", "box-sizing", "width", "height", "min-width",
    "min-height", "max-width", "max-height", "padding", "margin", "border",
    "border-radius", "color", "background-color",
  ];
  originals.forEach((original, index) => {
    const destination = copies[index];
    if (!(original instanceof HTMLElement) || !(destination instanceof HTMLElement)) return;
    const computed = getComputedStyle(original);
    for (const property of properties) destination.style.setProperty(property, computed.getPropertyValue(property));
  });
  copy.querySelectorAll(".annotation-layer").forEach((layer) => layer.remove());
  return copy;
}
export function mountAnnotationPrototype(options: {
  enabled: boolean;
  root: HTMLElement;
  selection(): { anchor: AnnotationSelection; exact: string } | undefined;
  comment(anchor: AnnotationSelection, exact: string): void;
  feedback(): { history: unknown[]; drafts: unknown[]; highlights: AnnotationFeedback[] };
}) {
  const { root } = options;
  let current: AnnotationDocument | undefined, marks: PrototypeAnnotation[] = [];
  let tool = "read", visible = true, active: string | undefined, pendingComment: string | undefined;
  let chosenColor: AnnotationColor | undefined;
  let panelOpen = false;
  let draft: { pointer: number; element: Element; mark: PrototypeAnnotation; invalid: boolean } | undefined;
  let frame = 0;
  const dock = document.createElement("div"); dock.className = "annotation-dock"; dock.hidden = true;
  const panel = document.createElement("section"); panel.id = "annotation-prototype"; panel.hidden = true;
  const launcher = document.createElement("button"); launcher.type = "button"; launcher.className = "annotation-launcher";
  launcher.setAttribute("aria-label", "Annotations"); launcher.setAttribute("aria-haspopup", "dialog"); launcher.setAttribute("aria-controls", panel.id); launcher.setAttribute("aria-expanded", "false");
  launcher.addEventListener("click", () => setPanelOpen(!panelOpen));
  dock.append(panel, launcher);
  if (options.enabled) {
    root.addEventListener("click", (event) => {
      if (tool !== "read" && tool !== "highlight") { event.preventDefault(); event.stopPropagation(); }
    }, true);
    panel.className = "annotation-prototype";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Annotations");
    root.before(dock); root.classList.add("annotation-document");
  }
  const header = document.createElement("div"); header.className = "annotation-panel-heading";
  const heading = document.createElement("strong"); heading.textContent = "Annotations";
  const close = document.createElement("button"); close.type = "button"; close.className = "action"; close.textContent = "×";
  close.setAttribute("aria-label", "Close annotation tools"); close.addEventListener("click", () => setPanelOpen(false));
  header.append(heading, close);
  const notice = document.createElement("p"); notice.className = "annotation-notice";
  notice.textContent = "Highlights and drawings are saved in this browser. Comments use document feedback.";
  const controls = document.createElement("div"); controls.className = "annotation-controls";
  const palette = document.createElement("div"); palette.className = "annotation-colors";
  palette.setAttribute("role", "group"); palette.setAttribute("aria-label", "Annotation color");
  const colorLabel = document.createElement("span"); colorLabel.textContent = "Color"; palette.append(colorLabel);
  const status = document.createElement("p"); status.setAttribute("role", "status");
  const list = document.createElement("div"); list.id = "annotation-list";
  const layer = svg("svg", { class: "annotation-layer", "aria-hidden": "true" });
  const button = (label: string, action: () => void, parent: HTMLElement = controls) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "action"; b.textContent = label;
    b.addEventListener("click", action); parent.append(b); return b;
  };
  function updatePanelVisibility(): void {
    dock.hidden = !options.enabled || !current || root.hidden || root.closest("[hidden]") !== null;
    panel.hidden = dock.hidden || !panelOpen;
    launcher.setAttribute("aria-expanded", String(!panel.hidden));
  }
  function setPanelOpen(open: boolean, restoreFocus = true): void {
    panelOpen = open;
    updatePanelVisibility();
    if (open) panel.querySelector<HTMLButtonElement>("[aria-pressed='true']")?.focus({ preventScroll: true });
    else if (restoreFocus && !dock.hidden) launcher.focus({ preventScroll: true });
  }
  function currentColor(): AnnotationColor { return chosenColor ?? (tool === "highlight" ? "yellow" : "red"); }
  function updateColors(): void {
    const color = currentColor();
    launcher.style.setProperty("--annotation-color", ANNOTATION_COLORS[color]);
    for (const swatch of Array.from(palette.querySelectorAll<HTMLButtonElement>("[data-color]"))) {
      const selected = swatch.dataset.color === color;
      swatch.setAttribute("aria-pressed", String(selected)); swatch.textContent = selected ? "✓" : "";
    }
  }
  function setTool(next: string): void {
    const pointer = draft?.pointer;
    draft = undefined; tool = next;
    if (pointer !== undefined && root.hasPointerCapture(pointer)) root.releasePointerCapture(pointer);
    root.classList.toggle("annotation-drawing", tool !== "read" && tool !== "highlight");
    launcher.dataset.tool = tool;
    launcher.textContent = tool === "read" ? "✎ Annotate" : `✎ ${tool[0]?.toUpperCase()}${tool.slice(1)}`;
    launcher.title = tool === "read" ? "Open annotation tools" : `${tool} active · Escape to read`;
    for (const b of Array.from(controls.querySelectorAll<HTMLButtonElement>("[data-tool]"))) b.setAttribute("aria-pressed", String(b.dataset.tool === tool));
    updateColors();
    status.textContent = tool === "read" ? "Read mode" : tool === "highlight" ? "Select text to highlight it." : `${tool[0]?.toUpperCase()}${tool.slice(1)} mode · draw on text, images, diagrams, or blank document space. Escape to read.`;
    refresh();
  }
  function storageKey(): string { return `mdmaid-annotation-prototype-v1:${current?.id}`; }
  function persist(next: PrototypeAnnotation[]): boolean {
    if (!current) return false;
    try {
      localStorage.setItem(storageKey(), JSON.stringify({ version: 1, marks: next }));
      marks = next; refresh(); return true;
    } catch { status.textContent = "Could not save visual marks. Browser storage may be unavailable or full."; return false; }
  }
  for (const [label, value] of [["Read", "read"], ["Highlight", "highlight"], ["Pen", "pen"], ["Line", "line"], ["Circle", "circle"], ["Arrow", "arrow"]]) {
    const b = button(label!, () => { setTool(value!); setPanelOpen(false); }); b.dataset.tool = value;
  }
  for (const color of Object.keys(ANNOTATION_COLORS) as AnnotationColor[]) {
    const label = color[0]!.toUpperCase() + color.slice(1);
    const swatch = button(label, () => { chosenColor = color; updateColors(); status.textContent = `${label} selected for new marks.`; }, palette);
    swatch.className = "annotation-color"; swatch.dataset.color = color;
    swatch.setAttribute("aria-label", label); swatch.title = label;
    swatch.style.setProperty("--annotation-color", ANNOTATION_COLORS[color]);
  }
  controls.append(palette);
  button("Undo", () => { const last = [...marks].reverse().find((m) => m.revision === current?.revision); if (last) persist(marks.filter((m) => m.id !== last.id)); });
  const toggle = button("Hide annotations", () => { visible = !visible; toggle.textContent = visible ? "Hide annotations" : "Show annotations"; refresh(); });
  const exportLabel = document.createElement("label"), include = document.createElement("input"); include.type = "checkbox";
  exportLabel.append(include, " Include annotations in exports"); controls.append(exportLabel);
  button("Download feedback JSON", () => {
    if (!current) return;
    const feedback = options.feedback();
    const blob = new Blob([JSON.stringify({ prototypeVersion: 1, document: current, annotations: marks, feedback: feedback.history, drafts: feedback.drafts }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob), a = document.createElement("a"); a.href = url; a.download = "annotation-feedback.json"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  panel.append(header, notice, controls, status, list);
  function base(tool: PrototypeAnnotation["tool"], target: AnnotationTarget, rect: DOMRect): PrototypeAnnotation {
    const commentId = marks.find((m) => m.id === active && m.revision === current?.revision)?.commentId;
    return { id: `annotation-${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`, documentId: current!.id, revision: current!.revision, witness: current!.witness, tool, color: currentColor(), target, points: [], layout: { width: rect.width, height: rect.height }, ...(commentId ? { commentId } : {}) };
  }
  function paint(mark: PrototypeAnnotation): string {
    if (!current) return "unresolved target";
    if (mark.target.kind === "text") {
      const range = selectionRange(root, mark.target.anchor);
      const match = range?.toString() === mark.target.exact;
      const result = annotationStatus(mark, current, match ? 1 : 0);
      if (result === "attached" && visible && range) {
        const origin = root.getBoundingClientRect();
        const sx = origin.width / root.offsetWidth || 1, sy = origin.height / root.offsetHeight || 1;
        for (const rect of Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0)) layer.append(svg("rect", { class: "annotation-highlight", x: (rect.left - origin.left) / sx, y: (rect.top - origin.top) / sy, width: rect.width / sx, height: rect.height / sy, fill: ANNOTATION_COLORS[mark.color ?? "yellow"], opacity: .36 }));
      }
      return result;
    }
    const matches = matchingElements(root, mark.target), rect = matches[0]?.getBoundingClientRect();
    const result = annotationStatus(mark, current, matches.length, rect);
    if (result === "attached" && visible && rect) {
      const origin = root.getBoundingClientRect();
      const sx = origin.width / root.offsetWidth || 1, sy = origin.height / root.offsetHeight || 1;
      const nested = svg("svg", { class: "annotation-ink", "data-annotation-id": mark.id, x: (rect.left - origin.left) / sx, y: (rect.top - origin.top) / sy, width: rect.width / sx, height: rect.height / sy, viewBox: "0 0 1 1", preserveAspectRatio: "none" });
      nested.style.width = `${rect.width / sx}px`; nested.style.height = `${rect.height / sy}px`; nested.style.maxWidth = "none";
      nested.append(ink(mark)); layer.append(nested);
    }
    return result;
  }
  function refresh(): void {
    if (!options.enabled || !current) return;
    cancelAnimationFrame(frame); frame = requestAnimationFrame(() => {
      updatePanelVisibility();
      if (!layer.isConnected) root.append(layer);
      layer.setAttribute("width", String(root.clientWidth)); layer.setAttribute("height", String(root.clientHeight));
      layer.replaceChildren(); list.replaceChildren();
      for (const mark of marks) {
        const result = paint(mark);
        const row = document.createElement("div"); row.className = "annotation-item"; row.dataset.annotationId = mark.id;
        const label = document.createElement("span"); label.textContent = `${mark.tool} · revision ${mark.revision} · ${result} · ${mark.target.kind === "text" ? mark.target.exact : mark.target.label}`;
        row.append(label);
        if (mark.commentId) { const linked = document.createElement("small"); linked.textContent = `Linked comment: ${mark.commentId}`; row.append(linked); }
        if (mark.target.kind === "text" && result === "attached") {
          const t = mark.target;
          button("Comment", () => { active = mark.id; pendingComment = mark.id; setTool("read"); setPanelOpen(false, false); options.comment(t.anchor, t.exact); }, row);
        }
        button("Delete", () => { active = mark.id; persist(marks.filter((m) => m.id !== active)); }, row);
        list.append(row);
      }
      if (draft && !draft.invalid) paint(draft.mark);
    });
  }
  if (options.enabled) {
    root.addEventListener("mouseup", () => {
      if (tool !== "highlight" || !current) return;
      const selected = options.selection();
      if (!selected || selected.exact.length > 16384) { status.textContent = "Select mapped text within one document block."; return; }
      if (marks.length >= 200) { status.textContent = "This prototype supports at most 200 marks per document."; return; }
      const range = selectionRange(root, selected.anchor);
      if (!range) return;
      const mark = base("highlight", { kind: "text", ...selected }, range.getBoundingClientRect());
      persist([...marks, mark]); status.textContent = "Highlight saved. Use Comment to add document feedback.";
    });
    root.addEventListener("pointerdown", (event) => {
      if (!current || !["pen", "line", "circle", "arrow"].includes(tool) || event.button !== 0 || !event.isPrimary) return;
      if (marks.length >= 200) { status.textContent = "This prototype supports at most 200 marks per document."; return; }
      if (!(event.target instanceof Element) || !root.contains(event.target)) return;
      const candidate = event.target.closest("img,.mermaid,p,li,pre,blockquote,h1,h2,h3,h4,h5,h6,td,th");
      const element = candidate && root.contains(candidate) ? candidate : root;
      const t: Exclude<AnnotationTarget, { kind: "text" }> = element === root
        ? { kind: "page", key: targetKey("document-space-v1"), label: "Document space" }
        : elementTarget(element);
      const rect = element.getBoundingClientRect(), p = normalizedPoint(event.clientX, event.clientY, rect);
      if (!p || matchingElements(root, t).length !== 1) { status.textContent = "This target is ambiguous. Choose a unique image or block."; return; }
      const mark = base(tool as PrototypeAnnotation["tool"], t, rect); mark.points.push(p, p);
      draft = { pointer: event.pointerId, element, mark, invalid: false };
      event.preventDefault(); event.stopPropagation(); root.setPointerCapture(event.pointerId); refresh();
    }, true);
    root.addEventListener("pointermove", (event) => {
      if (!draft || draft.pointer !== event.pointerId) return;
      const rect = draft.element.getBoundingClientRect();
      const p = normalizedPoint(event.clientX, event.clientY, rect);
      if (!p || ((draft.mark.target.kind === "block" || draft.mark.target.kind === "page") && (Math.abs(rect.width - draft.mark.layout.width) > 1 || Math.abs(rect.height - draft.mark.layout.height) > 1))) draft.invalid = true;
      else if (draft.mark.tool !== "pen") draft.mark.points[1] = p;
      else if (draft.mark.points.length < 2048) draft.mark.points.push(p);
      else draft.invalid = true;
      event.preventDefault(); refresh();
    });
    root.addEventListener("pointerup", (event) => {
      if (!draft || draft.pointer !== event.pointerId) return;
      const finished = draft; draft = undefined;
      const rect = finished.element.getBoundingClientRect();
      if (!normalizedPoint(event.clientX, event.clientY, rect)) finished.invalid = true;
      if (finished.invalid) { status.textContent = "Stroke cancelled: keep the whole gesture inside one target."; refresh(); }
      else { persist([...marks, finished.mark]); status.textContent = "Ink saved in this browser."; }
      if (root.hasPointerCapture(event.pointerId)) root.releasePointerCapture(event.pointerId);
    });
    for (const name of ["pointercancel", "lostpointercapture"]) root.addEventListener(name, () => { if (draft) { draft = undefined; status.textContent = "Stroke cancelled."; refresh(); } });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && (panelOpen || tool !== "read") && !root.closest("[hidden]")) { e.preventDefault(); e.stopImmediatePropagation(); setTool("read"); setPanelOpen(false); }
    }, true);
    document.addEventListener("pointerdown", (e) => {
      if (panelOpen && e.target instanceof Node && !dock.contains(e.target)) setPanelOpen(false, false);
    }, true);
    const observer = new ResizeObserver(refresh); observer.observe(root);
    root.addEventListener("load", refresh, true); window.addEventListener("resize", refresh);
    document.fonts.ready.then(refresh).catch(() => {});
    document.fonts.addEventListener("loadingdone", refresh);
    setTool("read");
  }
  return {
    refresh,
    enabled: options.enabled,
    setDocument(value: AnnotationDocument): void {
      if (!options.enabled) return;
      const changed = current?.id !== value.id || current.witness !== value.witness || current.revision !== value.revision;
      current = value;
      if (changed) {
        draft = undefined; pendingComment = undefined; panelOpen = false; setTool("read");
        try { marks = parsePrototypeAnnotations(localStorage.getItem(storageKey()), value.id); }
        catch { marks = []; status.textContent = "Browser storage is unavailable."; }
      }
      refresh();
    },
    linkComment(id: string, anchor: unknown): void {
      if (!pendingComment) return;
      persist(marks.map((m) => m.id === pendingComment && m.target.kind === "text" && JSON.stringify(m.target.anchor) === JSON.stringify(anchor) ? { ...m, commentId: id } : m)); pendingComment = undefined;
    },
    exportDecorator(exportRevision?: number): DocumentExportDecorator | undefined {
      if (!options.enabled || !include.checked || !current) return undefined;
      if (exportRevision !== current.revision) throw new Error("The document changed. Reopen it before exporting annotations.");
      const snapshot = structuredClone(marks), identity = { ...current }, feedback = structuredClone(options.feedback());
      let fixedLayout = false;
      let omittedPatches: HTMLElement | undefined;
      const placed = new Map<string, { x: number; y: number; width: number; height: number }>();
      const statuses = new Map<string, string>();
      const decorate: DocumentExportDecorator = (content) => {
        const highlighted = new Set<string>();
        const appendix = document.createElement("section"); appendix.className = "annotation-export-notes";
        const title = document.createElement("h2"); title.textContent = `Annotations · revision ${identity.revision}`; appendix.append(title);
        const layer = svg("svg", { class: "annotation-export-layer", width: content.clientWidth, height: content.clientHeight, "aria-hidden": "true" });
        for (const mark of snapshot) {
          const matches = mark.target.kind === "text" ? [] : matchingElements(content, mark.target);
          const textMatches = mark.target.kind === "text" && selectionRange(content, mark.target.anchor)?.toString() === mark.target.exact;
          const result = fixedLayout ? statuses.get(mark.id) ?? "unresolved target"
            : annotationStatus(mark, identity, mark.target.kind === "text" ? Number(textMatches) : matches.length);
          if (result === "attached" && mark.target.kind === "text") {
            exportHighlight(content, mark.target.anchor, mark.color);
            highlighted.add(JSON.stringify(mark.target.anchor));
          }
          else if (result === "attached" && fixedLayout && placed.has(mark.id)) {
            const rect = placed.get(mark.id)!;
            const overlay = svg("svg", { class: "annotation-export-ink", "data-annotation-id": mark.id, x: rect.x, y: rect.y, width: rect.width, height: rect.height, viewBox: "0 0 1 1", preserveAspectRatio: "none" });
            overlay.style.width = `${rect.width}px`; overlay.style.height = `${rect.height}px`; overlay.style.maxWidth = "none";
            overlay.append(ink(mark)); layer.append(overlay);
          }
          else if (result === "attached" && mark.target.kind !== "block" && mark.target.kind !== "page" && matches[0]) {
            const element = matches[0], wrapper = document.createElement("span"); wrapper.className = "annotation-export-target";
            element.before(wrapper); wrapper.append(element);
            const overlay = svg("svg", { class: "annotation-export-ink", "data-annotation-id": mark.id, viewBox: "0 0 1 1", preserveAspectRatio: "none", "aria-label": `${mark.tool} annotation` }); overlay.append(ink(mark)); wrapper.append(overlay);
          }
          const note = document.createElement("p"); note.textContent = `${mark.tool} · revision ${mark.revision} · ${result} · ${mark.target.kind === "text" ? mark.target.exact : mark.target.label}`; appendix.append(note);
        }
        for (const comment of feedback.highlights) {
          if (!highlighted.has(JSON.stringify(comment.anchor)) && selectionRange(content, comment.anchor)?.toString() === comment.exact) exportHighlight(content, comment.anchor);
          const p = document.createElement("p"); p.textContent = `${comment.draft ? "Draft · " : ""}${comment.id} · ${comment.message}`; appendix.append(p);
        }
        exportCommentMarkers(content, feedback.highlights, appendix);
        if (fixedLayout) {
          content.append(layer);
          const frame = document.createElement("div"); frame.className = "annotation-export-viewport";
          content.before(frame); frame.append(content); frame.after(appendix);
          if (omittedPatches) appendix.before(omittedPatches);
          const notice = document.createElement("p"); notice.className = "annotation-export-notice";
          notice.textContent = "Original reader layout preserved to keep handwriting aligned. Scroll sideways if needed.";
          frame.before(notice);
          const printStyle = document.createElement("style");
          printStyle.textContent = `@media print { .annotation-export-canvas { zoom: ${Math.min(1, 670 / content.offsetWidth)}; } }`;
          frame.before(printStyle);
        } else content.append(appendix);
      };
      decorate.prepare = async (content) => {
        if (!snapshot.some((mark) => (mark.target.kind === "block" || mark.target.kind === "page") && mark.revision === identity.revision && mark.witness === identity.witness)) return;
        await Promise.all(Array.from(root.querySelectorAll("img")).map((image) => image.decode()));
        if (current?.id !== identity.id || current.revision !== identity.revision || current.witness !== identity.witness) throw new Error("The document changed. Reopen it before exporting annotations.");
        const origin = root.getBoundingClientRect(), sx = origin.width / root.offsetWidth || 1, sy = origin.height / root.offsetHeight || 1;
        for (const mark of snapshot) {
          if (mark.target.kind === "text") {
            const range = selectionRange(root, mark.target.anchor);
            statuses.set(mark.id, annotationStatus(mark, identity, range?.toString() === mark.target.exact ? 1 : 0));
          } else {
            const matches = matchingElements(root, mark.target), rect = matches[0]?.getBoundingClientRect();
            const result = annotationStatus(mark, identity, matches.length, rect);
            statuses.set(mark.id, result);
            if (rect && result === "attached") {
              placed.set(mark.id, { x: (rect.left - origin.left) / sx, y: (rect.top - origin.top) / sy, width: rect.width / sx, height: rect.height / sy });
              if (mark.target.kind === "page" || mark.target.kind === "block") fixedLayout = true;
            }
          }
        }
        if (!fixedLayout) return;
        const frozen = copyReaderLayout(root);
        // The change-review narrative omits diff fences. Keep all patches from
        // the full export, outside the fixed canvas so its ink stays aligned.
        const visiblePatches = Array.from(frozen.querySelectorAll("pre > code.language-diff"), (code) => code.textContent);
        for (const code of Array.from(content.querySelectorAll("pre > code.language-diff"))) {
          const visible = visiblePatches.indexOf(code.textContent);
          if (visible !== -1) { visiblePatches.splice(visible, 1); continue; }
          if (!omittedPatches) {
            omittedPatches = document.createElement("section"); omittedPatches.className = "reader-content";
            const heading = document.createElement("h2"); heading.textContent = "Change-review patches"; omittedPatches.append(heading);
          }
          omittedPatches.append(code.parentElement!.cloneNode(true));
        }
        content.style.cssText = frozen.style.cssText;
        content.style.position = "relative"; content.style.maxWidth = "none"; content.style.margin = "0";
        content.classList.add("annotation-export-canvas");
        content.replaceChildren(...Array.from(frozen.childNodes));
      };
      return decorate;
    },
  };
}
