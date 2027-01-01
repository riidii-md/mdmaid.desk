import {
  workspaceFrame,
  createBorders,
  createTuiTheme,
  renderShortcutBar,
  spread,
  fitLine,
  prepareReaderLayout,
  readerCell,
} from "./tui-layout.js";
import widthOf from "string-width";
import { ExplorerModel, entryLabel, type Query } from "./explorer-model.js";
import type { TuiMouseEvent } from "./tui.js";
import { sanitizeTerminalText } from "./terminal-text.js";

export class ExplorerTui {
  readonly model: ExplorerModel;
  reader = false;
  private index = 0;
  private first = 0;
  private offset = 0;
  private side = 0;
  private height = 10;
  private prompt = "";
  private draft = "";
  private menu = "";
  private menuIndex = 0;
  private previous = "";
  private lastText = "";

  private positions = new Map<string, number>();
  constructor(
    get: Query,
    private draw: () => void,
    private openLocal?: (root: string, path: string) => Promise<void>,
    color = false,
    unicode = true,
  ) {
    this.model = new ExplorerModel(get, draw);
    this.model.color = color;
    this.model.unicode = unicode;
  }
  private choices() {
    const m = this.model;
    switch (this.menu) {
      case "Links":
        return m.file?.links ?? [];
      case "Folders":
        return m.roots.map((r) => r.label);
      case "Within":
        return ["Entire folder", ...m.expanded];
      case "Filters":
        return [
          "Hidden",
          "Ignored (.gitignore)",
          "Generated (build, dist, coverage, target, node_modules, .next)",
        ].map((v, i) => (m.hide.includes("hig"[i]!) ? "Hide " : "Show ") + v);
      default:
        return [];
    }
  }
  private shortcuts: [string, string][] = [];
  private layout = prepareReaderLayout("");
  private split = false;

