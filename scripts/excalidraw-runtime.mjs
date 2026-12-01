import { exportScene } from "@excalidraw/utils";
import DOMPurify from "dompurify";

// Rendering primitives belong to the upstream renderer. This adapter supplies
// the desk's local font and removes active content from the resulting SVG.
export async function renderScene(scene) {
  const svg = await exportScene({
    type: "svg",
    data: scene,
    config: {
      skipInliningFonts: true,
      reuseImages: false,
      embedScene: false,
      renderEmbeddables: false,
      maxWidthOrHeight: 4096,
      canvasBackgroundColor: scene.appState.exportBackground === false ? false : scene.appState.viewBackgroundColor ?? "#ffffff",
      environment: { loadFonts: async () => { await document.fonts.ready; } },
    },
  });
  for (const text of svg.querySelectorAll("text")) text.setAttribute("font-family", "Departure Mono, monospace");
  // Prefix IDs so frames and fill patterns in different diagrams stay isolated.
  const prefix = `excalidraw-${crypto.randomUUID()}-`;
  const ids = new Map();
  for (const element of svg.querySelectorAll("[id]")) {
    const id = element.id;
    ids.set(id, prefix + id);
    element.id = ids.get(id);
  }
  for (const element of svg.querySelectorAll("*")) {
    for (const attribute of Array.from(element.attributes)) {
      let value = attribute.value.replace(/url\(#([^)]*)\)/g, (match, id) => ids.has(id) ? `url(#${ids.get(id)})` : match);
      if ((attribute.name === "href" || attribute.name === "xlink:href") && value.startsWith("#") && ids.has(value.slice(1))) {
        value = "#" + ids.get(value.slice(1));
      }
      if (value !== attribute.value) element.setAttribute(attribute.name, value);
    }
  }
  const clean = DOMPurify.sanitize(svg.outerHTML, {
    USE_PROFILES: { svg: true },
    ADD_TAGS: ["use"],
    FORBID_TAGS: ["foreignObject", "script", "a", "style", "metadata"],
    FORBID_ATTR: ["style"],
    RETURN_DOM_FRAGMENT: true,
  });
  const result = clean.querySelector("svg");
  if (!result) throw new Error("Excalidraw did not return an SVG.");
  const localIds = new Set(Array.from(result.querySelectorAll("[id]"), (element) => element.id));
  for (const reference of result.querySelectorAll("use")) {
    const href = reference.getAttribute("href") ?? reference.getAttribute("xlink:href") ?? "";
    if (!href.startsWith("#") || !localIds.has(href.slice(1))) throw new Error("Excalidraw returned an invalid image reference.");
  }
  return result;
}
