# mdmaid.desk

`mdmaid.desk` is a persistent local document inbox and reading workspace for
Markdown artifacts produced by harnesses, editors, and scripts.

The repository name is `mdmaid.desk`; its initial executable is
`mdmaid-desk`.

## Status

The repository contains the first usable shared-service vertical slice:

- persistent workspace metadata;
- Markdown document registration;
- opt-in durable imports for sources outside workspace artifact roots;
- idempotent updates by canonical path;
- workspace and artifact-root containment;
- symlink-escape protection;
- document size limits;
- revision-aware Unread, Reading, and Done state;
- tags, archive, and missing-document state;
- transactional SQLite migrations and one-time JSON catalog import;
- user-only catalog permissions;
- authenticated loopback HTTP API and stable document/workspace routes;
- registered workspace-local Markdown links rewritten to authenticated source
  viewers with line anchors;
- registered workspace-local SVG images rewritten to authenticated,
  same-origin media routes with isolated content security policy;
- sanitized `mdmaid` HTML and terminal rendering;
- safe embedded HTML and inline Excalidraw scenes in the web reader and exports
  ([syntax, limits, and TUI investigation](docs/EMBEDDED_CONTENT.md));
- responsive browser queue, project/status filters, search, reader, and actions;
- terminal-native queue, filters, search, reader, and lifecycle actions;
- Server-Sent Event refreshes for both clients;
- explicit revision-bound human review requests with durable request/response
  text and conditional web/TUI actions;
- durable feedback on every document, including general notes, selected
  Markdown text, and native diff file/line/range comments;
- first-class change-review documents with a dedicated terminal Changes space
  and revision-bound implementation decisions;
- atomic, user-only daemon discovery state so the TUI reuses a running service;
- memorable `http://mdmaid.desk.localhost/` browser origin;
- daemon-first CLI writes with daemonless SQLite fallback;
- explicit start, status, stop, login-service install, and uninstall lifecycle;
- stable port-80 default with explicit alternate ports for isolated testing;
- `workspace`, `validate`, `register`, `import`, `review`, `comments`, `feedback`, `list`,
  `web`, `tui`, and `daemon` commands.

Stdin import and editing remain planned milestones. Document
registration works without a daemon, but automatically
uses its authenticated API when one is running. `web` reuses a daemon or runs
the service in the foreground; `tui` attaches to it when present and uses a
session-scoped embedded loopback service otherwise.

## Responsibility

`mdmaid.desk` owns:

- the persistent catalog and optional local daemon;
- workspace and document catalogs;
- artifact-directory discovery;
- stable document URLs;
- the browser document library;
- local CLI and API access;
- attention metadata;
- explicit local human-review requests and their durable responses;
- document feedback with stable IDs, routes, API reads, and CLI reads;
- presentation security boundaries.

It does not own:

- agent workflow state;
- agent workflow execution or provider-session relaunch;
- model or provider routing;
- Markdown rendering internals;
- editor-specific keymaps.

`mdmaid` remains the rendering engine. `agentctl` is a configurator only.
Harnesses and tools register documents directly through generic CLI/API
interfaces. `mdmaid.nvim` may become an optional client.

## Development

mdmaid.desk requires Node.js 22 or newer.

```bash
npm install
npm test
```

Build:

```bash
npm run build
```

Run the CLI from the build:

```bash
node dist/cli.js --help
```

## Installation

After the first public release, install the canonical npm package globally:

```bash
npm install --global mdmaid-desk
mdmaid-desk --version
mdmaid-desk web
```

In another terminal, open the same catalog through the terminal client:

```bash
mdmaid-desk tui
```

Homebrew is the planned first-class macOS installation and service path. Its
formula will consume this same npm release so the two installers share one
version and artifact lineage. See [Releasing and distribution](docs/RELEASING.md)
for the rollout and one-time npm bootstrap.

## Current CLI

Register a workspace:

```bash
node dist/cli.js workspace add /path/to/repository \
  --id example \
  --name "Example worktree" \
  --repository github.com/example/example \
  --repository-name "Example"
```