  render(cols: number, rows: number) {
    const w = Math.max(2, Math.min(cols, 1000)) - 2;
    const h = Math.max(8, Math.min(rows, 500)) - 6;
    const m = this.model,
      theme = createTuiTheme(m.color),
      borders = createBorders(m.unicode);
    const clean = (s: string) =>
      sanitizeTerminalText(s).replace(/[\n\t]/g, " ");
    const label = clean(
      m.roots.find((r) => r.id === m.root)?.label ?? "Choose folder",
    );
    this.split = w >= 74;
    this.side = this.split ? Math.min(36, Math.floor(w * 0.32)) : w;
    this.height = Math.max(1, h - 2);
    const right = this.split ? w - this.side - 1 : w;
    const renderWidth = Math.max(20, right);
    if (m.width !== renderWidth) {
      m.width = renderWidth;
      if (m.selected) void m.read();
    }
    const items = m.rows();
    this.index = Math.max(0, Math.min(this.index, items.length - 1));
    this.first = Math.max(
      0,
      Math.min(this.first, this.index),
      this.index - this.height + 1,
    );
    const key = m.root + "/" + m.selected;
    if (key !== this.previous) {
      this.positions.set(this.previous, this.offset);
      if (this.positions.size > 100)
        this.positions.delete(this.positions.keys().next().value!);
      this.previous = key;
      this.pan = 0;
      this.offset = this.positions.get(key) ?? 0;
    }
    const file = m.file;
    const markdown = file?.kind === "markdown" && !m.source;
    const text =
      m.readError ||
      (!file
        ? m.selected
          ? "Loading…"
          : "Choose a file to read."
        : ["large", "binary", "image", "scene"].includes(file.kind)
          ? [
              file.path,
              file.kind + " · " + file.size + " bytes",
              this.openLocal
                ? "o Open in system app"
                : "Open this path on its host",
            ].join("\n")
          : file.content);
    const safe = markdown
      ? text
      : sanitizeTerminalText(text).replace(/\t/g, "    ");
    if (safe !== this.lastText) {
      this.layout = prepareReaderLayout(
        safe,
        markdown ? file?.blocks : undefined,
      );
      this.lastText = safe;
    }
    const { lines, maxWideWidth } = this.layout;
    if (file && m.line) {
      this.offset = m.line - 1;
      m.line = 0;
    }
    if (file)
      this.offset = Math.max(
        0,
        Math.min(this.offset, lines.length - this.height),
      );
    this.pan = Math.min(this.pan, Math.max(0, maxWideWidth - right + 2));
    const choices = this.choices();
    const brand = theme.brand("mdmaid.desk");
    const title = spread(
      w >= 48
        ? brand + " / " + theme.styles.bold("EXPLORER")
        : theme.styles.bold("EXPLORER"),
      theme.reading(label),
      w,
    );
    const active = (name: string, on: boolean) =>
      on
        ? theme.accent(theme.styles.bold("› " + name))
        : theme.muted("  " + name);
    const join = (left: string, line: string) =>
      this.split
        ? fitLine(left, this.side) + theme.line(borders.vertical) + line
        : this.reader
          ? line
          : left;
    const filePath = clean(m.selected);
    const filename = filePath.split("/").pop() || "No file selected";
    const progress = file
      ? `${this.offset + 1}-${Math.min(lines.length, this.offset + this.height)} / ${lines.length}`
      : "";
    const context = this.prompt
      ? this.prompt + " " + clean(this.draft) + "_"
      : this.menu
        ? clean(label)
        : m.status() ||
          (m.query && m.mode + " · " + clean(m.query)) ||
          (m.hide && "Filters · " + m.hide) ||
          "";
    const body = [
      this.menu
        ? theme.accent(this.menu.toUpperCase())
        : join(
            spread(
              active(m.query ? "RESULTS" : "FILES", !this.reader),
              theme.muted(String(items.length)),
              this.side,
            ),
            spread(
              active(m.source ? "SOURCE" : "READER", this.reader),
              theme.muted(progress),
              right,
            ),
          ),
      this.menu
        ? theme.muted(context)
        : join(
            theme.muted(context || "r Choose folder"),
            theme.styles.bold(this.split && filePath ? filePath : filename) +
              (file?.document
                ? theme.muted(" · r" + file.document.revision)
                : ""),
          ),
    ];
    for (let i = 0; i < this.height; i++) {
      if (this.menu) {
        const n = Math.max(0, this.menuIndex - this.height + 1) + i;
        body.push(
          choices[n]
            ? active(clean(choices[n]!), n === this.menuIndex)
            : i === 0
              ? theme.muted("No entries")
              : "",
        );
        continue;
      }
      const n = i + this.first,
        row = items[n];
      let left = "";
      if (row) {
        const selected = row.path === m.selected && !row.more;
        const focus = this.index === n && !this.reader;
        const name = clean(
          entryLabel(row, m.expanded.has(row.path), !!m.query),
        );
        const entry = "  ".repeat(Math.min(5, row.depth)) + name;
        left = focus
          ? theme.accent(theme.styles.bold("› " + entry))
          : selected
            ? theme.reading("● " + entry)
            : "  " +
              (row.kind === "folder"
                ? theme.styles.bold(entry)
                : theme.ink(entry));
      }
      const line = lines[i + this.offset];
      body.push(
        join(
          left,
          line ? readerCell(line, right, this.pan, false, theme, borders) : "",
        ),
      );
    }
    this.shortcuts =
      this.menu || this.prompt
        ? [
            ["enter", "select"],
            ["esc", "cancel"],
          ]
        : this.reader
          ? [
              ["tab", "files"],
              ["b", "back"],
              ...(file?.kind === "markdown"
                ? [["s", m.source ? "read" : "source"] as [string, string]]
                : []),
              ["l", "links"],
              ["←/→", "pan"],
              ...(file?.document
                ? [["d", "document"] as [string, string]]
                : []),
              ["q", "inbox"],
            ]
          : [
              ["r", "folder"],
              ["enter", "open"],
              ["/", "path"],
              ["?", "text"],
              ["f", "filters"],
              ["w", "within"],
              ["q", "inbox"],
            ];
    if (!this.reader && !this.menu && !this.prompt && m.selected)
      this.shortcuts.unshift(["tab", "reader"]);
    const footer = renderShortcutBar(this.shortcuts, theme);
    return workspaceFrame(title, body, footer, w, h, theme, borders);
  }
  private pan = 0;
  key(key: string) {
    const m = this.model;
    if (this.prompt) {
      if (key === "escape") {
        this.prompt = "";
        return;
      }
      if (key === "enter") {
        m.mode = this.prompt === "Path" ? "path" : "text";
        this.prompt = "";
        this.index = 0;
        m.search(this.draft);
        return;
      }
      if (key === "backspace") this.draft = this.draft.slice(0, -1);
      else if (key.length === 1 && this.draft.length < 256) this.draft += key;
      return;
    }
    if (this.menu) {
      const items = this.choices();
      if (key === "escape" || key === "q") {
        this.menu = "";
        return;
      }
      if (key === "down" || key === "j")
        this.menuIndex = Math.min(items.length - 1, this.menuIndex + 1);
      if (key === "up" || key === "k")
        this.menuIndex = Math.max(0, this.menuIndex - 1);
      if (key === "enter" && items[this.menuIndex]) {
        const i = this.menuIndex;
        if (this.menu === "Folders") {
          this.reader = false;
          this.index = 0;
          m.choose(m.roots[i]!.id);
        }
        if (this.menu === "Links") {
          m.open(items[i]!);
          this.reader = true;
        }
        if (this.menu === "Within") {
          m.subtree = i ? items[i]! : "";
          m.search(m.query);
        }
        if (this.menu === "Filters") {
          const flag = "hig"[i]!;
          m.hide = m.hide.includes(flag)
            ? m.hide.replace(flag, "")
            : m.hide + flag;
          m.search(m.query);
        }
        this.menu = "";
      }
      return;
    }
    const delta =
      key === "down" || key === "j"
        ? 1
        : key === "up" || key === "k"
          ? -1
          : key === "pageup"
            ? -this.height
            : key === "pagedown"
              ? this.height
              : 0;
    if (delta) {
      if (this.reader) this.offset = Math.max(0, this.offset + delta);
      else this.index += delta;
      return;
    }
    if (key === "q") return "exit";
    if (key === "escape") {
      if (this.reader) this.reader = false;
      else if (m.query) m.search("");
      else return "exit";
      return;
    }
    if (key === "d" && m.file?.document) return m.file.document.id;
    if (key === "o" && this.openLocal && m.file) {
      void this.openLocal(m.root, m.selected).catch(() => {
        m.error = "Cannot open on host";
        this.draw();
      });
      return;
    }
    if (key === "a") {
      m.error = "mdmaid-desk workspace add PATH --id ID · then R";
      return;
    }
    if (key === "R") {
      void m.start();
      return;
    }
    if (key === "r" || key === "l" || key === "w" || key === "f") {
      this.menuIndex = 0;
      this.menu =
        key === "r"
          ? "Folders"
          : key === "l"
            ? "Links"
            : key === "w"
              ? "Within"
              : "Filters";
      return;
    }
    if (key === "/" || key === "?") {
      this.reader = false;
      this.prompt = key === "/" ? "Path" : "Text";
      this.draft = "";
      return;
    }
    if (key === "\t" && m.selected) {
      this.reader = !this.reader;
      if (!this.reader) {
        const selected = m.rows().findIndex((row) => row.path === m.selected);
        if (selected >= 0) this.index = selected;
      }
      return;
    }
    if (key === "b") {
      if (m.history.length) m.back();
      else this.reader = false;
      return;
    }
    if (key === "s" && m.file?.kind === "markdown") {
      m.source = !m.source;
      void m.read();
      return;
    }
    if (this.reader) {
      if (key === "right") this.pan += 10;
      if (key === "left") this.pan = Math.max(0, this.pan - 10);
      return;
    }
    const row = m.rows()[this.index];
    if (
      row &&
      (key === "enter" ||
        (row.kind === "folder" &&
          ((key === "right" && !m.expanded.has(row.path)) ||
            (key === "left" && m.expanded.has(row.path)))))
    ) {
      if (row.kind === "file" && !row.more) this.reader = true;
      m.activate(row);
    }
  }
  mouse(event: TuiMouseEvent) {
    if (event.button !== "left" && !event.button.startsWith("wheel")) return;
    if (event.y === this.height + 7 && event.button === "left") {
      let x = 2;
      for (const [key, action] of this.shortcuts) {
        const end = x + widthOf(key + " " + action);
        if (event.x >= x && event.x < end)
          return this.key(
            key === "tab" ? "\t" : key === "esc" ? "escape" : key,
          );
        x = end + 3;
      }
      return;
    }
    if (event.y === 2) {
      this.key("r");
      return;
    }
    if (!this.menu && this.split) this.reader = event.x > this.side + 2;
    if (event.button !== "left") {
      this.key(event.button === "wheel-up" ? "up" : "down");
      return;
    }
    if (event.y < 6 || event.y > this.height + 5) return;
    if (this.menu)
      this.menuIndex =
        Math.max(0, this.menuIndex - this.height + 1) + event.y - 6;
    else if (!this.reader) this.index = this.first + event.y - 6;
    else return;
    return this.key("enter");
  }
}
