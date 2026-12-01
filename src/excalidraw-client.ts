import { isExcalidrawAssetSource, parseExcalidrawScene, type ExcalidrawScene } from "./excalidraw-scene.js";

interface SceneRuntime { renderScene(scene: ExcalidrawScene): Promise<SVGSVGElement> }
let runtime: Promise<SceneRuntime> | undefined;

/** Enhance mdmaid's rendered fences; Markdown parsing stays in mdmaid. */
export async function renderExcalidrawDiagrams(root: HTMLElement, documentId: string, strict = false): Promise<void> {
  const blocks = Array.from(root.querySelectorAll<HTMLElement>("pre > code.language-excalidraw, .excalidraw-source"));
  for (const [index, block] of blocks.entries()) {
    const isReference = block.classList.contains("excalidraw-source");
    const sourceBlock = isReference ? block : block.parentElement!;
    try {
      if (index >= 32) throw new Error("Excalidraw documents support at most 32 diagrams.");
      let source = block.textContent ?? "";
      if (isReference) {
        const path = block.getAttribute("data-excalidraw-src") ?? "";
        if (!isExcalidrawAssetSource(path, documentId)) throw new Error("Invalid Excalidraw source.");
        const response = await fetch(path, { credentials: "same-origin", redirect: "error", signal: AbortSignal.timeout(15_000) });
        if (!response.ok || response.headers.get("content-type") !== "application/vnd.excalidraw+json") throw new Error("Excalidraw asset is unavailable.");
        source = await response.text();
      }
      const scene = parseExcalidrawScene(source);
      const figure = document.createElement("figure");
      figure.className = "excalidraw";
      figure.setAttribute("role", "img");
      figure.setAttribute("aria-label", block.getAttribute("aria-label") ?? "Excalidraw diagram");
      if (scene.elements.every((element) => element.isDeleted === true)) {
        figure.textContent = "Empty Excalidraw diagram";
      } else {
        const path = "/assets/excalidraw-runtime.js";
        runtime ??= import(path) as Promise<SceneRuntime>;
        figure.append(await (await runtime).renderScene(scene));
      }
      sourceBlock.replaceWith(figure);
    } catch {
      const message = "Excalidraw diagram could not render. The scene may be missing, invalid or unsupported.";
      if (strict) throw new Error(message);
      sourceBlock.classList.add("excalidraw-error");
      const diagnostic = document.createElement("p");
      diagnostic.className = "excalidraw-error";
      diagnostic.textContent = message;
      sourceBlock.before(diagnostic);
    }
  }
}