A canonical repository/worktree root can belong to only one workspace ID.
Ticket and task identifiers belong in document/project metadata and must not be
used as workspace IDs. If an older catalog contains two IDs for one root,
inspect a dry-run reconciliation before applying it:

```bash
mdmaid-desk workspace reconcile task-derived-id \
  --into stable-repository-id \
  --json

mdmaid-desk workspace reconcile task-derived-id \
  --into stable-repository-id \
  --apply
```

The operation preserves non-conflicting document and review IDs. Path
conflicts block the repair. An archived conflicting document may be discarded
only with `--discard-archived-conflicts`; review history is never discarded.
The command uses the live daemon when available, so its dry run and mutation
observe the same catalog authority.

Register a document:

```bash
node dist/cli.js register /path/to/repository/docs/plan.md \
  --workspace example \
  --live \
  --task PROJECT-123 \
  --feature-name "Durable Project Naming" \
  --producer codex \
  --kind plan \
  --attention approval \
  --tag architecture
```

`--repository` and `--task` form the stable logical project identity.
The producing AI supplies only the concise `--feature-name`; mdmaid.desk stores
the first accepted value and assembles the visible label as
`Repository / PROJECT-123 (Durable Project Naming)`. Documents from multiple
workspaces with the same repository/task identity appear under that one
project. Branch names are not used as display names.

Preflight every Mermaid fence without changing the catalog:

```bash
mdmaid-desk validate /path/to/repository/docs/plan.md --json
```

The command exits `0` when every diagram parses and `1` when any diagram is
invalid. Its versioned JSON report includes the total diagram count and every
issue with its block number, Markdown start line, and parser diagnostic.

Registration remains passive even when attention is `approval`. To ask for a
human decision and keep the current agent command waiting, declare the review
contract explicitly:

```bash
mdmaid-desk register /path/to/repository/docs/plan.md \
  --workspace example \
  --producer codex \
  --kind plan \
  --expect plan-decision \
  --request-message "Verify the migration and rollback strategy." \
  --wait \
  --json
```

The web and TUI show Approve, Request changes, Reject, and Mark superseded only
while that exact document revision has a pending request. The response JSON
includes both the producer's request message and the human's response text.
`changes_requested` requires explanatory text. Updating document content makes
the old request stale; opening, reading, or marking the document done never
approves it.

Review operations are also composable:

```bash
mdmaid-desk review create doc-0123456789abcdefabcd \
  --kind plan-decision \
  --message "Check rollback coverage."
mdmaid-desk review show review-0123456789abcdefabcd --json
mdmaid-desk review wait review-0123456789abcdefabcd --json
mdmaid-desk review respond review-0123456789abcdefabcd \
  --outcome changes_requested \
  --message "Add a restore verification step."
```

Feedback does not require a review request and never changes decision state.
In the browser, save a comment on selected text or a diff, then share the
ordinary document URL. An agent with access to the same Desk catalog can
read current comments immediately. No **Send feedback** step is required.

```bash
mdmaid-desk comments 'https://mdmaid.desk.localhost/d/doc-0123456789abcdefabcd' --json
```

Use the following commands to retrieve an explicit submission or list history.

```bash
mdmaid-desk feedback show feedback-0123456789abcdefabcd --json
mdmaid-desk feedback list \
  --document doc-0123456789abcdefabcd \
  --revision 3 \
  --json
```

Import a durable copy when the original file may disappear (for example, an
agent-run file in a temporary worktree):

```bash
mdmaid-desk import /path/to/worktree/.agent-runs/readability/adapted.md \
  --workspace example \
  --producer claude-code \
  --kind brief \
  --attention review
```

`register` keeps the document at its authorized workspace path and continues
to reflect later file changes. Live-reference behavior is already the default;
`--live` is an optional explicit intent/capability marker for humans and
automation. `import` is explicit: it accepts a regular,
non-symlink Markdown file from any local path, makes a private durable snapshot,
and queues that snapshot under the selected workspace. Removing the original
file does not remove the imported copy.

