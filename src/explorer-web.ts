import {
  ExplorerModel,
  entryLabel,
  type ExplorerFile,
} from "./explorer-model.js";

export function mountExplorer(
  enhance: (
    element: HTMLElement,
    id: string,
    current: () => boolean,
  ) => Promise<void>,
) {
  const panel = document.createElement("dialog");
  panel.className = "explorer";
  panel.setAttribute("aria-label", "Explorer");
  panel.innerHTML = `
 <header class="topbar">
   <div class="brand"><strong>mdmaid.desk</strong><span>Explorer</span></div>
   <label class="space-picker"><span>folder</span><select aria-label="Folder" class="roots"></select></label>
   <div class="top-actions"><button class="action attach">Attach folder</button><button class="action reload">Refresh</button><button class="action exit">← Documents</button></div>
 </header>
 <div class="attach-info" hidden>On the Desk host, run <code>mdmaid-desk workspace add /path/to/folder --id my-folder</code> and refresh. Choose a unique ID. This grants access to every file inside that folder.</div>
 <div class="panes">
 <section class="files sidebar" aria-label="Files">
 <h2>Files</h2>
 <div class="tools">
 <div><select aria-label="Search mode"><option value="path">Path</option><option value="text">Content</option></select><input type="search" class="search" maxlength="256" placeholder="Search files" aria-label="Search files"></div>
 <div><select aria-label="Search within" class="within"></select>
 <details><summary>All files</summary><div>Hide
 <label><input type="checkbox" value="h"> Hidden</label>
 <label><input type="checkbox" value="i"> Ignored (.gitignore)</label>
 <label><input type="checkbox" value="g"> Generated (dist, build, coverage, target, .next, node_modules)</label>
 </div></details></div></div>
 <small role="status"></small><div class="tree"></div>
 </section>
 <section class="preview main" aria-label="File reader">
 <article class="reader">
 <div class="reader-toolbar">
 <div class="reader-navigation"><button title="Show or hide files" class="action tree-toggle">Tree</button><button class="action back">Back</button></div>
 <div class="reader-actions"><button class="action source">Source</button><a class="action known">Document</a><a class="action download" download>Download</a></div></div>
 <header class="reader-heading"><span class="eyebrow"></span><h1></h1><p></p></header>
 <div class="reader-content" tabindex="0"></div>
 </article>
 </section></div>`;
  const el = <T extends HTMLElement = HTMLElement>(s: string) =>
    panel.querySelector<T>(s)!;
  const roots = el<HTMLSelectElement>(".roots"),
    within = el<HTMLSelectElement>(".within"),
    input = el<HTMLInputElement>("input[type=search]"),
    tree = el(".tree"),
    body = el(".reader-content"),
    viewport = el(".preview"),
    known = el<HTMLAnchorElement>(".known"),
    download = el<HTMLAnchorElement>(".download");
  const space = () => new URLSearchParams(location.search).get("space");
  function url(params: Record<string, string>) {
    const p = new URLSearchParams(params);
    const id = space();
    if (id) p.set("space", id);
    return "/api/v1/explorer?" + p;
  }
  const m = new ExplorerModel(async (params, signal) => {
    const response = await fetch(url(params), {
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    });
    const json = await response.json();
    if (!response.ok)
      throw new Error(json.error?.message ?? "Explorer unavailable");
    return json.data;
  }, draw);
  let timer: number,
    debounce: number,
    prevTree = "",
    previous = "",
    last: ExplorerFile | undefined;
  const positions = new Map<string, number>();
  function options(
    select: HTMLSelectElement,
    items: [string, string][],
    value: string,
  ) {
    if (select.dataset.list !== JSON.stringify(items)) {
      select.replaceChildren(
        ...items.map(([id, label]) => new Option(label, id)),
      );
      select.dataset.list = JSON.stringify(items);
    }
    select.value = value;
  }
  function draw() {
    options(
      roots,
      m.roots.map((r) => [r.id, r.label]),
      m.root,
    );
    options(
      within,
      [
        ["", "Entire folder"],
        ...[...m.expanded].map((path): [string, string] => [path, path]),
      ],
      m.subtree,
    );
    if (input.value !== m.query && document.activeElement !== input)
      input.value = m.query;
    el("small").textContent =
      m.status() || (!m.root ? "Attach a folder to begin" : "");
    const rows = m.rows();
    const signature = JSON.stringify([
      m.root,
      m.selected,
      rows,
      [...m.expanded],
      m.query,
    ]);
    if (signature !== prevTree) {
      prevTree = signature;
      const focus = tree.contains(document.activeElement)
        ? document.activeElement?.getAttribute("aria-label")
        : null;
      const top = tree.scrollTop;
      tree.replaceChildren(
        ...rows.map((row) => {
          const button = document.createElement("button");
          button.type = "button";
          button.style.paddingLeft = 12 + Math.min(8, row.depth) * 15 + "px";
          button.setAttribute("aria-label", row.more ? "More" : row.path);
          button.title = row.path;
          const expanded = m.expanded.has(row.path);
          button.textContent = entryLabel(row, expanded, !!m.query);
          if (!row.more && row.kind === "folder")
            button.setAttribute("aria-expanded", String(expanded));
          if (!row.more && row.kind === "file") {
            const type = document.createElement("small");
            type.textContent =
              row.path
                .split("/")
                .pop()!
                .match(/\.([^.]+)$/)?.[1]
                ?.slice(0, 10) ?? "file";
            button.append(type);
            if (row.path === m.selected)
              button.setAttribute("aria-current", "true");
          }
          button.onclick = () => {
            if (!row.more && row.kind === "file") panel.dataset.pane = "reader";
            m.activate(row);
            if (!row.more && row.kind === "file")
              body.focus({ preventScroll: true });
          };
          return button;
        }),
      );
      tree.scrollTop = top;
      if (focus)
        Array.from(tree.children)
          .find((node) => node.getAttribute("aria-label") === focus)
          ?.scrollIntoView({ block: "nearest" });
      if (focus)
        (
          Array.from(tree.children).find(
            (node) => node.getAttribute("aria-label") === focus,
          ) as HTMLElement
        )?.focus({ preventScroll: true });
    }
    const file = m.file;
    el(".reader-heading .eyebrow").textContent =
      m.roots.find((r) => r.id === m.root)?.label ?? "Explorer";
    el(".reader-heading h1").textContent =
      m.selected.split("/").pop() || "Choose a file";
    el(".reader-heading p").textContent = [
      m.selected.includes("/") ? m.selected : "",
      file && (m.source ? "source" : file.kind),
      file && file.size.toLocaleString() + " bytes",
    ]
      .filter(Boolean)
      .join(" · ");
    el(".tree-toggle").textContent = window.matchMedia("(max-width:760px)")
      .matches
      ? "Tree"
      : panel.classList.contains("full-reader")
        ? "Show files"
        : "Hide files";
    el(".back").hidden = !m.history.length;
    const toggle = el(".source");
    toggle.hidden = !file || file.kind !== "markdown";
    toggle.textContent = m.source ? "Read" : "Source";
    known.hidden = !file?.document;
    if (file?.document) {
      known.href =
        "/d/" +
        file.document.id +
        (space() ? "?space=" + encodeURIComponent(space()!) : "");
      known.textContent =
        (file.document.archived ? "Archived" : "Document") +
        " · r" +
        file.document.revision;
    }
    download.hidden = !file || file.size > 16 * 1024 * 1024;
    download.href = url({ op: "download", root: m.root, path: m.selected });
    const key = m.root + "/" + m.selected;
    if (previous && last && viewport.clientHeight)
      positions.set(previous, viewport.scrollTop);
    if (positions.size > 100) positions.delete(positions.keys().next().value!);
    previous = key;
    if (file && last === file) return;
    last = file;
    body.replaceChildren();
    if (!file) {
      body.textContent =
        m.readError ||
        (m.selected ? "Loading…" : "Select a file or search its contents.");
      return;
    }
    const media = url({ op: "media", root: m.root, path: file.path });
    if (file.kind === "markdown" && !m.source) {
      body.innerHTML = file.content;
    } else if (file.kind === "image") {
      const img = document.createElement("img");
      img.src = media;
      img.alt = file.path;
      body.append(img);
    } else if (file.kind === "scene") {
      const pre = document.createElement("pre"),
        code = document.createElement("code");
      code.className = "language-excalidraw";
      code.textContent = file.content;
      pre.append(code);
      body.append(pre);
    } else if (file.kind === "binary" || file.kind === "large") {
      body.textContent =
        (file.kind === "large"
          ? "Preview limit exceeded"
          : "Unsupported binary") +
        " · " +
        file.size.toLocaleString() +
        " bytes · " +
        (download.hidden
          ? "Copy relative path and open on host"
          : "Download to open in a system app") +
        " · " +
        file.path;
    } else {
      const pre = document.createElement("pre");
      pre.className = "plain";
      const lines = file.content.split("\n");
      if (m.line) {
        const mark = document.createElement("mark");
        mark.textContent = lines[m.line - 1] ?? "";
        pre.append(
          lines.slice(0, m.line - 1).join("\n") + (m.line > 1 ? "\n" : ""),
          mark,
          "\n" + lines.slice(m.line).join("\n"),
        );
      } else pre.textContent = file.content;
      body.append(pre);
    }
    if (file.kind === "scene" || (file.kind === "markdown" && !m.source))
      void enhance(body, "explorer", () => panel.open && file === m.file);
    viewport.scrollTop = positions.get(key) ?? 0;
    body.querySelector(".plain mark")?.scrollIntoView({ block: "center" });
    m.line = 0;
  }
  tree.onkeydown = (e) => {
    const target = e.target as HTMLElement;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      (
        (e.key === "ArrowDown"
          ? target.nextElementSibling
          : target.previousElementSibling) as HTMLElement
      )?.focus();
    } else if (
      (e.key === "ArrowRight" &&
        target.getAttribute("aria-expanded") === "false") ||
      (e.key === "ArrowLeft" && target.getAttribute("aria-expanded") === "true")
    )
      target.click();
  };
  body.onclick = (e) => {
    const a = (e.target as Element).closest("a");
    if (!a) return;
    if (!a.getAttribute("href")) {
      e.preventDefault();
      return;
    }
    if (a.getAttribute("href")?.startsWith("#")) {
      e.preventDefault();
      body.querySelector("#" + CSS.escape(a.hash.slice(1)))?.scrollIntoView();
      return;
    }
    if (a.origin === location.origin && a.pathname === "/api/v1/explorer") {
      e.preventDefault();
      const path = new URL(a.href).searchParams.get("path");
      if (path) m.open(path, Number(/^#L(\d+)/.exec(a.hash)?.[1] ?? 0));
    }
  };
  el(".exit").onclick = () => panel.close();
  el(".attach").onclick = () => {
    const info = el(".attach-info");
    info.hidden = !info.hidden;
  };
  el(".reload").onclick = () => void m.start();
  roots.onchange = () => {
    panel.dataset.pane = "tree";
    m.choose(roots.value);
  };
  el(".back").onclick = () => m.back();
  el(".source").onclick = () => {
    m.source = !m.source;
    void m.read();
  };
  window.matchMedia("(max-width:760px)").addEventListener("change", () => {
    if (panel.open) draw();
  });
  el(".tree-toggle").onclick = () => {
    if (!window.matchMedia("(max-width:760px)").matches) {
      panel.classList.toggle("full-reader");
      draw();
      return;
    }
    panel.dataset.pane = "tree";
    input.focus();
  };
  const search = () => {
    clearTimeout(debounce);
    m.search(input.value);
  };
  input.oninput = () => {
    clearTimeout(debounce);
    debounce = window.setTimeout(search, 160);
  };
  input.onkeydown = (e) => {
    if (e.key === "Enter") search();
    if (e.key === "ArrowDown") tree.querySelector("button")?.focus();
  };
  within.onchange = () => {
    m.subtree = within.value;
    search();
  };
  const mode = el<HTMLSelectElement>("[aria-label='Search mode']");
  mode.onchange = () => {
    m.mode = mode.value;
    search();
  };
  el("details").onchange = () => {
    m.hide = Array.from(
      panel.querySelectorAll<HTMLInputElement>("details input:checked"),
    )
      .map((i) => i.value)
      .join("");
    el("summary").textContent = m.hide ? "Filtered" : "All files";
    search();
  };
  panel.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Backspace" && e.target !== input) {
      e.preventDefault();
      m.back();
    }
  };
  panel.onclose = () => {
    if (panel.open) return;
    panel.remove();
    clearInterval(timer);
    clearTimeout(debounce);
    m.stop();
  };
  document.getElementById("explore")!.onclick = () => {
    panel.classList.remove("full-reader");
    document.body.append(panel);
    panel.showModal();
    panel.dataset.pane = "tree";
    void m.start();
    timer = window.setInterval(() => {
      if (!document.hidden) {
        void m.refresh(undefined, true);
        void m.read(true);
      }
    }, 1800);
  };
}
