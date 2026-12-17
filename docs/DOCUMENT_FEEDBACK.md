# Document Feedback

Feedback is available on every catalogued document. It is independent from
human review: creating feedback does not create, resolve, or otherwise change a
review request. A `pending` review means only that a producer is waiting for an
explicit decision.

Each immutable submission has a `feedback-…` ID and stable `/f/:id` route. A
submission targets one exact document revision and contains an optional general
message plus up to 32 comments. Comments use `comment-…` IDs and an intent of
`feedback` or `todo`.

## Read comments from a document link

In the browser, click **Save feedback** on a selection, file, line, or range.
Share the ordinary document URL with an agent that has access to the same
Desk catalog. The agent can read the saved comments immediately.

```bash
mdmaid-desk comments 'https://mdmaid.desk.localhost/d/doc-0123456789abcdefabcd?view=docs' --json
```

The command also accepts a document ID and an optional `--space`. It uses
the configured local daemon or catalog. It never contacts the URL host.
A Space in the URL scopes the read and must agree with any explicit Space.
Use a credential-free URL after authentication.

The JSON result contains `schemaVersion`, `documentId`, `documentRevision`
and `comments`. Each comment includes its ID, intent, resolved anchor and message.
An empty list means the current revision has no saved or submitted comments.
Edits and removals in the originating browser update the saved comments.
Sending feedback or responding to a review moves the included comments into
immutable history in the same transaction. They remain visible once in the
current revision. Older revisions are excluded.

General text, cancelled comments and unsaved edits stay private. A browser
draft from an earlier release stays local until you edit and save it or
submit it. Use **Send feedback** to include a general message or create an
immutable submission with its own link.

General feedback and comment messages have no product-level length cap. Web and
TUI composers, browser draft recovery, the HTTP API, and catalog storage preserve
long messages. Empty comments and unsafe control characters are still rejected.
Long rendered messages scroll within the feedback panel and history so editing
and submission controls remain reachable on desktop and mobile.

## Anchors

Markdown comments are selected against the renderer's versioned source map.
Clients send a `markdown-selection-v1` witness containing start/end renderer
references and UTF-16 offsets, together with the opaque `sourceWitness`
returned by the exact render. The server regenerates the map from the exact
registered source and stores a durable `markdown-v1` text anchor with:

- zero-based, end-exclusive UTF-16 source offsets;
- one-based line and column coordinates;
- exact selected text plus bounded prefix and suffix context.

Selections must remain inside one mapped Markdown block. Generated Mermaid,
raw HTML, omitted change-review diff fences, and other content without a
truthful source mapping cannot be selected.

Native change-review comments use `diff-file-v1` or `diff-lines-v1`. Line
anchors include the safe relative path, stable hunk ID, old/new side, start
line, and optional inclusive range end. The server validates every anchor
against the exact parsed diff.

## API

```text
GET    /api/v1/documents/:documentId/comments
POST   /api/v1/documents/:documentId/comments
DELETE /api/v1/documents/:documentId/comments/:commentId?revision=:revision
POST /api/v1/feedback
GET  /api/v1/feedback/:id
GET  /api/v1/feedback?document=:documentId&revision=:revision&limit=50&cursor=:cursor
```

The comments endpoint requires the same authentication and optional Space
as the document. POST accepts `documentRevision`, `sourceWitness` and a single
`comment` in the same input format as a submission. Reuse the comment ID to
edit it. DELETE affects only an unsubmitted comment on the specified current
revision. The daemon advertises `document-comments-v1`.

Feedback list results are newest first and paginate by the immutable `(createdAt, id)`
tuple. The default page size is 50 and the maximum is 100. All endpoints obey
the same optional Space scope as document reads.

Example submission:

```json
{
  "id": "feedback-0123456789abcdefabcd",
  "documentId": "doc-0123456789abcdefabcd",
  "documentRevision": 3,
  "sourceWitness": "witness-0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "generalMessage": "The direction is sound.",
  "comments": [
    {
      "id": "comment-0123456789abcdefabcd",
      "intent": "feedback",
      "anchor": {
        "kind": "markdown-selection-v1",
        "start": { "ref": "m1-s4", "offset": 0 },
        "end": { "ref": "m1-s4", "offset": 18 }
      },
      "message": "Clarify this constraint."
    }
  ]
}
```