Every registered-source render re-authorizes the real path and reconciles its
content hash, revision, reading state, review state, and local-link mappings.
When a foreground web service or daemon is running, mdmaid.desk also watches
the parent directories of active registered sources. Every committed catalog
change publishes one metadata-free invalidation; Web, TUI, and waiting CLI
clients then reread authoritative state for their selected Space. The
interfaces label registered documents as `live source` and imports as
`snapshot`.

Without a running service, registration and rendering still work and a manual
render reconciles current source state. Automatic push refresh is
daemon-dependent.

During either operation, Markdown links such as
`../../Backend/Feature.cs#L124` are resolved relative to the original Markdown
file. Targets under the registered workspace are stored as private,
workspace-relative mappings. A link to another registered reference Markdown
document opens that document's stable mdmaid.desk reader route; other local
targets use the authenticated source viewer. External `http`, `https`, and
`mailto` links are unchanged.
Linked source files remain live references rather than snapshots: each read
rechecks the workspace boundary, file type, size, and symlink policy. Re-run
`register` or `import` after upgrading an existing catalog to populate mappings
for documents that were already queued. The primary Markdown watcher does not
watch linked files; changing a linked source is visible on its next request but
does not itself refresh an open document. Local media remains limited to
validated SVG documents.

List documents:

```bash
node dist/cli.js list --workspace example
node dist/cli.js list --task PROJECT-123
```

Create persistent Spaces that classify current and future documents from one
or more repository, repository-namespace, workspace, or tag patterns:

```bash
mdmaid-desk space add work --name "Work" \
  --namespace github.com/example \
  --tag work
mdmaid-desk space add home --name "Home" --workspace personal
mdmaid-desk space list
mdmaid-desk repository list
mdmaid-desk list --space work
```

An agent creating a Space must ask which patterns belong to it when none were
provided. Matchers use OR semantics and membership is derived from current
repository identity and tags, so later matching documents appear automatically.
Use `space matchers set`, `space rename`, and `space delete` to manage the
definition. Space-aware commands refuse a healthy older daemon and ask for a
restart after upgrade instead of bypassing it with direct catalog access.

Every document opens in Read mode with an **Annotate** button at the bottom right.
Open it to highlight text or draw on text, images, diagrams, and blank space;
choose a color, undo, or delete marks from the same panel. Highlights and drawings
are saved in this browser. Comments use the existing document feedback controls.
Enable **Include annotations in exports** to share marks and comments in HTML or
print/PDF exports.

Run the browser workspace as a foreground local service:

```bash
node dist/cli.js web
```

The command binds only to loopback on the standard HTTP port `80` and prints an
authenticated URL such as:

```text
http://mdmaid.desk.localhost/?token=...
```

No manual proxy, certificate, DNS, or `/etc/hosts` setup is required. If
Traefik already owns port 80 on macOS, mdmaid.desk can add its route
automatically. After the first
authenticated open, the browser redirects to the clean URL, which can be
bookmarked. The service publishes a user-only `daemon.json` for local clients
and keeps its persistent random authentication token in a user-only
`auth-token` file, so browser sessions survive service restarts. Browser cookie
names are scoped to that token, allowing independent mdmaid.desk daemons on
different ports to remain signed in at the same time. Stop the foreground
service with `Ctrl-C`.

Project, Space, and content type are global filters. Open the Project control
and type any part of a project name to narrow its choices with a
case-insensitive substring match, then select the project normally.

Use `--port` to select another loopback port for intentional isolated testing.
An advanced `--public-url` option
accepts HTTP or HTTPS `.localhost` origins; a direct HTTP origin must use the
same port as the service.

See [Local browser URL](docs/LOCAL_WEB.md) for details.

Run an optional background daemon once:

```bash
mdmaid-desk daemon start
mdmaid-desk daemon status
mdmaid-desk web
mdmaid-desk daemon stop
```

The default attempt is port `80`. If it is unavailable and a compatible
Docker-backed Traefik owns it on macOS, mdmaid.desk registers a route there,
serves on private port `43127`, and keeps the portless browser URL. Otherwise
it serves directly on `43127` and reports the URL with that port. No random
port is selected. A default `web`, `tui`, `daemon start`, or CLI mutation
attaches to the healthy daemon recorded in the user-only descriptor. Select a
different port only when deliberately running an isolated instance:

```bash
mdmaid-desk daemon start --port 43210
```

If a healthy daemon already exists, the same-port `web` command reuses it and
a conflicting port is rejected. Stop the shared daemon before starting an
isolated instance against the same state directory. An explicit `--port`
requires that exact port; it does not trigger the automatic fallbacks.

To start mdmaid.desk automatically at login, explicitly install its user
service (LaunchAgent on macOS, systemd user service on Linux):

```bash
mdmaid-desk daemon install
# or: mdmaid-desk daemon install --port 43210
mdmaid-desk daemon uninstall
```

Agents and scripts should use the ordinary CLI commands without starting their
own server. When the installed service is healthy, the CLI reuses it; document
registration still falls back to a bounded direct catalog transaction when no
daemon is running.

Registration never installs or permanently starts the daemon.

### Render Markdown without opening the workspace

Use `mdmaid-desk-render` to embed a document in a terminal application.
The command reads UTF-8 Markdown from standard input (up to 1 MiB), writes
the rendered content to standard output and exits. It does not open a TUI,
connect to a daemon, create a catalog entry or change reading state.

```bash
mdmaid-desk-render --width 72 --color < report.md
```

The width defaults to 80 columns and accepts values from 8 to 1000.
Omit `--color` for plain output. The renderer uses the terminal reader's
Markdown layout, Mermaid diagrams and numbered unified Git diff lines.
The host application handles scrolling and can render again after a resize.
Wide blocks retain their width. Input or rendering errors exit nonzero.

### Explore a live folder

On the Desk host, attach a trusted folder or Git checkout once.

```bash
mdmaid-desk workspace add /path/to/folder --id notes
```

Choose **Explorer** in the web header or press `e` from the terminal inbox.
The folder picker includes workspaces with zero documents. When attaching a
workspace, use `--artifact-root` to limit browsing to a subdirectory. All
authenticated users of this Desk can read files in the authorized directories,
including hidden files, credentials and Git metadata. Filters only affect
visibility. Symlinks and special files cannot be opened.

Use Path to find names and Content for literal text. In the TUI use `r` for
roots, `/` for paths, `?` for content, `w` to search an expanded folder and `f`
for filters. Enter opens a row. Tab switches panes. Use `s` for source, `l` for
links, `b` for Back, `d` for a matching catalog document and `q` for the inbox.
Browsing leaves queue and review state unchanged.

Explorer refreshes visible folders and the selected file about every two
seconds. Repeat a search to refresh its results. Choose More to continue
a partial scan within one minute. Text search skips files over 256 KiB.
Previews stop at 1 MiB and browser downloads at 16 MiB. For larger files use
the displayed path. A standalone local desktop TUI can open non-executable
files with `o`. SSH and shared-daemon sessions use the path instead.

### Open the terminal workspace

```bash
node dist/cli.js tui
```

The TUI reuses the running web daemon when available, so both clients share
catalog invalidations and reading state. Keys are shown in its footer; the main flow
uses `j`/`k`, `Enter`, `/`, `m`, `u`, `a`, `b`, and `q`.
The layout follows the current terminal width, including narrow phone SSH
sessions, and rerenders when the terminal is resized. Tables, diagrams, and
code keep their width automatically; use `h`/`l` or the left/right arrow keys
to pan across them, and `0` to return to the left edge. Ordinary paragraphs
wrap to the screen and stay fixed while wide blocks move. Edge markers and
a column range show where you are. The title and controls stay fixed.
Press `w` to also view prose on a wide canvas, and again to restore fitted
prose. Opening another document starts with fitted prose and scrollable blocks.
The reader also accepts touch or trackpad gestures forwarded by the terminal:
drag up/down to scroll, or left/right over a wide block to pan. Wheel gestures
work in both directions. Gestures handled locally as text selection or terminal
scrollback need to be switched to terminal input in the SSH app.
After upgrading, restart an older running daemon with `mdmaid-desk daemon stop`
and `mdmaid-desk daemon start` to enable the scrollable-block rendering API.
The queue starts grouped by project; press `g` to cycle through project, tag,
and one ordered-list view. Press `x` to cycle All and named Spaces.
Pending review requests add `r` for the Actions view and `y`, `c`, or `x` for
Approve, Request changes, or Reject. The response composer uses `Enter` for a
newline, `Ctrl-D` to submit, and `Esc` to cancel.

