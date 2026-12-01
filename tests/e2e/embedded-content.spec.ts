import { expect, test } from "@playwright/test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Catalog } from "../../dist/catalog.js";
import { startDeskServer } from "../../dist/server.js";

test("renders embedded HTML and Excalidraw in the live reader, offline HTML and PDF", async ({ page, context, browser }, testInfo) => {
  const root = await mkdtemp(join(tmpdir(), "mdmaid-embedded-"));
  const workspace = join(root, "workspace");
  await mkdir(workspace);
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP438DwHwAGgAJ/EEwb4QAAAABJRU5ErkJggg==";
  await writeFile(join(workspace, "picture.png"), Buffer.from(png, "base64"));
  const scene = await readFile(new URL("../../examples/request-flow.excalidraw", import.meta.url), "utf8");
  const example = await readFile(new URL("../../examples/embedded-content.md", import.meta.url), "utf8");
  await writeFile(join(workspace, "request-flow.excalidraw"), scene);
  const path = join(workspace, "embedded.md");
  await writeFile(path, example.replace("</section>", '<img src="picture.png" alt="HTML picture" width="40" height="40"></section>'));
  const catalog = await Catalog.open(join(root, "catalog.sqlite3"), { legacyStatePath: false });
  await catalog.addWorkspace({ id: "test", name: "Test", root: workspace, artifactRoots: [workspace] });
  const doc = await catalog.registerDocument({ workspaceId: "test", path, title: "Embedded content", kind: "other", attention: "none" });
  const server = await startDeskServer({ catalog, host: "127.0.0.1", port: 0 });
  try {
    const remoteRequests: string[] = [];
    page.on("request", (request) => { if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== server.url) remoteRequests.push(request.url()); });
    await page.goto(`${server.url}/d/${doc.id}?token=${server.token}`);
    const content = page.locator("#reader-content");
    await expect(content.locator(".excalidraw svg")).toHaveCount(2);
    await expect(content.locator(".excalidraw svg").first()).toBeVisible();
    await expect(content.locator(".excalidraw svg text")).toHaveText(["Excalidraw label", "Reader", "Excalidraw label", "Reader"]);
    await expect(content.locator(".excalidraw image")).toHaveCount(2);
    // A picture in SVG defs is not displayed until a valid use places it.
    await expect(content.locator(".excalidraw use")).toHaveCount(2);
    const imagePixel = await content.locator(".excalidraw svg").first().evaluate(async (svg) => {
      const image = new Image();
      image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg));
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      const drawing = canvas.getContext("2d")!;
      drawing.drawImage(image, 0, 0);
      return Array.from(drawing.getImageData(570, 50, 1, 1).data);
    });
    expect(imagePixel).toEqual([255, 128, 0, 255]);
    await expect(content.getByAltText("HTML picture")).toBeVisible();
    await expect(content.locator("section")).toHaveCSS("display", "grid");
    await expect(content.locator("details")).not.toHaveAttribute("open");
    await content.locator("summary").click();
    await expect(content.getByText("Printable detail content")).toBeVisible();
    await expect(page.locator("#live-status")).toHaveText(/connected/);
    await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "download HTML" }).click();
    const downloaded = testInfo.outputPath("embedded.html");
    await (await downloading).saveAs(downloaded);
    const html = await readFile(downloaded, "utf8");
    expect(html).not.toContain("<script");
    expect(html).not.toContain(server.token);
    const offline = await browser.newContext({ offline: true, javaScriptEnabled: false });
    try {
      const reader = await offline.newPage();
      await reader.goto(pathToFileURL(downloaded).href);
      await expect(reader.locator(".excalidraw svg")).toHaveCount(2);
      await expect(reader.locator(".excalidraw svg").last()).toBeVisible();
      await expect(reader.locator(".excalidraw text")).toHaveText(["Excalidraw label", "Reader", "Excalidraw label", "Reader"]);
      expect(await reader.getByAltText("HTML picture").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
      await expect(reader.locator(".excalidraw image").last()).toHaveAttribute("href", /^data:image\/png;base64,/);
      await expect(reader.locator(".excalidraw use")).toHaveCount(2);
      await expect(reader.getByText("Printable detail content")).toBeVisible();
      await reader.screenshot({ path: testInfo.outputPath("offline.png"), fullPage: true });
    } finally { await offline.close(); }

    await page.exposeFunction("captureEmbeddedPrint", async () => {
      await page.emulateMedia({ media: "print" });
      await expect(page.locator(".document-export .excalidraw svg")).toHaveCount(2);
      await expect(page.locator(".document-export").getByText("Printable detail content")).toBeVisible();
      await page.pdf({ path: testInfo.outputPath("embedded.pdf"), format: "A4" });
      await page.emulateMedia({ media: "screen" });
      await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    });
    await page.evaluate(() => { window.print = () => { void (window as unknown as { captureEmbeddedPrint(): Promise<void> }).captureEmbeddedPrint(); }; });
    await page.getByRole("button", { name: "save PDF", exact: true }).click();
    await expect(page.locator("#export-status")).toHaveText("Print dialog closed.");
    expect(remoteRequests).toEqual([]);

    await rm(join(workspace, "request-flow.excalidraw"));
    await page.reload();
    await expect(content.locator("p.excalidraw-error")).toContainText("Excalidraw");
    await expect(content).toContainText("Reader remains usable.");
    await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
    await page.getByRole("button", { name: "download HTML" }).click();
    await expect(page.locator("#export-status")).toContainText("Excalidraw");

    // An invalid diagram stays local to its fence and makes incomplete exports explicit.
    await writeFile(path, "# Invalid scene\n\n```excalidraw\nnot json\n```\n\nStill readable.");
    await expect(content).toContainText("Still readable.");
    await expect(content.locator("p.excalidraw-error")).toContainText("Excalidraw");
    await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
    await page.getByRole("button", { name: "download HTML" }).click();
    await expect(page.locator("#export-status")).toContainText("Excalidraw");
    await expect(page.locator(".document-export")).toHaveCount(0);
  } finally {
    await context.close(); await server.close(); catalog.close(); await rm(root, { recursive: true, force: true });
  }
});
