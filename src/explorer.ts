import { constants } from "node:fs";
import { lstat, open, realpath, opendir } from "node:fs/promises";
import { relative, extname, join, posix } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import ignore from "ignore";
import {
  documentMediaType,
  type Catalog,
  type ContentScope,
} from "./catalog.js";
import type {
  ExplorerEntry,
  ExplorerPage,
  ExplorerFile,
} from "./explorer-model.js";

const limit = 1024 * 1024;
const digest = (s: string | Buffer) =>
  createHash("sha256").update(s).digest("hex");
export class ExplorerError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
function invalid(): never {
  throw new ExplorerError(400, "Invalid Explorer request");
}
function denied(): never {
  throw new ExplorerError(403, "Access denied");
}
async function inspect(root: string, path: string) {
  if (
    path &&
    (path.includes("\\") ||
      path.includes("\0") ||
      path.split("/").some((s) => !s || s === "." || s === ".."))
  )
    invalid();
  const name = join(root, path);
  if ((await realpath(name)) !== name) denied();
  const info = await lstat(name);
  if (!info.isDirectory() && !info.isFile()) denied();
  return { name, info };
}
async function read(root: string, path: string, max = limit) {
  const { name, info } = await inspect(root, path);
  if (!info.isFile()) denied();
  if (info.size > max) return { size: info.size };
  const handle = await open(
    name,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const current = await handle.stat();
    if (
      current.dev !== info.dev ||
      current.ino !== info.ino ||
      !current.isFile() ||
      (await realpath(name)) !== name
    )
      denied();
    const buf = Buffer.allocUnsafe(Math.min(max, current.size) + 1);
    let n = 0;
    while (n < buf.length) {
      const { bytesRead } = await handle.read(buf, n, buf.length - n, null);
      if (!bytesRead) break;
      n += bytesRead;
    }
    const end = await handle.stat();
    if (n > max || end.size > max) return { size: end.size };
    if (n !== end.size || current.mtimeMs !== end.mtimeMs)
      throw new ExplorerError(409, "Source changed. Refresh to retry.");
    return { size: n, bytes: buf.subarray(0, n) };
  } finally {
    await handle.close();
  }
}
function decode(bytes: Buffer) {
  if (bytes.includes(0)) return;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return;
  }
}
type Step = { entry?: ExplorerEntry; skip?: string; bytes?: number };
async function* walk(
  root: string,
  start: string,
  op: string,
  q: string,
  hide: string,
): AsyncGenerator<Step> {
  const pending = [start];
  while (pending.length) {
    const base = pending.pop()!;
    try {
      const { name, info } = await inspect(root, base);
      if (!info.isDirectory()) invalid();
      const rules: Array<{ prefix: string; rule: ReturnType<typeof ignore> }> =
        [];
      if (hide.includes("i")) {
        let prefix = "";
        for (const segment of ["", ...(base ? base.split("/") : [])]) {
          if (segment) prefix += segment + "/";
          try {
            const data = await read(root, prefix + ".gitignore", 65536);
            if (data.bytes)
              rules.push({ prefix, rule: ignore().add(data.bytes.toString()) });
            else yield { skip: "ignoreUnavailable" };
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== "ENOENT")
              yield { skip: "ignoreUnavailable" };
          }
        }
      }
      const dir = await opendir(name);
      for await (const item of dir) {
        // Directory handles can outlive renames, including across cursor pages.
        const current = await inspect(root, base);
        if (info.dev !== current.info.dev || info.ino !== current.info.ino)
          throw new ExplorerError(409, "Directory changed. Refresh to retry.");
        const path = base ? base + "/" + item.name : item.name;
        const directory = item.isDirectory();
        if (
          (hide.includes("h") && item.name.startsWith(".")) ||
          (hide.includes("g") &&
            /^(node_modules|dist|build|coverage|target|\.next)$/.test(
              item.name,
            )) ||
          rules.some(({ prefix, rule }) =>
            rule.ignores(path.slice(prefix.length) + (directory ? "/" : "")),
          )
        ) {
          yield {};
          continue;
        }
        const kind = directory ? "folder" : item.isFile() ? "file" : "blocked";
        const entry: ExplorerEntry = { path, kind };
        if (op === "list") {
          yield { entry };
          continue;
        }
        if (directory) pending.push(path);
        if (op === "path") {
          yield path.toLowerCase().includes(q) ? { entry } : {};
          continue;
        }
        if (!item.isFile()) {
          yield directory ? {} : { skip: "blocked" };
          continue;
        }
        try {
          const { bytes, size } = await read(root, path, 256 * 1024);
          if (!bytes) {
            yield { skip: "large" };
            continue;
          }
          const text = decode(bytes);
          if (text === undefined) {
            yield { skip: "binary", bytes: size };
            continue;
          }
          yield { bytes: size };
          let line = 0;
          for (const value of text.split("\n")) {
            line++;
            const index = value.toLowerCase().indexOf(q);
            if (index >= 0)
              yield {
                entry: {
                  ...entry,
                  line,
                  excerpt: value.slice(Math.max(0, index - 30), index + 90),
                },
              };
          }
        } catch {
          yield { skip: "unavailable" };
        }
      }
    } catch (error) {
      if (base === start) throw error;
      yield { skip: "unavailable" };
    }
  }
}
type Scan = { key: string; steps: AsyncGenerator<Step>; timer: NodeJS.Timeout };
const scans = new WeakMap<Catalog, Map<string, Scan>>();
async function page(
  catalog: Catalog,
  key: string,
  cursor: string,
  create: () => AsyncGenerator<Step>,
  closed: () => boolean,
) {
  const active = scans.get(catalog) ?? new Map<string, Scan>();
  scans.set(catalog, active);
  const prior = active.get(cursor);
  if (cursor && (!prior || prior.key !== key))
    throw new ExplorerError(409, "Results expired. Refresh to restart.");
  if (prior) {
    clearTimeout(prior.timer);
    active.delete(cursor);
  }
  const steps = prior?.steps ?? create();
  const result: ExplorerPage = { entries: [], skipped: {} };
  const deadline = Date.now() + 750;
  let bytes = 0;
  for (
    let i = 0;
    i < 500 &&
    result.entries.length < 100 &&
    bytes < 4 * limit &&
    Date.now() < deadline;
    i++
  ) {
    if (closed()) {
      await steps.return(undefined);
      return result;
    }
    const { done, value } = await steps.next();
    if (done) return result;
    if (value.entry) result.entries.push(value.entry);
    if (value.skip)
      result.skipped[value.skip] = (result.skipped[value.skip] ?? 0) + 1;
    bytes += value.bytes ?? 0;
  }
  const id = randomUUID();
  if (active.size >= 64) {
    const oldest = active.keys().next().value!;
    const scan = active.get(oldest)!;
    clearTimeout(scan.timer);
    active.delete(oldest);
    await scan.steps.return(undefined);
  }
  const timer = setTimeout(() => {
    active.delete(id);
    void steps.return(undefined).catch(() => {});
  }, 60000);
  timer.unref();
  active.set(id, { key, steps, timer });
  result.cursor = id;
  return result;
}
export function explorerLink(
  params: URLSearchParams,
  href: string,
  media: boolean,
) {
  if (!href || href.startsWith("#") || /^(?:[a-z]+:|[\\/])/i.test(href))
    return "";
  const [raw, anchor] = href.split("#");
  let path: string;
  try {
    path = posix.join(
      posix.dirname(params.get("path")!),
      decodeURIComponent(raw!.split("?")[0]!),
    );
  } catch {
    return "";
  }
  if (path === ".." || path.startsWith("../")) return "";
  const query = new URLSearchParams({
    op: media ? "media" : "read",
    root: params.get("root")!,
    path,
  });
  if (params.has("space")) query.set("space", params.get("space")!);
  return (
    "/api/v1/explorer?" +
    query +
    (anchor ? "#" + encodeURIComponent(anchor) : "")
  );
}
export async function explore(
  catalog: Catalog,
  scope: ContentScope,
  p: URLSearchParams,
  closed: () => boolean,
) {
  const roots = catalog.listWorkspaces(scope).flatMap((w) =>
    w.artifactRoots.map((dir) => ({
      id: digest(w.id + "\0" + dir).slice(0, 20),
      label: w.name + (dir === w.root ? "" : " / " + relative(w.root, dir)),
      workspace: w.id,
      dir,
    })),
  );
  const op = p.get("op");
  if (op === "roots")
    return {
      data: {
        roots: roots.map(({ id, label, workspace }) => ({
          id,
          label: label === workspace ? label : label + " · " + workspace,
        })),
      },
    };
  const root = roots.find((r) => r.id === p.get("root"));
  if (!root) denied();
  const path = p.get("path") ?? "";
  const base = await inspect(root.dir, "");
  if (!base.info.isDirectory()) denied();
  if (op === "list" || op === "path" || op === "text") {
    const q = (p.get("q") ?? "").toLowerCase();
    const hide = p.get("hide") ?? "";
    if ((op !== "list" && !q) || q.length > 256 || !/^[hig]{0,3}$/.test(hide))
      invalid();
    const key = JSON.stringify([
      root.id,
      op,
      path,
      q,
      hide,
      base.info.dev,
      base.info.ino,
    ]);
    return {
      data: await page(
        catalog,
        key,
        p.get("cursor") ?? "",
        () => walk(root.dir, path, op, q, hide),
        closed,
      ),
    };
  }
  if (!path || !["read", "media", "download"].includes(op ?? "")) invalid();
  const { bytes, size } = await read(
    root.dir,
    path,
    op === "download" ? 16 * limit : limit,
  );
  if (op === "download" || op === "media") {
    if (!bytes) throw new ExplorerError(413, "File too large");
    if (op === "download") return { bytes, type: "application/octet-stream" };
    try {
      return { bytes, type: documentMediaType(path, bytes) };
    } catch {
      denied();
    }
  }
  const doc = catalog.explorerReference(
    root.workspace,
    join(root.dir, path),
    scope,
  );
  const file: ExplorerFile = {
    path,
    size,
    kind: "large",
    content: "",
    version: bytes ? digest(bytes) : String(size),
  };
  if (doc)
    file.document = {
      id: doc.id,
      revision: doc.revision,
      archived: doc.archivedAt !== null,
    };
  if (bytes) {
    const text = decode(bytes);
    file.kind =
      text === undefined
        ? "binary"
        : /\.(md|markdown)$/i.test(path)
          ? "markdown"
          : "text";
    file.content = text ?? "";
    if (/^\.(png|jpe?g|gif|webp|svg|excalidraw)$/i.test(extname(path))) {
      try {
        documentMediaType(path, bytes);
        file.kind =
          extname(path).toLowerCase() === ".excalidraw" ? "scene" : "image";
      } catch {
        /* plain text or metadata */
      }
    }
  }
  return { data: { file } };
}

export async function localExplorerPath(
  catalog: Catalog,
  id: string,
  path: string,
) {
  for (const workspace of catalog.listWorkspaces()) {
    for (const root of workspace.artifactRoots) {
      if (digest(workspace.id + "\0" + root).slice(0, 20) !== id) continue;
      const { name, info } = await inspect(root, path);
      if (!info.isFile() || (info.mode & 0o111) !== 0) denied();
      return name;
    }
  }
  return denied();
}