Feedback remains available whether or not a decision is pending. In a document
reader, use `[`/`]` to choose a source row, `f` to comment on it, `g` for a
general note, and `s` to submit. Native diffs use `f` for a line/range and `t`
for a file comment. The browser exposes the same operations through text
selection and visible `+` controls.

Press `c` from the terminal queue to switch between Docs and Change reviews.
This content mode is independent from the Actions filter, so “Waiting for you”
can narrow either mode.
Producers publish an implementation review and its mandatory decision with:

```bash
mdmaid-desk register .agent-runs/change-reviews/current/review.md \
  --workspace example \
  --kind change-review \
  --attention approval \
  --expect change-decision \
  --request-message "Review this exact implementation before publication."
```

The decision is bound to the registered document revision and content hash.
Changing the review artifact makes the pending request stale.
If a separate newer review replaces an unreviewed request, mark the old request
`superseded`; this wakes a waiting producer without approving, requesting
changes, or rejecting the obsolete version.

For a native terminal diff, include one or more standard Git patches in fenced
`diff` blocks. The reader opens in Diff mode when it finds a valid patch and
provides file (`p`/`n`, with `[`/`]` aliases), line (`j`/`k`),
unified/side-by-side (`m`), and Markdown/diff (`d`) navigation. Line navigation
continues across hunk boundaries, so every displayed line can receive feedback.
Changed spans inside paired removed and added lines are emphasized. Binary and
mode-only files remain visible even when they have no text hunk.

The browser and TUI show the complete diff for the selected file in one
continuous view. The file list controls which changed file is shown.

The browser and terminal diffs also apply local, path-aware syntax colors to
common source formats. Patch text remains inert text; syntax highlighting does
not inject it as HTML or fetch a remote grammar.

The browser reader has **print**, **save PDF**, and **download HTML** actions.
For PDF, choose **Save as PDF** in the browser print dialog. Print and PDF use
the document title and a paper layout without workspace or decision controls.
All three actions include the complete document, including every patch in a
change review, and wait for pictures and Mermaid diagrams to finish rendering.

HTML downloads use the document title as a portable filename and contain the
styles, font, rendered diagrams, and pictures in one file. They can be shared
and read offline with JavaScript disabled. Workspace-local PNG, JPEG, GIF,
WebP, and SVG pictures and base64 images are supported. Unavailable pictures
stop the export with an error; remote images are not fetched. Embedded picture
data is limited to 32 MiB per export. Heading links and external links remain
usable; links to local source viewers are omitted from the offline copy.
Exporting does not mark a document read or submit a review decision.

Use `f` to attach feedback to the selected line, or press `v`, move with `j`/`k`,
and press `f` to comment on a same-side range. Use `t` to add file feedback and
`z` to undo the most recent unsent note. In the browser, click a visible `+` or
Shift-click another same-side line to select a range. Anchored comments appear
inline beside the related diff and in the feedback summary. The browser saves each specific
comment to Desk when you click **Save feedback**. If a decision is pending, the same
draft can be stored atomically with that decision. Browser drafts survive
reload and can be edited or removed before submission. Feedback has its own
stable `/f/:id` route and can be fetched through the API or `feedback` CLI.
The review surface is intentionally read-only:
staging, reverting, or editing would invalidate the frozen snapshot being
approved. Change Reviews with no native diff or with parser safety warnings
cannot be approved; the human can still Request Changes or Reject them.

