import { mkdtemp, mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { Catalog } from "../../dist/catalog.js";
import { startDeskServer } from "../../dist/server.js";

for (const width of [1280, 390]) test(`annotation prototype coexists with comments and follows image reflow (${width})`, async ({ page, context, browser }, testInfo) => {
  await page.setViewportSize({ width, height: 900 });
  const root = await mkdtemp(join(tmpdir(), "desk-annotation-"));
  const workspace = join(root, "workspace");
  await mkdir(workspace);
  const source = join(workspace, "demo.md");
  const text = "Select this exact excerpt with several words that wrap onto multiple lines on a narrow reader. ".repeat(3);
  await writeFile(source, `# Annotation study\n\n${text}\n\n![Workflow](flow.svg)\n\n[Jump to heading](#annotation-study)\n`);
  await writeFile(join(workspace, "flow.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="300"><rect width="800" height="300" fill="#e4efda"/><text x="60" y="150" font-size="32">Draft → Review → Publish</text></svg>');
  const catalog = await Catalog.open(join(root, "catalog.sqlite3"), { legacyStatePath: false });
  await catalog.addWorkspace({ id: "demo", name: "Demo", root: workspace, artifactRoots: [workspace] });
  const doc = await catalog.registerDocument({ workspaceId: "demo", path: source, kind: "brief", title: "Annotation study", attention: "none" });
  const server = await startDeskServer({ catalog });
  try {
    await page.goto(`${server.url}/d/${doc.id}?token=${server.token}`);
    await expect(page.locator("#live-status")).toHaveText(/connected/);
    await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
    await expect(page.locator("#reader-content img")).toBeVisible();
    await expect(page.getByRole("region", { name: "Annotation prototype" })).toHaveCount(0);
    const paper = page.locator("#reader-content");
    const readingLayout = (await paper.boundingBox())!;
    await page.goto(`${server.url}/d/${doc.id}?annotation-prototype=1`);
    await expect(page.locator("#live-status")).toHaveText(/connected/);
    await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
    const launcher = page.getByRole("button", { name: "Annotations", exact: true });
    const toolbar = page.getByRole("dialog", { name: "Annotations", exact: true });
    const openTools = async () => { if (!await toolbar.isVisible()) await launcher.click(); };
    const chooseTool = async (name: string) => {
      await openTools();
      await toolbar.getByRole("button", { name, exact: true }).click();
      await expect(toolbar).toBeHidden();
    };
    const chooseColor = async (name: string) => {
      await openTools();
      const swatch = toolbar.getByRole("group", { name: "Annotation color" }).getByRole("button", { name, exact: true });
      await swatch.click();
      await expect(swatch).toHaveAttribute("aria-pressed", "true");
      await launcher.click();
    };
    await expect(launcher).toBeVisible();
    await expect(launcher).toHaveAttribute("aria-expanded", "false");
    await expect(toolbar).toBeHidden();
    const compactLayout = (await paper.boundingBox())!;
    expect(Math.abs(compactLayout.y - readingLayout.y)).toBeLessThan(1);
    await openTools();
    await expect(toolbar).toBeVisible();
    expect((await paper.boundingBox())!.y).toBe(compactLayout.y);
    await page.keyboard.press("Escape");
    await expect(toolbar).toBeHidden();
    await expect(launcher).toBeFocused();

    // Start in the paper's blank padding, then draw across the whitespace.
    await chooseTool("Pen");
    await paper.evaluate((p) => window.scrollBy(0, p.getBoundingClientRect().top - window.innerHeight * .4));
    const blank = (await paper.boundingBox())!;
    const beforeStroke = await page.evaluate(() => scrollY);
    await page.mouse.move(blank.x + 7, blank.y + 40);
    await page.mouse.down();
    await page.mouse.move(blank.x + 9, blank.y + 110, { steps: 12 });
    await page.mouse.up();
    await expect(page.locator(".annotation-ink polyline")).toHaveCount(1);
    expect(await page.evaluate(() => scrollY)).toBe(beforeStroke);
    await page.reload();
    await expect(page.locator("#live-status")).toHaveText(/connected/);
    await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
    await expect(page.locator(".annotation-ink polyline")).toHaveCount(1);
    await expect(toolbar).toBeHidden();
    const dock = (await launcher.boundingBox())!;
    expect(dock.x).toBeGreaterThanOrEqual(0);
    expect(dock.y + dock.height).toBeLessThanOrEqual(900);
    expect(dock.x + dock.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: testInfo.outputPath("floating-annotations.png"), fullPage: true });
    await page.setViewportSize({ width: width === 1280 ? 600 : 1100, height: 900 });
    await expect(page.locator("#annotation-list")).toContainText("layout changed");
    await expect(page.locator(".annotation-ink polyline")).toHaveCount(0);
    await page.setViewportSize({ width, height: 900 });
    await openTools();
    await expect(toolbar).toContainText("Document space");
    await toolbar.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.locator(".annotation-item")).toHaveCount(0);

    await chooseTool("Highlight");
    await chooseColor("Green");
    await page.locator("#reader-content p").first().evaluate((p) => {
      const range = document.createRange();
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      const nodes: Node[] = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node);
      range.setStart(nodes[0]!, 0);
      range.setEnd(nodes.at(-1)!, nodes.at(-1)!.textContent!.length);
      getSelection()!.removeAllRanges(); getSelection()!.addRange(range);
      p.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
    await expect(page.locator(".annotation-highlight")).not.toHaveCount(0);
    await expect(page.locator(".annotation-highlight").first()).toHaveAttribute("fill", "#4c9658");
    await expect(page.locator("#annotation-list")).toContainText(text.trim());
    await openTools();
    await page.locator("#annotation-list").getByRole("button", { name: "Comment", exact: true }).click();
    await expect(toolbar).toBeHidden();
    await page.locator("#review-feedback-message").fill("Clarify the selected excerpt.");
    await page.locator("#review-feedback-save").click();
    await expect(page.locator("#review-feedback-list")).toContainText("Clarify the selected excerpt.");
    const image = page.locator("#reader-content img");
    const previousImage = await image.elementHandle();
    if (!previousImage) throw new Error("The reader image is missing before feedback submission.");
    await page.locator("#feedback-send").click();
    // Observe the replacement itself; history can arrive before the live render.
    await expect.poll(() => previousImage.evaluate((node) => node.isConnected)).toBe(false);
    await previousImage.dispose();
    await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
    await expect(page.locator("#feedback-history")).toContainText("Clarify the selected excerpt.");
    await image.scrollIntoViewIfNeeded();
    await chooseTool("Circle");
    await chooseColor("Blue");
    await image.scrollIntoViewIfNeeded();
    const box = (await image.boundingBox())!;
    await page.mouse.move(box.x + box.width * .2, box.y + box.height * .2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .8, box.y + box.height * .8, { steps: 12 });
    await page.mouse.up();
    await expect(page.locator(".annotation-ink ellipse")).toHaveCount(1);
    await expect(page.locator(".annotation-ink ellipse")).toHaveAttribute("stroke", "#3575d3");
    await page.keyboard.press("Escape");
    await expect(launcher).toHaveAttribute("data-tool", "read");
    for (const name of ["Pen", "Line", "Arrow"]) {
      await chooseTool(name);
      await image.scrollIntoViewIfNeeded();
      const bounds = (await image.boundingBox())!;
      await page.mouse.move(bounds.x + bounds.width * .3, bounds.y + bounds.height * .3);
      await page.mouse.down();
      await page.mouse.move(bounds.x + bounds.width * .6, bounds.y + bounds.height * .6, { steps: 8 });
      await page.mouse.up();
      await expect(page.locator(".annotation-item")).toHaveCount(3);
      await openTools();
      await toolbar.getByRole("button", { name: "Undo", exact: true }).click();
      await expect(page.locator(".annotation-item")).toHaveCount(2);
    }
    await openTools();
    await toolbar.getByRole("button", { name: "Hide annotations", exact: true }).click();
    await expect(page.locator(".annotation-ink ellipse")).toHaveCount(0);
    await toolbar.getByRole("button", { name: "Show annotations", exact: true }).click();
    await expect(page.locator(".annotation-ink ellipse")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await page.reload();
    await expect(page.locator("#live-status")).toHaveText(/connected/);
    await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
    await expect(page.locator(".annotation-ink ellipse")).toHaveCount(1);
    await expect(page.locator(".annotation-ink ellipse")).toHaveAttribute("stroke", "#3575d3");
    await expect(page.locator("#feedback-history")).toContainText("Clarify the selected excerpt.");
    await page.setViewportSize({ width: width === 1280 ? 500 : 1200, height: 900 });
    await image.scrollIntoViewIfNeeded();
    const resized = (await image.boundingBox())!;
    const ellipse = (await page.locator(".annotation-ink ellipse").boundingBox())!;
    // Browser bounds include the 0.007 normalized stroke width.
    expect(Math.abs(ellipse.x - resized.x - resized.width * .1965)).toBeLessThan(3);
    expect(Math.abs(ellipse.width - resized.width * .607)).toBeLessThan(3);
    await page.screenshot({ path: testInfo.outputPath("annotation-reflow.png"), fullPage: true });
    await openTools();
    await toolbar.getByRole("button", { name: "Hide annotations" }).click();
    await expect(page.locator(".annotation-ink ellipse")).toHaveCount(0);
    await toolbar.getByRole("button", { name: "Show annotations" }).click();
    await expect(page.locator(".annotation-ink ellipse")).toHaveCount(1);
    await page.evaluate(() => { document.documentElement.style.zoom = "1.25"; });
    await image.scrollIntoViewIfNeeded();
    await expect.poll(async () => {
      const i = (await image.boundingBox())!, e = (await page.locator(".annotation-ink ellipse").boundingBox())!;
      return Math.abs(e.x + e.width / 2 - i.x - i.width / 2);
    }).toBeLessThan(3);
    await page.evaluate(() => { document.documentElement.style.zoom = "1"; });
    const jsonDownload = page.waitForEvent("download");
    await openTools();
    await toolbar.getByRole("button", { name: "Download feedback JSON" }).click();
    const jsonPath = testInfo.outputPath("feedback.json");
    await (await jsonDownload).saveAs(jsonPath);
    const feedback = JSON.parse(await readFile(jsonPath, "utf8"));
    expect(feedback.feedback[0].comments[0].message).toBe("Clarify the selected excerpt.");
    expect(feedback.annotations[0].target.exact.trim()).toBe(text.trim());
    expect(feedback.annotations[0].color).toBe("green");
    expect(feedback.annotations[1].commentId).toBe(feedback.feedback[0].comments[0].id);
    await chooseTool("Pen");
    await image.scrollIntoViewIfNeeded();
    const target = (await image.boundingBox())!;
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height + 20, { steps: 6 });
    await page.mouse.up();
    await expect(page.locator("#annotation-prototype [role='status']")).toContainText("cancelled");
    await expect(page.locator(".annotation-item")).toHaveCount(2);
    await page.keyboard.press("Escape");

    // The export must retain ordinary text ink and strokes started in blank space.
    await chooseTool("Line");
    await chooseColor("Purple");
    const paragraph = page.locator("#reader-content p").first();
    await paragraph.scrollIntoViewIfNeeded();
    const block = (await paragraph.boundingBox())!;
    await page.mouse.move(block.x + block.width * .2, block.y + block.height * .35);
    await page.mouse.down();
    await page.mouse.move(block.x + block.width * .75, block.y + block.height * .6, { steps: 8 });
    await page.mouse.up();
    await chooseTool("Pen");
    await paper.evaluate((p) => window.scrollBy(0, p.getBoundingClientRect().top - window.innerHeight * .4));
    const margin = (await paper.boundingBox())!;
    await page.mouse.move(margin.x + 7, margin.y + 30);
    await page.mouse.down();
    await page.mouse.move(margin.x + 9, margin.y + 100, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator(".annotation-ink")).toHaveCount(3);
    await page.keyboard.press("Escape");
    // Annotation painting and resize notifications settle on animation frames.
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    const liveInk = await page.locator(".annotation-ink").evaluateAll((items) => {
      const paper = document.querySelector("#reader-content")!.getBoundingClientRect();
      return items.map((svg) => {
        const rect = svg.getBoundingClientRect();
        return { id: svg.getAttribute("data-annotation-id"), x: rect.x - paper.x, y: rect.y - paper.y, width: rect.width, height: rect.height };
      });
    });
    await openTools();
    await toolbar.getByLabel("Include annotations in exports").check();
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "download HTML" }).click();
    const download = await downloading;
    const exported = testInfo.outputPath("annotated.html");
    await download.saveAs(exported);
    const html = await readFile(exported, "utf8");
    expect(html).toContain("Clarify the selected excerpt.");
    expect(html).not.toContain(server.token);
    const offline = await browser.newContext({ offline: true, javaScriptEnabled: false, viewport: { width: 440, height: 900 } });
    try {
      const view = await offline.newPage();
      await view.goto(pathToFileURL(exported).href);
      await view.evaluate(() => document.fonts.ready);
      await expect(view.locator("mark.annotation-export-highlight")).not.toHaveCount(0);
      await expect(view.locator(".annotation-export-ink ellipse")).toHaveCount(1);
      await expect(view.locator(".annotation-export-ink ellipse")).toHaveAttribute("stroke", "#3575d3");
      expect(await view.locator("mark.annotation-export-highlight").evaluateAll((marks) => marks.some((mark) => getComputedStyle(mark).backgroundColor.includes("76, 150, 88")))).toBe(true);
      await expect(view.locator(".annotation-export-ink")).toHaveCount(3);
      const exportedInk = await view.locator(".annotation-export-ink").evaluateAll((items) => {
        const paper = document.querySelector(".reader-content")!.getBoundingClientRect();
        return items.map((svg) => {
          const rect = svg.getBoundingClientRect();
          return { id: svg.getAttribute("data-annotation-id"), x: rect.x - paper.x, y: rect.y - paper.y, width: rect.width, height: rect.height };
        });
      });
      expect(exportedInk.map(({ id }) => id)).toEqual(liveInk.map(({ id }) => id));
      for (let index = 0; index < liveInk.length; index++) {
        for (const key of ["x", "y", "width", "height"] as const) {
          expect(Math.abs(exportedInk[index]![key] - liveInk[index]![key]),
            JSON.stringify({ index, key, liveInk, exportedInk })).toBeLessThan(2);
        }
      }
      const comment = view.getByRole("dialog", { name: "Comments on selected text" });
      const marker = view.getByRole("button", { name: /1 comment on/ });
      await expect(comment).toBeHidden();
      await marker.click();
      await expect(comment).toBeVisible();
      await expect(comment).toContainText("Clarify the selected excerpt.");
      await comment.getByRole("button", { name: "Close comments", exact: true }).click();
      await expect(comment).toBeHidden();
      await marker.focus();
      await view.keyboard.press("Enter");
      await expect(comment).toBeVisible();
      await view.keyboard.press("Escape");
      await expect(comment).toBeHidden();
      await view.screenshot({ path: testInfo.outputPath("all-annotations-offline.png"), fullPage: true });
    } finally { await offline.close(); }
    await page.exposeFunction("verifyAnnotatedPrint", async () => {
      await page.emulateMedia({ media: "print" });
      await expect(page.locator(".document-export .annotation-export-ink")).toHaveCount(3);
      const pdf = await page.pdf({ path: testInfo.outputPath("all-annotations.pdf"), format: "A4", printBackground: true });
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      await page.emulateMedia({ media: "screen" });
      await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    });
    await page.evaluate(() => {
      window.print = () => { void (window as unknown as { verifyAnnotatedPrint(): Promise<void> }).verifyAnnotatedPrint(); };
    });
    await page.getByRole("button", { name: "save PDF", exact: true }).click();
    await expect(page.locator("#export-status")).toHaveText("Print dialog closed.");
    await expect(page.locator(".document-export")).toHaveCount(0);
    await openTools();
    await page.locator(".annotation-item").filter({ hasText: "circle · revision" }).getByRole("button", { name: "Delete" }).click();
    await page.reload();
    await expect(page.locator("#live-status")).toHaveText(/connected/);
    await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
    await expect(page.locator(".annotation-ink ellipse")).toHaveCount(0);
    await writeFile(source, `# Changed revision\n\nReplacement content.\n\n![Workflow](flow.svg)\n`);
    await expect(page.locator("#reader-content")).toContainText("Replacement content.");
    await expect(page.locator("#annotation-list")).toContainText("stale revision");
    await expect(page.locator(".annotation-ink ellipse")).toHaveCount(0);
    await expect(page.locator("#feedback-history")).toContainText("historical");
    await page.getByRole("button", { name: "← queue", exact: true }).click();
    await expect(launcher).toBeHidden();
  } finally {
    await context.close(); await server.close(); catalog.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("offline comment markers group saved comments and drafts without any ink", async ({ page, context, browser }, testInfo) => {
  const root = await mkdtemp(join(tmpdir(), "desk-export-comments-"));
  const source = join(root, "comments.md");
  await writeFile(source, "# Comments\n\nAn excerpt with two comments.\n");
  const catalog = await Catalog.open(join(root, "catalog.sqlite3"), { legacyStatePath: false });
  await catalog.addWorkspace({ id: "demo", name: "Demo", root, artifactRoots: [root] });
  const doc = await catalog.registerDocument({ workspaceId: "demo", path: source, kind: "brief", title: "Comments", attention: "none" });
  const server = await startDeskServer({ catalog });
  try {
    await page.goto(`${server.url}/d/${doc.id}?token=${server.token}`);
    await page.goto(`${server.url}/d/${doc.id}?annotation-prototype=1`);
    await expect(page.getByRole("button", { name: "download HTML" })).toBeEnabled();
    const messages = ["Saved comment for the exported reader.", "<img src=x onerror=alert(1)> Draft second comment."];
    for (const [index, message] of messages.entries()) {
      const excerpt = page.locator("#reader-content [data-mdmaid-source-ref]").filter({ hasText: "An excerpt with two comments." });
      const composer = page.locator("#review-feedback-composer");
      await expect(composer).toBeHidden();
      // An initial/opened or saved-feedback refresh can clear the selection.
      await expect(async () => {
        if (await composer.isVisible()) return;
        await excerpt.evaluate((span) => {
          const range = document.createRange(); range.selectNodeContents(span);
          getSelection()!.removeAllRanges(); getSelection()!.addRange(range);
          span.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        });
        await page.locator("#document-feedback-add-selection").click({ timeout: 1000 });
        await expect(composer).toBeVisible({ timeout: 1000 });
      }).toPass({ timeout: 5000 });
      await expect(page.locator("#review-feedback-anchor")).toContainText("An excerpt with two comments.");
      await page.locator("#review-feedback-message").fill(message);
      await page.locator("#review-feedback-save").click();
      if (index === 0) {
        await page.locator("#feedback-send").click();
        await expect(page.locator("#feedback-history")).toContainText(message);
      }
    }
    await expect(page.locator("#reader-content .document-feedback-marker")).toHaveAttribute("aria-label", /2 comments on/);
    await page.getByRole("button", { name: "Annotations", exact: true }).click();
    await page.getByLabel("Include annotations in exports").check();
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "download HTML" }).click();
    const path = testInfo.outputPath("comments.html"); await (await downloading).saveAs(path);
    const offline = await browser.newContext({ offline: true, javaScriptEnabled: false, viewport: { width: 390, height: 800 } });
    try {
      const reader = await offline.newPage(); await reader.goto(pathToFileURL(path).href);
      const popup = reader.getByRole("dialog", { name: "Comments on selected text" });
      await reader.getByRole("button", { name: /2 comments on/ }).click();
      await expect(popup).toBeVisible();
      for (const message of messages) await expect(popup).toContainText(message);
      await expect(popup).toContainText("Draft ·");
      await expect(popup.locator("img")).toHaveCount(0);
      const bounds = (await popup.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
      await reader.screenshot({ path: testInfo.outputPath("offline-comments.png"), fullPage: true });
      await reader.keyboard.press("Escape"); await expect(popup).toBeHidden();
    } finally { await offline.close(); }
  } finally {
    await context.close(); await server.close(); catalog.close(); await rm(root, { recursive: true, force: true });
  }
});