Retrying the same ID with the same payload is idempotent. Reusing it for a
different payload, targeting a changed revision, or submitting an invalid
anchor or stale source witness returns a conflict or validation error.

## CLI and readers

```bash
mdmaid-desk feedback show <feedback-id> --json
mdmaid-desk feedback list --document <document-id> --revision <n> --json
```

In Web, select mapped document text and use **+ comment on selection**. Native
diffs retain file and line/range `+` controls. General and specific comments
share one draft and one submission.

Readers load paginated feedback across document revisions. Current-revision
feedback may be placed inline; older submissions stay in history with an
explicit `historical` revision label and are never reattached to current text.

TUI notes remain private drafts until submission. In TUI document view, `[`/`]` selects a source row, `f` comments it, `g` edits
general feedback, and `s` submits. In native diff view, `f` comments the current
line or selected range and `t` comments the file. These controls remain
available with no review request and after a review has reached a terminal
state.

When a decision is pending, Web and TUI may submit the same feedback draft with
the decision. The feedback submission and response link are committed in one
SQLite transaction. Legacy review response items remain readable and are
backfilled into the same feedback model during schema migration.

## Annotation prototype

Run `npm ci` and `npm run prototype:annotations` to start an isolated sample
catalog on `127.0.0.1:4381`. Set `MDMAID_ANNOTATION_PORT` to choose another port.
The sample source and private browser bootstrap are under
`.agent-runs/annotation-prototype-live/`, which Git ignores. Establish a browser
session with the token in `auth-token`, then use the printed document URL.
Stop the foreground process with Ctrl-C.

The `annotation-prototype=1` query parameter enables the experiment. Ordinary
reader URLs retain their existing controls. A floating Annotate button stays
at the bottom right of the reader. It opens the tools without shifting the
document. Choosing a tool closes the panel and leaves that tool active; the
button shows its name. Escape returns to Read mode and closes the panel.
Highlight selects mapped text. Pen, Line, Circle, and Arrow draw on text,
images, diagrams, and blank areas inside the document. The Color row chooses
red, yellow, green, blue, purple, or black for new marks. Each mark retains its
color in browser storage and exports. Existing marks keep their original colors.
A stroke started in
blank space uses the document page as its target. Undo removes the latest
visual mark. Delete removes an individual mark;
neither action deletes its canonical comment. Hide annotations changes only
their visibility. A highlight's Comment action uses the existing feedback
composer and saves the comment to Desk. Ink drawn after commenting on a highlight
carries the same comment ID.

Visual marks persist in this browser's storage, scoped to the document and
original revision. They do not yet have server storage or a cross-device API.
Download feedback JSON combines their excerpts and geometry with canonical
feedback and labels drafts separately. Include annotations in exports adds
static highlights, attached ink, and readable notes to HTML, Print, and
Save as PDF. Text and blank-space handwriting preserves the original reader
layout so that visible strokes stay aligned. The HTML remains selectable and
works offline; narrow windows can scroll sideways through this preserved view.
Change-review patches omitted from the narrative reader follow that view.
Comment markers in exported HTML open their saved comments and labeled drafts
using native browser popovers, including offline with JavaScript disabled.
Close dismisses the popup; Escape and clicking outside also dismiss it. Comment
text remains in the annotation notes for print/PDF.
Clean exports remain the default.

Revision changes, missing targets, and ambiguous targets leave the original
mark in the list without placing it on current content. Flowing-text and
blank-space ink are layout-specific; changed-layout marks stay explicit in
the export notes. The prototype compares text block or document dimensions;
complete line-layout fingerprints,
original-view crops, asset-content digests, and physical touch/stylus testing
remain work for the production design. Image identity currently follows the
authorized media reference; changing image bytes at the same reference is
not detected independently from a document revision.
