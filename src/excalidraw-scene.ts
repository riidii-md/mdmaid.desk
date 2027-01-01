const MAX_SCENE_CHARACTERS = 512 * 1024;
const ELEMENT_TYPES = new Set(["rectangle", "ellipse", "diamond", "line", "arrow", "freedraw", "text", "image", "frame"]);
const RASTER_DATA = /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i;
const COLOR = /^(?:#[a-f0-9]{3,8}|[a-z]{1,24})$/i;
const OMITTED_FIELDS = new Set(["link", "customData", "url"]);

export interface ExcalidrawScene {
  elements: Record<string, unknown>[];
  appState: { viewBackgroundColor?: string; exportBackground?: boolean };
  files: Record<string, { id: string; mimeType: string; dataURL: string; created: number }>;
}

export function isExcalidrawAssetSource(source: string, documentId: string): boolean {
  if (documentId === "explorer") {
    return /^\/api\/v1\/explorer\?op=media&root=[a-f0-9]{20}&path=[^&#]+(?:&space=[a-z0-9-]+)?$/.test(source);
  }
  if (!/^doc-[a-f0-9]{20}$/.test(documentId)) return false;
  const match = new RegExp(`^/d/${documentId}/media/source-[a-f0-9]{20}(?:\\?([^#]*))?$`).exec(source);
  if (!match) return false;
  const parameters = new URLSearchParams(match[1] ?? "");
  let valid = true;
  parameters.forEach((value, key) => {
    if (parameters.getAll(key).length !== 1 || !(
      (key === "space" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value)) ||
      (key === "view" && (value === "docs" || value === "change-reviews")) ||
      (key === "actions" && value === "1")
    )) valid = false;
  });
  return valid;
}

/** Validate presentation input before handing it to Excalidraw's own renderer. */
export function parseExcalidrawScene(source: string): ExcalidrawScene {
  const fail = (): never => { throw new Error("Excalidraw scene is invalid or exceeds the supported limits."); };
  if (source.length > MAX_SCENE_CHARACTERS) fail();
  let value: unknown;
  try { value = JSON.parse(source); } catch { fail(); }
  if (!record(value) || value.type !== "excalidraw" || value.version !== 2 ||
    !Array.isArray(value.elements) || value.elements.length > 1_000) return fail();
  const files: ExcalidrawScene["files"] = {};
  if (value.files !== undefined) {
    if (!record(value.files) || Object.keys(value.files).length > 100) return fail();
    for (const [id, file] of Object.entries(value.files)) {
      if (!safeId(id) || !record(file) || typeof file.dataURL !== "string" || !RASTER_DATA.test(file.dataURL)) return fail();
      const mimeType = `image/${RASTER_DATA.exec(file.dataURL)![1]!.toLowerCase()}`;
      if (file.mimeType !== mimeType) return fail();
      files[id] = { id, mimeType, dataURL: file.dataURL, created: 0 };
    }
  }
  let points = 0;
  const ids = new Set<string>();
  const elements = value.elements.map((element: unknown): Record<string, unknown> => {
    if (!record(element) || typeof element.type !== "string" || !ELEMENT_TYPES.has(element.type)) return fail();
    if (element.id !== undefined) {
      if (!safeId(element.id) || ids.has(element.id)) return fail();
      ids.add(element.id);
    }
    for (const field of ["x", "y", "width", "height"]) {
      const number = element[field];
      if (typeof number !== "number" || !Number.isFinite(number) || Math.abs(number) > 100_000 ||
        ((field === "width" || field === "height") && number < 0)) return fail();
    }
    for (const field of ["strokeColor", "backgroundColor"]) {
      if (element[field] !== undefined && (typeof element[field] !== "string" || !COLOR.test(element[field]))) return fail();
    }
    for (const [field, minimum, maximum] of [
      ["fontSize", 1, 1_000], ["strokeWidth", 0, 100], ["roughness", 0, 10],
      ["opacity", 0, 100], ["lineHeight", 0.5, 5], ["angle", -1_000, 1_000],
    ] as const) {
      const number = element[field];
      if (number !== undefined && (typeof number !== "number" || !Number.isFinite(number) || number < minimum || number > maximum)) return fail();
    }
    if (element.points !== undefined) {
      if (!Array.isArray(element.points) || (points += element.points.length) > 20_000 ||
        element.points.some((point: unknown) => !Array.isArray(point) || point.length !== 2 ||
          point.some((coordinate: unknown) => typeof coordinate !== "number" || !Number.isFinite(coordinate) || Math.abs(coordinate) > 100_000))) return fail();
    }
    if (element.type === "image" && (typeof element.fileId !== "string" || !Object.hasOwn(files, element.fileId))) return fail();
    if (element.type === "text" && (typeof element.text !== "string" || element.text.length > 20_000)) return fail();
    // Keep editor extensions and navigation out of the derived presentation.
    const clean = Object.fromEntries(Object.entries(element).filter(([key]) => !OMITTED_FIELDS.has(key)));
    if (!boundedValues(clean)) return fail();
    return clean;
  });
  const appState: ExcalidrawScene["appState"] = {};
  if (value.appState !== undefined) {
    if (!record(value.appState)) return fail();
    if (value.appState.viewBackgroundColor !== undefined) {
      if (typeof value.appState.viewBackgroundColor !== "string" || !COLOR.test(value.appState.viewBackgroundColor)) return fail();
      appState.viewBackgroundColor = value.appState.viewBackgroundColor;
    }
    if (value.appState.exportBackground !== undefined) {
      if (typeof value.appState.exportBackground !== "boolean") return fail();
      appState.exportBackground = value.appState.exportBackground;
    }
  }
  return { elements, appState, files };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9_-]{1,200}$/i.test(value) && !["__proto__", "constructor", "prototype"].includes(value);
}

function boundedValues(value: unknown, depth = 0): boolean {
  if (depth > 8) return false;
  if (typeof value === "number") return Number.isFinite(value) && Math.abs(value) <= 1e15;
  if (typeof value === "string") return value.length <= 20_000;
  if (Array.isArray(value)) return value.length <= 20_000 && value.every((child) => boundedValues(child, depth + 1));
  if (record(value)) return Object.entries(value).every(([key, child]) =>
    !["__proto__", "constructor", "prototype"].includes(key) && boundedValues(child, depth + 1));
  return value === null || typeof value === "boolean";
}
