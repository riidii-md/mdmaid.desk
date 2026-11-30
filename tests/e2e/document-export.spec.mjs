import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test as base, expect } from "@playwright/test";

import { Catalog } from "../../dist/catalog.js";
import { startDeskServer } from "../../dist/server.js";

const title = "Sharing / report: Проба";
const test = base.extend({
  desk: async ({ context }, use) => {
    const root = await mkdtemp(join(tmpdir(), "mdmaid-export-e2e-"));
    const workspace = join(root, "workspace");
    await mkdir(workspace);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP438DwHwAGgAJ/EEwb4QAAAABJRU5ErkJggg==", "base64");
    const picture = join(workspace, "picture.png");
    await writeFile(picture, png);
    await writeFile(join(workspace, "picture.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><rect width="200" height="80" fill="orange"/><text x="10" y="40">Local SVG</text></svg>');
    await writeFile(join(workspace, "source.ts"), "export const value = 1;");
    const path = join(workspace, "document.md");
    await writeFile(path, [
      "# Shared document", "", "## Details", "", "Offline document text.", "",
      "[jump](#details)", "[source](source.ts)", "[external](https://example.com/reference)", "",
      "![Local picture](picture.png)", "![Vector picture](picture.svg)",
      `![Inline picture](data:image/png;base64,${png.toString("base64")})`, "",
      "| Name | Value |", "| --- | --- |", "| Sharing | Offline |", "",
      "```mermaid", "graph LR", "  Draft --> Shared", "```", "",
      ...["first.ts", "second.ts"].flatMap((name) => [
        "```diff", `diff --git a/${name} b/${name}`, `--- a/${name}`, `+++ b/${name}`,
        "@@ -1 +1 @@", "-const oldValue = 1;", "+const newValue = 2;", "```", "",
      ]),
    ].join("\n"));
    const catalog = await Catalog.open(join(root, "catalog.sqlite3"), { legacyStatePath: false });
    await catalog.addWorkspace({ id: "test", name: "Test", root: workspace, artifactRoots: [workspace] });
    catalog.createSpace({ id: "export-test", name: "Export test", matchers: [{ kind: "tag", value: "export-test" }] });
    const document = await catalog.registerDocument({ workspaceId: "test", path, kind: "change-review", title, attention: "review", tags: ["export-test"] });
    const server = await startDeskServer({ catalog });
    try {
      await use({ server, document, picture, path });
    } finally {
      // Release the browser's live stream and keep-alive sockets before closing
      // the server; otherwise Node 22 can wait indefinitely during teardown.
      await context.close();
      await server.close();
      catalog.close();
      await rm(root, { recursive: true, force: true });
    }
  },
});

async function openDocument(page, desk, { waitForLive = true } = {}) {
  await page.goto(`${desk.server.url}/d/${desk.document.id}?token=${desk.server.token}`);
  // The initial open can refresh the reader after controls first become enabled.
  // Tests that deliberately hold /opened release it at their own checkpoint.
  if (waitForLive) await expect(page.locator("#live-status")).toHaveText(/connected/);
  await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
}

async function holdOpenedRequest(page) {
  // Controls become available before recording the open triggers a live refresh.
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/v1/documents/*/opened", async (route) => {
    await gate;
    await route.continue();
  });
  return release;
}

test("downloads one title-named file with pictures, diagrams and every patch, readable offline", async ({ page, browser, desk }, testInfo) => {
  await openDocument(page, desk);
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "download HTML" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("Sharing report Проба.html");
  const path = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(path);
  const html = await readFile(path, "utf8");
  expect(html).toContain("data:font/woff2;base64,");
  expect(html).not.toMatch(/src="(?:\/|https?:)|href="\/(?:assets|d)\//);
  expect(html).not.toContain(desk.server.token);
  expect(html).not.toContain("<script");
  expect(html).toContain("script-src 'none'");

  const offline = await browser.newContext({ offline: true, javaScriptEnabled: false });
  try {
    const reader = await offline.newPage();
    const requests = [];
    reader.on("request", (request) => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
    await reader.goto(pathToFileURL(path).href);
    await expect(reader).toHaveTitle(title);
    await expect(reader.getByText("Offline document text.")).toBeVisible();
    await expect(reader.locator("pre").filter({ hasText: "second.ts" })).toBeVisible();
    await expect(reader.locator(".mermaid svg")).toBeVisible();
    await expect(reader.locator("img")).toHaveCount(3);
    expect(await reader.locator("img").evaluateAll((images) => images.every((image) => image.complete && image.naturalWidth > 0))).toBe(true);
    await reader.getByRole("link", { name: "jump", exact: true }).click();
    expect(new URL(reader.url()).hash).toBe("#details");
    expect(requests).toEqual([]);
    await reader.screenshot({ path: testInfo.outputPath("offline.png"), fullPage: true });
  } finally {
    await offline.close();
  }
});

test("keeps every patch when blank-space handwriting preserves the narrative layout", async ({ page, browser, desk }, testInfo) => {
  const releaseOpened = await holdOpenedRequest(page);
  try {
    await openDocument(page, desk, { waitForLive: false });
    await page.goto(`${desk.server.url}/d/${desk.document.id}?annotation-prototype=1`);
    await page.locator("#change-view-document").click();
    const paper = page.locator("#reader-content");
    await expect(paper.locator(".mermaid svg")).toBeVisible();
    const launcher = page.getByRole("button", { name: "Annotations", exact: true });
    const tools = page.getByRole("dialog", { name: "Annotations", exact: true });
    await launcher.click();
    await tools.getByRole("button", { name: "Pen", exact: true }).click();
    await paper.evaluate((p) => window.scrollBy(0, p.getBoundingClientRect().top - 300));
    const bounds = await paper.boundingBox();
    await page.mouse.move(bounds.x + 7, bounds.y + 30);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 9, bounds.y + 100, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator(".annotation-ink")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await launcher.click();
    await tools.getByLabel("Include annotations in exports").check();
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "download HTML" }).click();
    const path = testInfo.outputPath("annotated-review.html");
    await (await downloading).saveAs(path);
    const offline = await browser.newContext({ offline: true, javaScriptEnabled: false });
    try {
      const reader = await offline.newPage();
      await reader.goto(pathToFileURL(path).href);
      await expect(reader.getByText("Offline document text.")).toBeVisible();
      await expect(reader.locator(".annotation-export-ink")).toHaveCount(1);
      await expect(reader.locator("pre").filter({ hasText: "first.ts" })).toHaveCount(1);
      await expect(reader.locator("pre").filter({ hasText: "second.ts" })).toHaveCount(1);
      await expect(reader.locator(".mermaid svg")).toBeVisible();
      expect(await reader.locator("img").evaluateAll((images) => images.length === 3 && images.every((image) => image.complete && image.naturalWidth > 0))).toBe(true);
    } finally { await offline.close(); }
  } finally {
    releaseOpened();
  }
});

test("print and Save as PDF prepare the full document and restore the reader after closing", async ({ page, desk }, testInfo) => {
  await openDocument(page, desk);
  const previousTitle = await page.title();
  let printed = 0;
  await page.exposeFunction("capturePrint", async () => {
    await page.emulateMedia({ media: "print" });
    expect(await page.title()).toBe("Sharing report Проба");
    expect(await page.locator(".workspace").evaluate((element) => getComputedStyle(element).display)).toBe("none");
    expect(await page.locator(".document-export").innerText()).toContain("second.ts");
    expect(await page.locator(".document-export img").evaluateAll((images) => images.every((image) => image.naturalWidth > 0))).toBe(true);
    const pdf = await page.pdf({ path: testInfo.outputPath(`document-${printed}.pdf`), format: "A4" });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    printed += 1;
    await page.emulateMedia({ media: "screen" });
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  });
  await page.evaluate(() => {
    window.print = () => { void window.capturePrint(); };
  });
  for (const name of ["save PDF", "print"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.locator("#export-status")).toHaveText("Print dialog closed.");
    await expect(page.locator(".document-export")).toHaveCount(0);
    await expect(page).toHaveTitle(previousTitle);
    await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
  }
  expect(printed).toBe(2);
});

test("finishes an HTML download when a live refresh arrives during preparation", async ({ page, context, desk }) => {
  await context.addInitScript(() => {
    window.catalogEvents = 0;
    const NativeEventSource = window.EventSource;
    window.EventSource = class extends NativeEventSource {
      constructor(...args) {
        super(...args);
        this.addEventListener("catalog-invalidated", () => window.catalogEvents++);
      }
    };
  });
  await openDocument(page, desk);
  await expect(page.locator("#live-status")).toHaveText(/connected/);
  let releaseMedia;
  const mediaGate = new Promise((resolve) => { releaseMedia = resolve; });
  let mediaRequested;
  const requested = new Promise((resolve) => { mediaRequested = resolve; });
  await page.route("**/media/**", async (route) => {
    if (route.request().resourceType() !== "fetch") return route.continue();
    mediaRequested();
    await mediaGate;
    await route.continue();
  });
  const downloading = page.waitForEvent("download", { timeout: 10000 });
  await page.getByRole("button", { name: "download HTML" }).click();
  await requested;
  const before = await page.evaluate(() => window.catalogEvents);
  await writeFile(desk.path, `${await readFile(desk.path, "utf8")}\n\nSource updated.\n`);
  const updated = await page.request.post(`${desk.server.url}/api/v1/documents`, {
    headers: { authorization: `Bearer ${desk.server.token}` },
    data: {
      workspaceId: "test", path: desk.path, kind: "change-review", title,
      attention: "review", tags: ["export-test"],
    },
  });
  expect(updated.ok()).toBe(true);
  await expect.poll(() => page.evaluate(() => window.catalogEvents)).toBeGreaterThan(before);
  releaseMedia();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("Sharing report Проба.html");
  await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
});

test("reports a missing picture without downloading or printing an incomplete document", async ({ page, desk }) => {
  // Reader controls become available before /opened finishes. Hold that request
  // so the initial live refresh arrives after the export has reported its error.
  const releaseOpened = await holdOpenedRequest(page);
  try {
    await openDocument(page, desk, { waitForLive: false });
    await rm(desk.picture);
    let downloads = 0;
    page.on("download", () => downloads++);
    await page.getByRole("button", { name: "download HTML" }).click();
    await expect(page.locator("#export-status")).toContainText("unavailable");
    const refreshed = page.waitForResponse((response) =>
      new URL(response.url()).pathname === `/api/v1/documents/${desk.document.id}/render`,
    );
    releaseOpened();
    await refreshed;
    await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
    await expect(page.locator("#export-status")).toContainText("unavailable");
    await expect(page.locator(".document-export")).toHaveCount(0);
    expect(downloads).toBe(0);

    await page.locator("#reader-back").click();
    await expect(page.locator("#queue-panel")).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
    await expect(page.locator("#export-status")).toBeEmpty();
  } finally {
    releaseOpened();
  }
});

test("keeps an export error after a live refresh deferred during preparation", async ({ page, context, desk }) => {
  await context.addInitScript(() => {
    window.catalogEvents = 0;
    const NativeEventSource = window.EventSource;
    window.EventSource = class extends NativeEventSource {
      constructor(...args) {
        super(...args);
        this.addEventListener("catalog-invalidated", () => window.catalogEvents++);
      }
    };
  });
  await openDocument(page, desk);
  await expect(page.locator("#live-status")).toHaveText(/connected/);
  await rm(desk.picture);
  let releaseMedia;
  const mediaGate = new Promise((resolve) => { releaseMedia = resolve; });
  let mediaRequested;
  const requested = new Promise((resolve) => { mediaRequested = resolve; });
  await page.route("**/media/**", async (route) => {
    if (route.request().resourceType() !== "fetch") return route.continue();
    mediaRequested();
    await mediaGate;
    await route.continue();
  });
  try {
    let downloads = 0;
    page.on("download", () => downloads++);
    await page.getByRole("button", { name: "download HTML" }).click();
    await requested;
    const before = await page.evaluate(() => window.catalogEvents);
    await writeFile(desk.path, `${await readFile(desk.path, "utf8")}\n\nUpdated while export failed.\n`);
    const updated = await page.request.post(`${desk.server.url}/api/v1/documents`, {
      headers: { authorization: `Bearer ${desk.server.token}` },
      data: {
        workspaceId: "test", path: desk.path, kind: "change-review", title,
        attention: "review", tags: ["export-test"],
      },
    });
    expect(updated.ok()).toBe(true);
    await expect.poll(() => page.evaluate(() => window.catalogEvents)).toBeGreaterThan(before);
    const refreshed = page.waitForResponse((response) =>
      new URL(response.url()).pathname === `/api/v1/documents/${desk.document.id}/render`,
    );
    releaseMedia();
    await refreshed;
    await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
    await expect(page.locator("#reader-content")).toContainText("Updated while export failed.");
    await expect(page.locator("#export-status")).toContainText("unavailable");
    await expect(page.locator(".document-export")).toHaveCount(0);
    expect(downloads).toBe(0);
  } finally {
    releaseMedia();
  }
});

test("disables exports when the document source is missing", async ({ page, desk }) => {
  await openDocument(page, desk);
  await rm(desk.path);
  await page.reload();
  await expect(page.getByText("Source file is missing", { exact: true })).toBeVisible();
  for (const name of ["print", "save PDF", "download HTML"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeDisabled();
  }
});

test("restores the reader when the browser refuses to print", async ({ page, desk }) => {
  await openDocument(page, desk);
  const previousTitle = await page.title();
  await page.evaluate(() => {
    window.print = () => { throw new Error("Printing is unavailable in this browser."); };
  });
  await page.getByRole("button", { name: "print", exact: true }).click();
  await expect(page.locator("#export-status")).toContainText("Printing is unavailable");
  await expect(page).toHaveTitle(previousTitle);
  await expect(page.locator(".document-export")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
  expect(await page.locator("body").getAttribute("class")).not.toContain("printing-export");
});

test("does not download an export after the reader navigates away during preparation", async ({ page, desk }) => {
  const releaseOpened = await holdOpenedRequest(page);
  let allowMedia;
  const mediaGate = new Promise((resolve) => { allowMedia = resolve; });
  let mediaRequested;
  const requested = new Promise((resolve) => { mediaRequested = resolve; });
  try {
    await openDocument(page, desk, { waitForLive: false });
    await page.route("**/media/**", async (route) => {
      if (route.request().resourceType() !== "fetch") return route.continue();
      mediaRequested();
      await mediaGate;
      await route.continue();
    });
    let downloads = 0;
    page.on("download", () => downloads++);
    await page.getByRole("button", { name: "download HTML" }).click();
    await requested;
    await expect(page.locator(".document-export")).toHaveCount(1);
    await page.getByRole("button", { name: "← queue", exact: true }).click();
    allowMedia();
    await expect(page.locator(".document-export")).toHaveCount(0);
    await expect(page.locator("#queue-panel")).toBeVisible();
    expect(downloads).toBe(0);
  } finally {
    allowMedia();
    releaseOpened();
  }
});

test("embeds SVG image elements and rejects remote pictures without leaving a partial export", async ({ page, desk }) => {
  await openDocument(page, desk);
  const media = desk.document.sourceLinks.find(({ href }) => href === "picture.png");
  const result = await page.evaluate(async ({ id, mediaId }) => {
    const { prepareDocumentExport } = await import("/assets/document-export.js");
    const document = { id, title: "SVG image" };
    const prepared = await prepareDocumentExport({
      document,
      content: `<svg xmlns="http://www.w3.org/2000/svg"><image href="/d/${id}/media/${mediaId}" width="20" height="20"/></svg>`,
    }, "light");
    const embedded = prepared.html.includes('href="data:image/png;base64,');
    prepared.dispose();
    try {
      await prepareDocumentExport({ document, content: '<img src="https://example.com/remote.png">' }, "light");
      return { embedded, error: "" };
    } catch (error) {
      return { embedded, error: error.message };
    }
  }, { id: desk.document.id, mediaId: media.id });
  expect(result.embedded).toBe(true);
  expect(result.error).toContain("Cannot export this picture");
  await expect(page.locator(".document-export")).toHaveCount(0);
});

test("exports pictures through the selected Space", async ({ page, desk }) => {
  await page.goto(`${desk.server.url}/d/${desk.document.id}?space=export-test&token=${desk.server.token}`);
  await expect(page.locator("#live-status")).toHaveText(/connected/);
  await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "download HTML" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("Sharing report Проба.html");
  await expect(page.locator("#export-status")).toHaveText("HTML downloaded.");
});
