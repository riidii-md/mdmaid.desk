import { mkdir, writeFile, access, realpath, chmod } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { Catalog } from "../dist/catalog.js";
import { startDeskServer } from "../dist/server.js";
import { readOrCreateAuthToken } from "../dist/auth-state.js";

const repository = await realpath(fileURLToPath(new URL("../", import.meta.url)));
const artifacts = resolve(repository, ".agent-runs");
await mkdir(artifacts, { recursive: true, mode: 0o700 });
if (await realpath(artifacts) !== artifacts) throw new Error("The prototype artifact directory must not be a symlink");
const directory = resolve(artifacts, "annotation-prototype-live");
await mkdir(directory, { recursive: true, mode: 0o700 });
if (await realpath(directory) !== directory) throw new Error("The prototype directory must not be a symlink");
await chmod(directory, 0o700);
const source = resolve(directory, "annotation-study.md");
try { await access(source); }
catch {
  await writeFile(source, [
    "# Annotation study", "",
    "Select an excerpt in this paragraph, then add a highlight and a comment. The exact excerpt stays readable when this paragraph wraps onto several lines. Try resizing the browser after highlighting a sentence.", "",
    "## A small workflow", "",
    "Draw a circle or an arrow on the picture. The mark follows the picture when the reader width changes.", "",
    "![Document workflow](workflow.svg)", "",
    "## Test the boundaries", "",
    "Use Read or Escape to return to ordinary text selection, links, and scrolling. Comments use the normal document feedback controls. Visual marks in this experiment are saved only in this browser.", "",
    "You can edit this sample Markdown file while the server runs to test revision changes. Older marks stay in the annotation list with a stale revision label.", "",
    "[Return to the start](#annotation-study)", "",
    "## Sharing", "",
    "Enable Include annotations in exports, then use download HTML, Print, or Save as PDF. Download feedback JSON includes excerpts, canonical comments, and stroke geometry. Text ink is layout-specific and is described in the export notes when it cannot be placed.", "",
  ].join("\n"), { mode: 0o600 });
}
await writeFile(resolve(directory, "workflow.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="280" viewBox="0 0 800 280"><rect width="800" height="280" rx="16" fill="#f1f1e8"/><g stroke="#315a4c" stroke-width="3" fill="#fff"><rect x="45" y="85" width="180" height="105" rx="12"/><rect x="310" y="85" width="180" height="105" rx="12"/><rect x="575" y="85" width="180" height="105" rx="12"/><path d="M225 137h85m-12-10 12 10-12 10M490 137h85m-12-10 12 10-12 10" fill="none"/></g><g font-family="sans-serif" font-size="25" text-anchor="middle" fill="#19392f"><text x="135" y="148">Read</text><text x="400" y="148">Discuss</text><text x="665" y="148">Revise</text></g></svg>', { mode: 0o600 });
const catalog = await Catalog.open(resolve(directory, "catalog.sqlite3"), { legacyStatePath: false });
await catalog.addWorkspace({ id: "annotation-lab", name: "Annotation lab", root: directory, artifactRoots: [directory] });
const document = await catalog.registerDocument({ workspaceId: "annotation-lab", kind: "brief", title: "Annotation study", path: source, attention: "none" });
const token = await readOrCreateAuthToken(resolve(directory, "catalog.sqlite3"));
const server = await startDeskServer({ catalog, port: Number(process.env.MDMAID_ANNOTATION_PORT ?? 4381), token });
const route = `/d/${document.id}?annotation-prototype=1`;
console.log(`Annotation prototype: ${server.url}${route}`);
console.log(`Sample source: ${source}`);
console.log("Use the private auth-token file once to establish the browser session. Ctrl-C stops this isolated server.");
async function close() { await server.close(); catalog.close(); process.exit(0); }
process.once("SIGINT", close); process.once("SIGTERM", close);
