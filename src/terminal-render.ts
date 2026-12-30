#!/usr/bin/env node
import { parseChangeReviewDiffs } from "./change-review.js";
import { renderTerminalDocument } from "./terminal-layout.js";
import { renderTerminalChanges } from "./tui.js";

const usage = "Usage: mdmaid-desk-render [--width 8..1000] [--color] < document.md";
const limit = 1024 * 1024;

async function main(args: string[]): Promise<void> {
  if (args.length === 1 && args[0] === "--help") {
    console.log(usage);
    return;
  }
  let width = 80;
  let color = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--color") {
      color = true;
    } else if (args[i] === "--width" && /^[0-9]{1,4}$/.test(args[i + 1] ?? "")) {
      width = Number(args[++i]);
      if (width < 8 || width > 1000) throw new Error(usage);
    } else {
      throw new Error(usage);
    }
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > limit) throw new Error("Oversized input");
    chunks.push(chunk);
  }
  const markdown = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  const rendered = await renderTerminalDocument(markdown, {
    width, color,
    renderDiff(source) {
      const review = parseChangeReviewDiffs(source);
      // Leave unsupported snippets and incomplete patches readable as code.
      if (!review.files.length || review.warnings.length) return undefined;
      return renderTerminalChanges(review, color);
    },
  });
  process.stdout.write(rendered.output + "\n");
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error && error.message === usage
    ? usage : "Unable to render input. Supply valid UTF-8 Markdown up to 1 MiB.");
  process.exitCode = 1;
});
