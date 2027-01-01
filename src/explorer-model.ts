import type { TerminalBlock } from "./api-types.js";
export interface ExplorerEntry {
  path: string;
  kind: "file" | "folder" | "blocked";
  line?: number;
  excerpt?: string;
}
export interface ExplorerPage {
  entries: ExplorerEntry[];
  skipped: Record<string, number>;
  cursor?: string;
}
export interface ExplorerFile {
  links?: string[];
  blocks?: TerminalBlock[];
  path: string;
  kind: "text" | "markdown" | "image" | "scene" | "large" | "binary";
  size: number;
  content: string;
  version: string;
  document?: { id: string; revision: number; archived: boolean };
}
type Root = { id: string; label: string };
export type Query = (
  params: Record<string, string>,
  signal: AbortSignal,
) => Promise<unknown>;
export type Row = ExplorerEntry & { depth: number; more?: boolean };
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}
function failure(error: unknown) {
  return error instanceof Error ? error.message : "Explorer unavailable";
}
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid Explorer response");
}
export function entryLabel(row: Row, open: boolean, search: boolean) {
  if (row.more) return "… More";
  const name = search ? row.path : row.path.split("/").pop()!;
  const prefix =
    row.kind === "blocked"
      ? "× "
      : row.kind === "folder"
        ? open
          ? "▾ "
          : "▸ "
        : "  ";
  return (
    prefix + name + (row.line ? " · " + row.line + "  " + row.excerpt : "")
  );
}
export class ExplorerModel {
  roots: Root[] = [];
  root = "";
  expanded = new Set<string>();
  pages = new Map<string, ExplorerPage>();
  selected = "";
  file: ExplorerFile | undefined;
  source = false;
  query = "";
  mode = "path";
  hide = "";
  subtree = "";
  history: string[] = [];
  loading = false;
  private background = false;
  error = "";
  readError = "";
  line = 0;
  width = 0;
  color = false;
  unicode = true;
  private listing = new AbortController();
  private reading = new AbortController();
  private opening = false;
  private views = new Map<
    string,
    { expanded: Set<string>; selected: string; source: boolean }
  >();
  constructor(
    private get: Query,
    private changed: () => void,
  ) {}
  stop() {
    this.listing.abort();
    this.reading.abort();
    this.loading = false;
    this.opening = false;
  }
  async start() {
    this.stop();
    this.listing = new AbortController();
    const { signal } = this.listing;
    try {
      const result = await this.get({ op: "roots" }, signal);
      if (signal.aborted) return;
      check(
        object(result) &&
          Array.isArray(result.roots) &&
          result.roots.every(
            (r) =>
              object(r) &&
              typeof r.id === "string" &&
              typeof r.label === "string",
          ),
      );
      this.roots = result.roots;
      if (this.root && !this.roots.some((r) => r.id === this.root)) {
        this.choose("");
        this.error = "Folder unavailable. Choose another folder.";
        this.changed();
      } else this.choose(this.root || this.roots[0]?.id || "");
    } catch (e) {
      if (!signal.aborted) {
        this.error = failure(e);
        this.changed();
      }
    }
  }
  choose(id: string) {
    this.stop();
    if (this.root)
      this.views.set(this.root, {
        expanded: this.expanded,
        selected: this.selected,
        source: this.source,
      });
    this.root = id;
    const view = this.views.get(id);
    this.expanded = view?.expanded ?? new Set();
    this.selected = view?.selected ?? "";
    this.source = view?.source ?? false;
    this.file = undefined;
    this.history = [];
    this.pages.clear();
    this.query = this.subtree = this.readError = this.error = "";
    this.line = 0;
    this.changed();
    if (id) {
      void this.refresh();
      if (this.selected) void this.read();
    }
  }
  rows(base = "", depth = 0): Row[] {
    const page = this.pages.get(base);
    const rows: Row[] = [];
    for (const entry of page?.entries ?? []) {
      rows.push({ ...entry, depth });
      if (
        !this.query &&
        entry.kind === "folder" &&
        this.expanded.has(entry.path)
      )
        rows.push(...this.rows(entry.path, depth + 1));
    }
    if (page?.cursor)
      rows.push({ path: base, kind: "file", more: true, depth });
    return rows;
  }
  async refresh(more?: string, quiet = false) {
    if (!this.root || (quiet && (this.loading || !!this.query))) return;
    this.listing.abort();
    this.listing = new AbortController();
    const { signal } = this.listing;
    this.loading = true;
    this.background = quiet;
    if (!quiet) this.error = "";
    if (!quiet) this.changed();
    try {
      const pages = new Map(this.pages);
      const folders =
        more !== undefined
          ? [more]
          : this.query
            ? [""]
            : ["", ...this.expanded];
      for (const base of folders) {
        // The parent is fetched first. A missing child must not invalidate siblings.
        if (base && more === undefined) {
          const parent = pages.get(base.split("/").slice(0, -1).join("/"));
          if (
            !parent?.entries.some((e) => e.path === base && e.kind === "folder")
          ) {
            if (!parent?.cursor && !this.hide) this.expanded.delete(base);
            pages.delete(base);
            continue;
          }
        }
        const old = this.pages.get(base);
        let cursor = more !== undefined ? old?.cursor : undefined;
        const next: ExplorerPage =
          more !== undefined && old
            ? { entries: [...old.entries], skipped: { ...old.skipped } }
            : { entries: [], skipped: {} };
        let count = 0;
        do {
          const data = await this.get(
            {
              op: this.query ? this.mode : "list",
              root: this.root,
              path: this.query ? this.subtree : base,
              q: this.query,
              hide: this.hide,
              ...(cursor ? { cursor } : {}),
            },
            signal,
          );
          if (signal.aborted) return;
          check(
            object(data) &&
              Array.isArray(data.entries) &&
              object(data.skipped) &&
              data.entries.every(
                (e) =>
                  object(e) &&
                  typeof e.path === "string" &&
                  ["file", "folder", "blocked"].includes(String(e.kind)) &&
                  (e.line === undefined || Number.isSafeInteger(e.line)) &&
                  (e.excerpt === undefined || typeof e.excerpt === "string"),
              ),
          );
          next.entries.push(...data.entries);
          for (const [k, v] of Object.entries(data.skipped)) {
            check(Number.isSafeInteger(v));
            next.skipped[k] = (next.skipped[k] ?? 0) + Number(v);
          }
          cursor = typeof data.cursor === "string" ? data.cursor : undefined;
          count++;
        } while (
          cursor &&
          count < Math.max(10, Math.ceil((old?.entries.length ?? 0) / 100)) &&
          next.entries.length <
            (this.query
              ? 50
              : more !== undefined
                ? (old?.entries.length ?? 0) + 100
                : Math.max(100, old?.entries.length ?? 0))
        );
        if (cursor) next.cursor = cursor;
        if (!this.query)
          next.entries.sort(
            (a, b) =>
              Number(b.kind === "folder") - Number(a.kind === "folder") ||
              a.path.localeCompare(b.path),
          );
        pages.set(base, next);
      }
      this.pages = pages;
      this.error = "";
    } catch (e) {
      if (!signal.aborted) {
        this.error = failure(e);
        if (more === undefined) this.pages.clear();
      }
    } finally {
      if (!signal.aborted) {
        this.loading = false;
        this.changed();
      }
    }
  }
  search(q: string) {
    if (!this.expanded.has(this.subtree)) this.subtree = "";
    this.query = q;
    this.pages.clear();
    void this.refresh();
  }
  activate(row: Row) {
    if (row.more) {
      void this.refresh(row.path);
      return;
    }
    if (row.kind === "blocked") {
      this.error = "Symlink or special file · access blocked";
      this.changed();
      return;
    }
    if (row.kind === "folder") {
      if (this.query) {
        let path = "";
        for (const name of row.path.split("/")) {
          path = path ? path + "/" + name : name;
          this.expanded.add(path);
        }
        this.search("");
        return;
      }
      if (this.expanded.has(row.path)) {
        for (const path of this.expanded)
          if (path === row.path || path.startsWith(row.path + "/")) {
            this.expanded.delete(path);
            this.pages.delete(path);
          }
      } else this.expanded.add(row.path);
      void this.refresh();
      return;
    }
    this.open(row.path, row.line);
  }
  open(path: string, line = 0, back = false) {
    if (!back && this.selected && this.selected !== path)
      this.history = [...this.history.slice(-49), this.selected];
    this.selected = path;
    this.source = !!line;
    this.line = line;
    this.file = undefined;
    this.readError = "";
    this.changed();
    void this.read();
  }
  back() {
    const path = this.history.pop();
    if (path) this.open(path, 0, true);
  }
  async read(quiet = false) {
    if (!this.selected || (quiet && this.opening)) return;
    this.reading.abort();
    this.reading = new AbortController();
    this.opening = true;
    const { signal } = this.reading;
    try {
      const result = await this.get(
        {
          op: "read",
          root: this.root,
          path: this.selected,
          target: this.source ? "source" : this.width ? "terminal" : "web",
          width: String(this.width),
          color: String(this.color),
          unicode: String(this.unicode),
          version: quiet ? (this.file?.version ?? "") : "",
        },
        signal,
      );
      if (signal.aborted) return;
      check(object(result));
      if (result.unchanged) return;
      const f = result.file;
      check(
        object(f) &&
          (f.links === undefined ||
            (Array.isArray(f.links) &&
              f.links.every((link) => typeof link === "string"))) &&
          f.path === this.selected &&
          typeof f.content === "string" &&
          typeof f.version === "string" &&
          Number.isSafeInteger(f.size) &&
          ["text", "markdown", "image", "scene", "large", "binary"].includes(
            String(f.kind),
          ) &&
          (!f.document ||
            (object(f.document) &&
              typeof f.document.id === "string" &&
              /^doc-[a-f0-9]{20}$/.test(f.document.id) &&
              Number.isSafeInteger(f.document.revision))),
      );
      this.file = f as unknown as ExplorerFile;
      this.readError = "";
    } catch (e) {
      if (!signal.aborted) {
        this.readError = failure(e);
        this.file = undefined;
      }
    } finally {
      if (!signal.aborted) {
        this.opening = false;
        this.changed();
      }
    }
  }
  status() {
    const skipped = new Map<string, number>();
    for (const p of this.pages.values())
      for (const [key, n] of Object.entries(p.skipped))
        skipped.set(key, (skipped.get(key) ?? 0) + n);
    return (
      this.error ||
      (this.loading && !this.background
        ? this.query
          ? "Searching…"
          : "Loading…"
        : this.pages.size === 0
          ? ""
          : (this.rows().length ? "" : "No entries ") +
            [...skipped].map(([k, n]) => k + " " + n).join(" · "))
    );
  }
}