Registration, import, and live-reference reconciliation validate every
Mermaid fence with Mermaid's parser. A bad diagram rejects the update with its
block number, Markdown start line, and parser diagnostic. API errors include
the same complete report under `error.validation`; `register --json` and
`import --json` preserve it so a producer can patch every reported block before
retrying. Browser rendering is also isolated per diagram so a runtime failure
remains visible without hiding the document or its stable
`/d/<document-id>` URL.

The default state directory is:

```text
${XDG_STATE_HOME:-~/.local/state}/mdmaid.desk/
  auth-token
  catalog.sqlite3
  managed/     # private imported Markdown snapshots
  daemon.json  # present while a foreground or background service is running
  daemon.log
```

The Spaces release upgrades existing catalogs from schema 8 to schema 9.
Before the first upgraded start, follow the verified backup and downgrade
procedure in [docs/RELEASING.md](docs/RELEASING.md#schema-9-backup-and-downgrade-recovery).
In-place downgrade is not supported.

## Target Interaction

```mermaid
flowchart LR
    A[Harnesses and tools] -->|register reference or import copy| S[mdmaid.desk]
    CFG[agentctl] -.->|optional configuration| A
    N[mdmaid.nvim] -->|register or open| S
    X[Scripts] -->|register| S
    S --> CAT[(Catalog)]
    S --> M[mdmaid renderer]
    S --> W[Web workspace]
    S --> T[TUI workspace]
    W --> H[Human]
    T --> H
    H -->|reading state or explicit review response| S
    S -->|durable decision and feedback| A
```

Document registration and presentation never imply workflow approval.

## Documentation

- [Architecture and roadmap](docs/ARCHITECTURE.md)
- [Human review requests](docs/REVIEW_REQUESTS.md)
- [Document feedback](docs/DOCUMENT_FEEDBACK.md)
- [Releasing and distribution](docs/RELEASING.md)
- [Security policy](SECURITY.md)
- [Contributing](CONTRIBUTING.md)
- [MIT license](LICENSE)

## Naming

Current naming:

```text
Product/UI:  mdmaid.desk
Repository:  mdmaid.desk
Package:     mdmaid-desk
CLI:         mdmaid-desk
```

A future `mdmaid desk ...` umbrella command may delegate to this package, but
the repositories and release cycles remain separate.

## Editor buffer previews

Clients can stream unsaved Markdown over one authenticated daemon connection
without changing the original source or its persisted document revision:

```sh
mdmaid-desk preview --document doc-0123456789abcdefabcd
# stdin: {"version":1,"content":"# Unsaved text\n"} followed by a newline
```

The command emits versioned JSON receipts with a temporary preview ID and a
document route carrying `?preview=<id>`. Subsequent newline-delimited snapshots
must increase the buffer version. Web readers at that route refresh while the
stream is open; ordinary readers continue to render the saved source. Content
is kept in memory (2 MiB per preview, 32 concurrent previews), and stream EOF,
disconnection, or server shutdown releases it. Invalid or stale producer input
cannot overwrite a newer snapshot. Preview feedback/review actions are disabled;
saved content and review history remain authoritative.

With a `preview-scroll-v1` service, the same stream also accepts
`{"version":1,"scroll":0.5}` to move a terminal reader to 50% of its scrollable
document. Scroll-only updates use the current buffer version; newer versions
must include content. Content and scroll can share one update. Receipts include
`viewport: { progress, revision }`, and authenticated
`GET /api/v1/documents/<id>/preview/<preview-id>` reads this metadata without
rendering the document. Viewport changes emit `preview-scrolled` events and do
not change saved revisions or content witnesses. Web readers ignore these
scroll events. Terminal navigation never writes back to the producer.

Open a specific document directly in the terminal client:

```sh
mdmaid-desk tui --document doc-0123456789abcdefabcd
mdmaid-desk tui --document doc-0123456789abcdefabcd --preview preview-0123456789abcdef0123456789abcdef
```

These are generic CLI/API capabilities; editor buffers, layouts, keymaps, and
return-to-source behavior belong to the editor integration. The authenticated
stream endpoint is `POST /api/v1/documents/<id>/preview` with
`application/x-ndjson`; render requests accept `preview=<id>`.
