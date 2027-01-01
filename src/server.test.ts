import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { Catalog, type Document } from "./catalog.js";
import {
  startDeskServer,
  type DeskServerDependencies,
  type DeskServerOptions,
  type RunningDeskServer,
} from "./server.js";

interface ServerFixture {
  catalog: Catalog;
  document: Document;
  root: string;
  server: RunningDeskServer;
  workspace: string;
}

async function fixture(
  serverOptions: Omit<DeskServerOptions, "catalog"> = {},
  dependencies: DeskServerDependencies = {},
): Promise<ServerFixture> {
  const root = await mkdtemp(join(tmpdir(), "mdmaid-desk-server-"));
  const workspace = join(root, "workspace");
  const documentPath = join(workspace, "plan.md");
  const sourceDirectory = join(workspace, "Backend", "Features");
  await mkdir(sourceDirectory, { recursive: true });
  await writeFile(
    join(sourceDirectory, "AgentTurnV2.cs"),
    [
      "public sealed class AgentTurnV2",
      "{",
      "    private const string Markup = \"<script>alert('no')</script>\";",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
  await writeFile(
    documentPath,
    [
      "# Visible plan",
      "",
      "<script>globalThis.pwned = true</script>",
      "",
      "[unsafe](javascript:alert(1))",
      "[local source](Backend/Features/AgentTurnV2.cs#L2)",
      "[external](https://example.com/reference)",
      "\u001b]52;c;terminal-injection\u0007",
      "",
      "```mermaid",
      "graph LR",
      "  Queue --> Reader",
      "```",
      "",
    ].join("\n"),
    "utf8",
  );

  const catalog = await Catalog.open(join(root, "catalog.sqlite3"), {
    legacyStatePath: false,
  });
  await catalog.addWorkspace({
    id: "example",
    name: "Example",
    root: workspace,
    artifactRoots: [workspace],
    repository: "github.com/riidii-md/eywizards",
    repositoryName: "EyWizards",
  });
  const document = await catalog.registerDocument({
    workspaceId: "example",
    taskId: "DESK-4",
    featureName: "Visible Planning",
    producer: "codex",
    kind: "plan",
    title: "Visible plan",
    path: documentPath,
    attention: "review",
    tags: ["architecture"],
  });
  const server = await startDeskServer({
    catalog,
    host: "127.0.0.1",
    port: 0,
    token: "test-token",
    ...serverOptions,
  }, dependencies);
  return { catalog, document, root, server, workspace };
}

async function closeFixture(value: ServerFixture): Promise<void> {
  await value.server.close();
  value.catalog.close();
}

function authorized(
  fixture: ServerFixture,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  return fetch(new URL(path, fixture.server.url), {
    ...init,
    headers: {
      authorization: `Bearer ${fixture.server.token}`,
      ...init.headers,
    },
  });
}

test("document comments require authentication and validate writes against the scoped revision", async () => {
  const value = await fixture();
  const path = `/api/v1/documents/${value.document.id}/comments`;
  try {
    assert.equal((await fetch(new URL(path, value.server.url))).status, 401);
    assert.equal((await authorized(value, path + "?space=missing")).status, 404);
    assert.equal((await authorized(value, path + "?space=a&space=b")).status, 400);
    assert.equal((await authorized(value, path, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ documentRevision: value.document.revision, comment: {} }),
    })).status, 422);
    assert.equal((await authorized(value, path + "/comment-01234567890123456789?revision=99", {
      method: "DELETE",
    })).status, 409);
    assert.deepEqual(await (await authorized(value, path)).json(), { data: {
      documentId: value.document.id, documentRevision: value.document.revision, comments: [],
    } });
  } finally {
    await closeFixture(value);
  }
});

test("serves health publicly and protects catalog APIs", async () => {
  const value = await fixture();
  try {
    const health = await fetch(new URL("/api/v1/health", value.server.url));
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), {
      data: {
        service: "mdmaid.desk",
        status: "ok",
        version: 1,
        capabilities: [
          "spaces-v1",
          "scoped-content-v1",
          "workspace-reconciliation-v1",
          "document-feedback-v1",
          "document-comments-v1",
          "live-buffer-previews-v1",
          "preview-scroll-v1",
          "terminal-scroll-blocks-v1",
        ],
      },
    });

    const unauthorized = await fetch(
      new URL("/api/v1/documents", value.server.url),
    );
    assert.equal(unauthorized.status, 401);
    assert.deepEqual(await unauthorized.json(), {
      error: { code: "unauthorized", message: "Authentication required" },
    });
    const unauthorizedFeedback = await fetch(
      new URL("/api/v1/feedback/feedback-0123456789abcdef0123", value.server.url),
    );
    assert.equal(unauthorizedFeedback.status, 401);
    const unauthorizedFeedbackRoute = await fetch(
      new URL("/f/feedback-0123456789abcdef0123", value.server.url),
    );
    assert.equal(unauthorizedFeedbackRoute.status, 401);
    const unauthorizedReconciliation = await fetch(
      new URL(
        "/api/v1/workspaces/example/reconcile",
        value.server.url,
      ),
      { method: "POST" },
    );
    assert.equal(unauthorizedReconciliation.status, 401);
    assert.deepEqual(await unauthorizedReconciliation.json(), {
      error: { code: "unauthorized", message: "Authentication required" },
    });
  } finally {
    await closeFixture(value);
  }
});

test("stable feedback routes resolve existence and Space scope before serving the workspace", async () => {
  const value = await fixture();
  try {
    const submission = await value.catalog.createFeedback({
      id: "feedback-aaaaaaaaaaaaaaaaaaaa",
      documentId: value.document.id,
      documentRevision: value.document.revision,
      generalMessage: "Route-scoped note.",
      comments: [],
    });
    value.catalog.createSpace({
      id: "empty",
      name: "Empty",
      matchers: [{ kind: "tag", value: "not-present" }],
    });

    assert.equal((await authorized(value, submission.route)).status, 200);
    const bootstrap = await fetch(
      new URL(`${submission.route}?token=${value.server.token}`, value.server.url),
      { redirect: "manual" },
    );
    assert.equal(bootstrap.status, 303);
    assert.equal(bootstrap.headers.get("location"), submission.route);
    const unknown = await authorized(
      value,
      "/f/feedback-bbbbbbbbbbbbbbbbbbbb",
    );
    const outOfScope = await authorized(
      value,
      `${submission.route}?space=empty`,
    );
    assert.equal(unknown.status, 404);
    assert.equal(outOfScope.status, 404);
    assert.deepEqual(await unknown.json(), await outOfScope.json());
  } finally {
    await closeFixture(value);
  }
});

test("manages Spaces and exposes only sanitized repository inventory", async () => {
  const value = await fixture();
  try {
    const created = await authorized(value, "/api/v1/spaces", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "client",
        name: "Client",
        matchers: [
          { kind: "repository-namespace", value: "github.com/riidii-md" },
          { kind: "tag", value: "architecture" },
        ],
      }),
    });
    assert.equal(created.status, 201);
    assert.equal(created.headers.get("location"), "/api/v1/spaces/client");
    assert.deepEqual(await created.json(), {
      data: {
        id: "client",
        name: "Client",
        matchers: [
          { kind: "repository-namespace", value: "github.com/riidii-md" },
          { kind: "tag", value: "architecture" },
        ],
      },
    });

    const renamed = await authorized(value, "/api/v1/spaces/client", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Work" }),
    });
    assert.equal(renamed.status, 200);
    assert.equal(((await renamed.json()) as { data: { name: string } }).data.name, "Work");

    const replaced = await authorized(value, "/api/v1/spaces/client/matchers", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        matchers: [{ kind: "repository", value: "github.com/riidii-md/eywizards" }],
      }),
    });
    assert.equal(replaced.status, 200);

    const listed = await authorized(value, "/api/v1/spaces");
    assert.equal(listed.status, 200);
    assert.equal(((await listed.json()) as { data: unknown[] }).data.length, 1);

    const repositories = await authorized(value, "/api/v1/repositories");
    assert.deepEqual(await repositories.json(), {
      data: [{
        key: "github.com/riidii-md/eywizards",
        name: "EyWizards",
        workspaceIds: ["example"],
        kind: "remote",
      }],
    });
    assert.doesNotMatch(JSON.stringify(await (await authorized(value, "/api/v1/repositories")).json()), new RegExp(value.root));

    const invalid = await authorized(value, "/api/v1/spaces/client", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Bad", extra: true }),
    });
    assert.equal(invalid.status, 422);
    assert.equal(((await invalid.json()) as { error: { code: string } }).error.code, "validation_error");

    const removed = await authorized(value, "/api/v1/spaces/client", {
      method: "DELETE",
    });
    assert.deepEqual(await removed.json(), { data: { id: "client" } });
    const missing = await authorized(value, "/api/v1/spaces/client");
    assert.equal(missing.status, 404);
    assert.equal(((await missing.json()) as { error: { code: string } }).error.code, "space_not_found");
  } finally {
    await closeFixture(value);
  }
});

test("applies Space scope uniformly and contains out-of-scope resources", async () => {
  const value = await fixture();
  try {
    value.catalog.createSpace({
      id: "empty",
      name: "Empty",
      matchers: [{ kind: "tag", value: "not-present" }],
    });
    const review = await value.catalog.createReviewRequest({
      documentId: value.document.id,
      kind: "plan-decision",
      requestMessage: "Review",
    });
    for (const path of [
      "/api/v1/documents?space=empty",
      "/api/v1/workspaces?space=empty",
      "/api/v1/projects?space=empty",
      "/api/v1/review-requests?space=empty",
    ]) {
      const response = await authorized(value, path);
      assert.equal(response.status, 200, path);
      assert.deepEqual(await response.json(), { data: [] }, path);
    }
    const sourceId = value.document.sourceLinks[0]?.id;
    assert.ok(sourceId);
    const reads = [
      `/api/v1/documents/${value.document.id}?space=empty`,
      `/api/v1/documents/${value.document.id}/render?target=web&space=empty`,
      `/api/v1/documents/${value.document.id}/export?space=empty`,
      `/d/${value.document.id}/source/${sourceId}?space=empty`,
      `/api/v1/review-requests/${review.id}?space=empty`,
    ];
    for (const path of reads) {
      const response = await authorized(value, path);
      assert.equal(response.status, 404, path);
    }
    const opened = await authorized(
      value,
      `/api/v1/documents/${value.document.id}/opened?space=empty`,
      { method: "POST" },
    );
    assert.equal(opened.status, 404);
    assert.equal(value.catalog.getDocument(value.document.id)?.status, "unread");

    const unknown = await authorized(value, "/api/v1/documents?space=missing");
    assert.equal(unknown.status, 404);
    assert.equal(((await unknown.json()) as { error: { code: string } }).error.code, "space_not_found");
    const duplicate = await authorized(value, "/api/v1/documents?space=empty&space=empty");
    assert.equal(duplicate.status, 400);
  } finally {
    await closeFixture(value);
  }
});

test("serves top-level content and Space controls with strict query state", async () => {
  const value = await fixture();
  try {
    value.catalog.createSpace({
      id: "work",
      name: "Work",
      matchers: [{ kind: "tag", value: "architecture" }],
    });
    const page = await authorized(
      value,
      "/?space=work&view=docs&actions=1",
    );
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /<a class="brand" href="\/">\s*<strong>mdmaid\.desk<\/strong>/);
    assert.match(
      html,
      /id="project-select"[^>]*type="search"[^>]*role="combobox"[^>]*aria-controls="project-options"/,
    );
    assert.match(html, /id="project-options"[^>]*role="listbox"/);
    assert.match(html, /id="project-select"[^>]*placeholder="Search projects…"/);
    assert.match(html, /id="docs-filter"[^>]*aria-pressed="true"/);
    assert.match(html, /id="change-reviews-filter"[^>]*aria-pressed="false"/);
    assert.match(html, /id="space-select"/);
    assert.match(html, /id="actions-filter"[^>]*aria-pressed="false"/);
    assert.match(
      html,
      /id="pending-decisions"[^>]*role="status"[^>]*hidden[^>]*>[^<]*waiting for decision/,
    );
    assert.match(html, /id="live-status"[^>]*role="status"[^>]*aria-live="polite"/);
    assert.ok(html.indexOf('id="pending-decisions"') < html.indexOf('id="live-status"'));
    assert.ok(html.indexOf('id="project-select"') < html.indexOf('id="space-select"'));
    assert.ok(html.indexOf('id="space-select"') < html.indexOf('id="docs-filter"'));
    assert.match(
      html,
      /class="status-filters"[^>]*>[\s\S]*id="actions-filter"[\s\S]*data-status-filter="done"/,
    );
    assert.doesNotMatch(html, /class="actions-nav"/);

    for (const path of [
      "/?view=other",
      "/?view=docs&view=docs",
      "/?actions=0",
      "/?space=work&space=work",
    ]) {
      assert.equal((await authorized(value, path)).status, 400, path);
    }
  } finally {
    await closeFixture(value);
  }
});

test("lists public document metadata without leaking filesystem paths", async () => {
  const value = await fixture();
  try {
    const response = await authorized(
      value,
      "/api/v1/documents?workspace=example&status=unread&tag=architecture",
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      data: Array<Record<string, unknown>>;
    };
    assert.equal(body.data.length, 1);
    assert.equal(body.data[0]?.id, value.document.id);
    assert.equal(body.data[0]?.status, "unread");
    assert.equal(body.data[0]?.route, `/d/${value.document.id}`);
    assert.equal(body.data[0]?.projectId, value.document.projectId);
    assert.equal(
      body.data[0]?.projectName,
      "EyWizards / DESK-4 (Visible Planning)",
    );
    assert.equal("path" in (body.data[0] ?? {}), false);
    assert.equal("sourceLinks" in (body.data[0] ?? {}), false);
    assert.equal("contentHash" in (body.data[0] ?? {}), false);
    assert.doesNotMatch(JSON.stringify(body), new RegExp(value.root));

    const workspaces = await authorized(value, "/api/v1/workspaces");
    assert.equal(workspaces.status, 200);
    assert.doesNotMatch(await workspaces.text(), new RegExp(value.root));

    const secondPath = join(value.workspace, "second.md");
    await writeFile(secondPath, "# Second\n", "utf8");
    await value.catalog.registerDocument({
      workspaceId: "example",
      taskId: "DESK-4",
      featureName: "Different wording is ignored",
      kind: "brief",
      title: "Second",
      path: secondPath,
      attention: "none",
    });
    const projects = await authorized(value, "/api/v1/projects");
    assert.deepEqual(await projects.json(), {
      data: [
        {
          id: value.document.projectId,
          name: "EyWizards / DESK-4 (Visible Planning)",
          documentCount: 2,
          route: `/p/${value.document.projectId}`,
        },
      ],
    });
  } finally {
    await closeFixture(value);
  }
});

test("hides empty projects after their last visible document is archived", async () => {
  const value = await fixture();
  const emptyRoot = join(value.root, "empty-workspace");
  await mkdir(emptyRoot);
  await value.catalog.addWorkspace({
    id: "empty",
    name: "Empty",
    root: emptyRoot,
    artifactRoots: [emptyRoot],
  });
  try {
    const before = await authorized(value, "/api/v1/workspaces");
    assert.deepEqual(await before.json(), {
      data: [
        {
          id: "example",
          name: "Example",
          documentCount: 1,
          route: "/w/example",
        },
      ],
    });

    const archived = await authorized(
      value,
      `/api/v1/documents/${value.document.id}/archive`,
      { method: "POST" },
    );
    assert.equal(archived.status, 200);
    const after = await authorized(value, "/api/v1/workspaces");
    assert.deepEqual(await after.json(), { data: [] });
    assert.deepEqual(
      value.catalog.listWorkspaces().map(({ id }) => id),
      ["empty", "example"],
    );
  } finally {
    await closeFixture(value);
  }
});

test("preserves safe embedded HTML and styles in the reader and export responses", async () => {
  const value = await fixture();
  try {
    const path = join(value.workspace, "embedded.md");
    await writeFile(path, [
      "# Embedded HTML", "",
      '<section style="display: grid; gap: 12px; position: fixed; background-image: url(https://example.com/leak)">',
      '<details open><summary>Details</summary><p style="color: #123456; text-align: center" onclick="alert(1)">Rich content <mark>highlight</mark></p></details>',
      '<table><tr><th colspan="2">Combined</th></tr><tr><td>A</td><td>B</td></tr></table>',
      '<a href="Backend/Features/AgentTurnV2.cs#L2">HTML source</a>',
      '<script>globalThis.htmlInjection = true</script><iframe src="https://example.com"></iframe>',
      '<form action="/api/v1/documents"><input autofocus onfocus="alert(1)"></form>',
      '</section>', "", '```html', '<details>Example code</details>', '```',
    ].join("\n"));
    const document = await value.catalog.registerDocument({ workspaceId: "example", path, kind: "other", title: "Embedded", attention: "none" });
    for (const route of ["render?target=web", "export"]) {
      const response = await authorized(value, `/api/v1/documents/${document.id}/${route}`);
      assert.equal(response.status, 200);
      const { data } = await response.json() as { data: { content: string } };
      assert.match(data.content, /<section style="display:grid;gap:12px">/);
      assert.match(data.content, /<details open><summary>Details<\/summary>/);
      assert.match(data.content, /style="color:#123456;text-align:center"/);
      assert.match(data.content, /<mark>highlight<\/mark>/);
      assert.match(data.content, /colspan="2"/);
      assert.match(data.content, new RegExp(`/d/${document.id}/source/source-[a-f0-9]{20}#L2`));
      assert.match(data.content, /&lt;details&gt;/);
      assert.doesNotMatch(data.content, /<script|<iframe|<form|<input|onclick|onfocus|autofocus|position:|background-image|htmlInjection/i);
    }
  } finally { await closeFixture(value); }
});

test("renders authorized Markdown for web and terminal targets", async () => {
  const value = await fixture();
  try {
    const web = await authorized(
      value,
      `/api/v1/documents/${value.document.id}/render?target=web`,
    );
    assert.equal(web.status, 200);
    const webBody = (await web.json()) as {
      data: { content: string; target: string };
    };
    assert.equal(webBody.data.target, "web");
    assert.match(webBody.data.content, /Visible plan/);
    assert.match(webBody.data.content, /class="mermaid"/);
    assert.match(
      webBody.data.content,
      new RegExp(`/d/${value.document.id}/source/source-[a-f0-9]{20}#L2`),
    );
    assert.match(webBody.data.content, /href="https:\/\/example\.com\/reference"/);
    assert.doesNotMatch(webBody.data.content, /href="Backend\/Features/);
    assert.doesNotMatch(webBody.data.content, /<script/i);
    assert.doesNotMatch(webBody.data.content, /javascript:/i);

    const terminal = await authorized(
      value,
      `/api/v1/documents/${value.document.id}/render?target=terminal&width=80&color=true&unicode=true`,
    );
    assert.equal(terminal.status, 200);
    const terminalBody = (await terminal.json()) as {
      data: { backend: string; content: string; target: string; warnings: string[] };
    };
    assert.equal(terminalBody.data.target, "terminal");
    assert.match(terminalBody.data.content, /Visible plan/);
    assert.equal(terminalBody.data.backend, "beautiful-mermaid");
    assert.ok(Array.isArray(terminalBody.data.warnings));
    assert.match(terminalBody.data.content, /\u001b\[[0-9;]*m/);
    assert.match(terminalBody.data.content, /═/);
    assert.doesNotMatch(terminalBody.data.content, /\u001b\]|\u0007|terminal-injection/);
    assert.doesNotMatch(terminalBody.data.content, /\u001b\[[0-9;]*[A-HJKSTf]/);

    const invalidPreference = await authorized(
      value,
      `/api/v1/documents/${value.document.id}/render?target=terminal&color=rainbow`,
    );
    assert.equal(invalidPreference.status, 400);
    const scrolling = await authorized(value,
      `/api/v1/documents/${value.document.id}/render?target=terminal&width=20&overflow=scroll`,
    );
    const scrollBody = await scrolling.json() as { data: { content: string; blocks: Array<{ kind: string; content: string }> } };
    assert.equal(scrolling.status, 200);
    assert.ok(scrollBody.data.blocks.some((block) => block.kind === "wide" && block.content.includes("Queue")));
    assert.equal(scrollBody.data.content, scrollBody.data.blocks.map((block) => block.content).join("\n\n"));
    const invalidOverflow = await authorized(value,
      `/api/v1/documents/${value.document.id}/render?target=terminal&overflow=invalid`,
    );
    assert.equal(invalidOverflow.status, 400);
  } finally {
    await closeFixture(value);
  }
});

test("returns a bounded native diff model for change-review documents", async () => {
  const value = await fixture();
  const documentPath = join(value.workspace, "change-review.md");
  await writeFile(documentPath, [
    "# Authentication change",
    "",
    "```diff",
    "diff --git a/src/auth.ts b/src/auth.ts",
    "--- a/src/auth.ts",
    "+++ b/src/auth.ts",
    "@@ -1 +1 @@",
    "-return token == expected;",
    "+return token === expected;",
    "```",
  ].join("\n"), "utf8");
  const document = await value.catalog.registerDocument({
    workspaceId: "example",
    kind: "change-review",
    title: "Authentication change",
    path: documentPath,
    attention: "approval",
  });
  const request = await value.catalog.createReviewRequest({
    documentId: document.id,
    kind: "change-decision",
    requestMessage: "Review this exact implementation.",
  });

  try {
    const response = await authorized(
      value,
      `/api/v1/documents/${document.id}/render?target=terminal&width=100`,
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      data: {
        changeReview: {
          schemaVersion: number;
          files: Array<{ path: string; hunks: Array<{ id: string }> }>;
          warnings: string[];
        };
      };
    };
    assert.equal(body.data.changeReview.schemaVersion, 1);
    assert.equal(body.data.changeReview.files[0]?.path, "src/auth.ts");
    assert.match(
      body.data.changeReview.files[0]?.hunks[0]?.id ?? "",
      /^hunk-[a-f0-9]{20}$/,
    );
    assert.doesNotMatch(JSON.stringify(body), new RegExp(value.root));

    const webResponse = await authorized(
      value,
      `/api/v1/documents/${document.id}/render?target=web`,
    );
    const webBody = (await webResponse.json()) as {
      data: { content: string; changeReview: { files: unknown[] } };
    };
    assert.equal(webBody.data.changeReview.files.length, 1);
    assert.match(webBody.data.content, /Authentication change/);
    assert.doesNotMatch(webBody.data.content, /diff --git|token === expected/);

    const feedback = {
      id: "feedback-33333333333333333333",
      kind: "feedback",
      path: "src/auth.ts",
      hunkId: body.data.changeReview.files[0]?.hunks[0]?.id,
      line: 1,
      endLine: 2,
      side: "new",
      message: "Use a constant-time comparison.",
    };
    const responded = await authorized(
      value,
      `/api/v1/review-requests/${request.id}/respond`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          outcome: "approved",
          message: "Approved with a non-blocking comment.",
          items: [feedback],
        }),
      },
    );
    assert.equal(responded.status, 200);
    const responseBody = (await responded.json()) as {
      data: { status: string; response: { outcome: string; items: unknown[] } };
    };
    assert.equal(responseBody.data.status, "approved");
    assert.equal(responseBody.data.response.outcome, "approved");
    assert.deepEqual(responseBody.data.response.items, [feedback]);
  } finally {
    await closeFixture(value);
  }
});

test("routes registered Markdown links to the document reader with source fallbacks", async () => {
  const value = await fixture();
  const documentPath = join(value.workspace, "plan.md");
  const targetPath = join(value.workspace, "guide.md");
  const draftPath = join(value.workspace, "draft.md");
  await writeFile(targetPath, "# Guide\n\n## Details\n\nRendered target.\n", "utf8");
  await writeFile(draftPath, "# Draft\n", "utf8");
  const target = await value.catalog.registerDocument({
    workspaceId: "example",
    kind: "brief",
    title: "Guide",
    path: targetPath,
    attention: "none",
  });
  await writeFile(
    documentPath,
    [
      "# Visible plan",
      "",
      "[guide](guide.md#details)",
      "[draft](draft.md)",
      "[local source](Backend/Features/AgentTurnV2.cs#L2)",
      "[external](https://example.com/reference)",
      "",
    ].join("\n"),
    "utf8",
  );
  const document = await value.catalog.registerDocument({
    workspaceId: "example",
    taskId: "DESK-4",
    producer: "codex",
    kind: "plan",
    title: "Visible plan",
    path: documentPath,
    attention: "review",
    tags: ["architecture"],
  });
  const draftLink = document.sourceLinks.find(({ href }) => href === "draft.md");
  const sourceLink = document.sourceLinks.find(
    ({ href }) => href === "Backend/Features/AgentTurnV2.cs#L2",
  );
  assert.ok(draftLink);
  assert.ok(sourceLink);

  try {
    const response = await authorized(
      value,
      `/api/v1/documents/${document.id}/render?target=web`,
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      data: { content: string };
    };
    assert.match(body.data.content, new RegExp(`href="/d/${target.id}#details"`));
    assert.match(
      body.data.content,
      new RegExp(`href="/d/${document.id}/source/${draftLink.id}"`),
    );
    assert.match(
      body.data.content,
      new RegExp(`href="/d/${document.id}/source/${sourceLink.id}#L2"`),
    );
    assert.match(body.data.content, /href="https:\/\/example\.com\/reference"/);
    assert.doesNotMatch(body.data.content, new RegExp(value.root));

    const renderedTarget = await authorized(
      value,
      `/api/v1/documents/${target.id}/render?target=web`,
    );
    assert.equal(renderedTarget.status, 200);
    assert.match(await renderedTarget.text(), /Rendered target/);
  } finally {
    await closeFixture(value);
  }
});

test("serves authenticated local source links without exposing filesystem paths", async () => {
  const value = await fixture();
  const sourceLink = value.document.sourceLinks[0]!;
  const route = `/d/${value.document.id}/source/${sourceLink.id}`;
  try {
    const unauthorized = await fetch(new URL(route, value.server.url));
    assert.equal(unauthorized.status, 401);

    const response = await authorized(value, `${route}?view=change-reviews&actions=1#L2`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/html/);
    const html = await response.text();
    assert.match(html, /AgentTurnV2\.cs/);
    assert.match(html, /id="L2"/);
    assert.match(html, /&lt;script&gt;alert\(&#39;no&#39;\)&lt;\/script&gt;/);
    assert.match(html, new RegExp(`/d/${value.document.id}`));
    assert.match(html, /<a class="brand" href="\/">/);
    assert.match(
      html,
      new RegExp(`/d/${value.document.id}\\?view=change-reviews(?:&amp;|&)actions=1`),
    );
    assert.doesNotMatch(html, new RegExp(value.root));

    const unknown = await authorized(
      value,
      `/d/${value.document.id}/source/source-00000000000000000000`,
    );
    assert.equal(unknown.status, 404);
    assert.deepEqual(await unknown.json(), {
      error: {
        code: "not_found",
        message: "Document source link not found",
      },
    });

    await rm(join(value.workspace, "Backend", "Features", "AgentTurnV2.cs"));
    const missing = await authorized(value, route);
    assert.equal(missing.status, 410);
    assert.deepEqual(await missing.json(), {
      error: {
        code: "linked_source_missing",
        message: "Linked source is missing",
      },
    });
  } finally {
    await closeFixture(value);
  }
});

test("renders and serves authenticated workspace-local SVG media", async () => {
  const value = await fixture();
  const documentPath = join(value.workspace, "explanation.md");
  const mediaPath = join(value.workspace, "change-flow.svg");
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10">',
    "<style>circle{fill:#3fb950}</style>",
    '<circle r="2"><animateMotion path="M2 5 L18 5" dur="1s" repeatCount="indefinite"/></circle>',
    "</svg>",
    "",
  ].join("\n");
  await writeFile(mediaPath, svg, "utf8");
  await writeFile(
    documentPath,
    "# Change explanation\n\n![Animated request flow](change-flow.svg)\n",
    "utf8",
  );
  const document = await value.catalog.registerDocument({
    workspaceId: "example",
    kind: "showcase",
    title: "Change explanation",
    path: documentPath,
    attention: "review",
  });
  const media = document.sourceLinks.find(({ href }) => href === "change-flow.svg");
  assert.ok(media);
  const route = `/d/${document.id}/media/${media.id}`;

  try {
    const rendered = await authorized(
      value,
      `/api/v1/documents/${document.id}/render?target=web`,
    );
    assert.equal(rendered.status, 200);
    const body = (await rendered.json()) as { data: { content: string } };
    assert.match(
      body.data.content,
      new RegExp(`<img src="${route}" alt="Animated request flow"`),
    );
    assert.doesNotMatch(body.data.content, /src="change-flow\.svg"/);
    assert.doesNotMatch(body.data.content, new RegExp(value.root));

    const unauthorized = await fetch(new URL(route, value.server.url));
    assert.equal(unauthorized.status, 401);

    const response = await authorized(value, route);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/svg+xml");
    const mediaPolicy = response.headers.get("content-security-policy") ?? "";
    assert.match(mediaPolicy, /sandbox/);
    assert.match(mediaPolicy, /default-src 'none'/);
    assert.match(mediaPolicy, /script-src 'none'/);
    assert.match(mediaPolicy, /style-src 'unsafe-inline'/);
    assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin");
    assert.equal(await response.text(), svg);
  } finally {
    await closeFixture(value);
  }
});

test("serves referenced Excalidraw scenes through authorized document media", async () => {
  const value = await fixture();
  try {
    const path = join(value.workspace, "reference.md");
    const asset = join(value.workspace, "flow.excalidraw");
    const scene = JSON.stringify({ type: "excalidraw", version: 2, elements: [] });
    await writeFile(asset, scene);
    await writeFile(path, "# Referenced scene\n\n![Request flow](flow.excalidraw)\n");
    const document = await value.catalog.registerDocument({ workspaceId: "example", path, kind: "other", title: "Referenced", attention: "none" });
    const media = document.sourceLinks.find(({ href }) => href === "flow.excalidraw")!;
    const route = `/d/${document.id}/media/${media.id}`;
    assert.equal((await fetch(new URL(route, value.server.url))).status, 401);
    for (const action of ["render?target=web", "export"]) {
      const response = await authorized(value, `/api/v1/documents/${document.id}/${action}`);
      const { data } = await response.json() as { data: { content: string } };
      assert.match(data.content, /class="excalidraw-source"/);
      assert.ok(data.content.includes(`data-excalidraw-src="${route}"`));
      assert.match(data.content, /aria-label="Request flow"/);
      assert.doesNotMatch(data.content, /<img|flow\.excalidraw/);
    }
    const response = await authorized(value, route);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/vnd.excalidraw+json");
    assert.equal(await response.text(), scene);
    await writeFile(asset, '{"type":"excalidraw","elements":"bad"}');
    assert.equal((await authorized(value, route)).status, 410);
    await rm(asset);
    assert.equal((await authorized(value, route)).status, 410);
  } finally { await closeFixture(value); }
});

test("refuses non-image files through document media routes", async () => {
  const value = await fixture();
  const sourceLink = value.document.sourceLinks[0]!;
  try {
    const response = await authorized(
      value,
      `/d/${value.document.id}/media/${sourceLink.id}`,
    );
    assert.equal(response.status, 410);
    assert.deepEqual(await response.json(), {
      error: {
        code: "linked_source_unavailable",
        message: "Linked source is unavailable",
      },
    });
  } finally {
    await closeFixture(value);
  }
});

test("serves authorized raster pictures and rejects mismatched image contents", async () => {
  const value = await fixture();
  try {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");
    const cases = [
      { name: "picture.png", type: "image/png", data: png },
      { name: "picture.jpg", type: "image/jpeg", data: Buffer.from([0xff, 0xd8, 0xff, 0xe0]) },
      { name: "picture.gif", type: "image/gif", data: Buffer.from("GIF89a") },
      { name: "picture.webp", type: "image/webp", data: Buffer.from("RIFF0000WEBP") },
      { name: "invalid.png", type: undefined, data: Buffer.from("<html>not a picture</html>") },
    ];
    for (const item of cases) {
      await writeFile(join(value.workspace, item.name), item.data);
    }
    const path = join(value.workspace, "pictures.md");
    await writeFile(path, cases.map(({ name }) => `![picture](${name})`).join("\n"));
    const document = await value.catalog.registerDocument({ workspaceId: "example", path, kind: "other", title: "Pictures", attention: "none" });
    for (const item of cases) {
      const source = document.sourceLinks.find(({ href }) => href === item.name)!;
      const response = await authorized(value, `/d/${document.id}/media/${source.id}`);
      assert.equal(response.status, item.type ? 200 : 410);
      if (item.type) {
        assert.equal(response.headers.get("content-type"), item.type);
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), item.data);
      }
    }
  } finally {
    await closeFixture(value);
  }
});

test("exports the complete sanitized document without changing reading or review state", async () => {
  const value = await fixture();
  try {
    const path = join(value.workspace, "export.md");
    await writeFile(path, [
      "# Whole document", "", '<script>alert("no")</script>', "",
      "```mermaid", "graph LR", "A --> B", "```", "",
      ...["first.ts", "second.ts"].flatMap((name) => [
        "```diff", `diff --git a/${name} b/${name}`, `--- a/${name}`, `+++ b/${name}`,
        "@@ -1 +1 @@", "-old", "+new", "```", "",
      ]),
    ].join("\n"));
    const document = await value.catalog.registerDocument({ workspaceId: "example", path, kind: "change-review", title: "Whole document", attention: "review" });
    const review = await value.catalog.createReviewRequest({ documentId: document.id, kind: "change-decision", requestMessage: "Review the complete change." });
    const route = `/api/v1/documents/${document.id}/export`;
    assert.equal((await fetch(new URL(route, value.server.url))).status, 401);
    const response = await authorized(value, route);
    assert.equal(response.status, 200);
    const body = await response.json() as { data: { document: Record<string, unknown>; content: string } };
    assert.match(body.data.content, /Whole document/);
    assert.match(body.data.content, /first\.ts/);
    assert.match(body.data.content, /second\.ts/);
    assert.match(body.data.content, /class="mermaid"/);
    assert.doesNotMatch(body.data.content, /<script|alert\("no"\)/);
    assert.equal("path" in body.data.document, false);
    assert.equal(value.catalog.getDocument(document.id)?.status, "unread");
    assert.equal(value.catalog.getReviewRequest(review.id)?.status, "pending");
    await rm(path);
    assert.equal((await authorized(value, route)).status, 410);
    assert.equal((await authorized(value, "/api/v1/documents/doc-00000000000000000000/export")).status, 404);
  } finally {
    await closeFixture(value);
  }
});

test("refuses malformed files carrying an SVG extension", async () => {
  const value = await fixture();
  const documentPath = join(value.workspace, "malformed-media.md");
  const mediaPath = join(value.workspace, "not-really.svg");
  await writeFile(mediaPath, "<html><script>alert(1)</script></html>\n", "utf8");
  await writeFile(documentPath, "![Malformed](not-really.svg)\n", "utf8");
  const document = await value.catalog.registerDocument({
    workspaceId: "example",
    kind: "showcase",
    title: "Malformed media",
    path: documentPath,
    attention: "review",
  });
  const media = document.sourceLinks.find(({ href }) => href === "not-really.svg");
  assert.ok(media);

  try {
    const response = await authorized(
      value,
      `/d/${document.id}/media/${media.id}`,
    );
    assert.equal(response.status, 410);
    assert.deepEqual(await response.json(), {
      error: {
        code: "linked_source_unavailable",
        message: "Linked source is unavailable",
      },
    });
  } finally {
    await closeFixture(value);
  }
});

test("reports missing sources safely while keeping their records archivable", async () => {
  const value = await fixture();
  await rm(join(value.workspace, "plan.md"));
  try {
    const render = await authorized(
      value,
      `/api/v1/documents/${value.document.id}/render?target=web`,
    );
    assert.equal(render.status, 410);
    assert.deepEqual(await render.json(), {
      error: {
        code: "source_missing",
        message: "Document source is missing",
      },
    });

    const missing = value.catalog.getDocument(value.document.id);
    assert.equal(typeof missing?.missingAt, "string");

    const archived = await authorized(
      value,
      `/api/v1/documents/${value.document.id}/archive`,
      { method: "POST" },
    );
    assert.equal(archived.status, 200);
    const archivedBody = (await archived.json()) as {
      data: { archivedAt: string | null; missingAt: string | null };
    };
    assert.equal(typeof archivedBody.data.archivedAt, "string");
    assert.equal(typeof archivedBody.data.missingAt, "string");
    assert.doesNotMatch(JSON.stringify(archivedBody), new RegExp(value.root));
  } finally {
    await closeFixture(value);
  }
});

test("shares reading lifecycle mutations through the API", async () => {
  const value = await fixture();
  try {
    const opened = await authorized(
      value,
      `/api/v1/documents/${value.document.id}/opened`,
      { method: "POST" },
    );
    assert.equal(opened.status, 200);
    assert.equal(((await opened.json()) as { data: Document }).data.status, "reading");

    const read = await authorized(
      value,
      `/api/v1/documents/${value.document.id}/read`,
      { method: "POST" },
    );
    assert.equal(read.status, 200);
    assert.equal(((await read.json()) as { data: Document }).data.status, "done");

    const unread = await authorized(
      value,
      `/api/v1/documents/${value.document.id}/unread`,
      { method: "POST" },
    );
    assert.equal(unread.status, 200);
    assert.equal(((await unread.json()) as { data: Document }).data.status, "unread");

    const tags = await authorized(
      value,
      `/api/v1/documents/${value.document.id}/tags`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tags: ["updated", "review"] }),
      },
    );
    assert.equal(tags.status, 200);
    assert.deepEqual(
      ((await tags.json()) as { data: Document }).data.tags,
      ["review", "updated"],
    );
  } finally {
    await closeFixture(value);
  }
});

test("archives, restores, and purges validated document batches", async () => {
  const value = await fixture();
  const secondPath = join(value.workspace, "second.md");
  await writeFile(secondPath, "# Second\n", "utf8");
  const second = await value.catalog.registerDocument({
    workspaceId: "example",
    kind: "review",
    title: "Second",
    path: secondPath,
    attention: "none",
  });
  const ids = [value.document.id, second.id];
  try {
    const archived = await authorized(value, "/api/v1/documents/bulk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "archive", ids }),
    });
    assert.equal(archived.status, 200);
    assert.deepEqual(
      ((await archived.json()) as { data: { documents: Document[] } })
        .data.documents.map(({ id }) => id),
      ids,
    );

    const restored = await authorized(value, "/api/v1/documents/bulk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "restore", ids }),
    });
    assert.equal(restored.status, 200);
    assert.equal(
      ((await restored.json()) as { data: { documents: Document[] } })
        .data.documents.every(({ archivedAt }) => archivedAt === null),
      true,
    );

    const malformed = await authorized(value, "/api/v1/documents/bulk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "purge", ids: [second.id, second.id] }),
    });
    assert.equal(malformed.status, 422);

    const purged = await authorized(
      value,
      `/api/v1/documents/${value.document.id}/purge`,
      { method: "POST" },
    );
    assert.equal(purged.status, 200);
    assert.deepEqual(await purged.json(), {
      data: { purgedId: value.document.id },
    });
    assert.equal(value.catalog.getDocument(value.document.id), undefined);
    assert.match(await readFile(join(value.workspace, "plan.md"), "utf8"), /Visible plan/);
  } finally {
    await closeFixture(value);
  }
});

test("creates and resolves authenticated review requests without exposing hashes", async () => {
  const value = await fixture();
  try {
    const unauthenticated = await fetch(
      new URL("/api/v1/review-requests", value.server.url),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          documentId: value.document.id,
          kind: "plan-decision",
          requestMessage: "Review the rollback path.",
        }),
      },
    );
    assert.equal(unauthenticated.status, 401);

    const unsafe = await authorized(value, "/api/v1/review-requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        documentId: value.document.id,
        kind: "plan-decision",
        requestMessage: "unsafe\u0000message",
        callback: "file:///tmp/run-me",
      }),
    });
    assert.equal(unsafe.status, 422);

    const unsafeMessage = await authorized(
      value,
      "/api/v1/review-requests",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          documentId: value.document.id,
          kind: "plan-decision",
          requestMessage: "unsafe\u0000message",
        }),
      },
    );
    assert.equal(unsafeMessage.status, 422);

    const created = await authorized(value, "/api/v1/review-requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        documentId: value.document.id,
        documentRevision: value.document.revision,
        kind: "plan-decision",
        requestMessage: "Review the rollback path.",
      }),
    });
    assert.equal(created.status, 201);
    const createdBody = (await created.json()) as {
      data: Record<string, unknown>;
    };
    const requestId = String(createdBody.data.id);
    assert.match(requestId, /^review-[a-f0-9]{20}$/);
    assert.equal(createdBody.data.status, "pending");
    assert.equal(createdBody.data.requestMessage, "Review the rollback path.");
    assert.equal("documentContentHash" in createdBody.data, false);
    assert.equal("contentHash" in createdBody.data, false);

    const listed = await authorized(
      value,
      `/api/v1/review-requests?document=${value.document.id}&status=pending`,
    );
    assert.equal(listed.status, 200);
    assert.equal(
      ((await listed.json()) as { data: unknown[] }).data.length,
      1,
    );

    const invalid = await authorized(
      value,
      `/api/v1/review-requests/${requestId}/respond`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          outcome: "changes_requested",
          message: "",
        }),
      },
    );
    assert.equal(invalid.status, 422);

    const responded = await authorized(
      value,
      `/api/v1/review-requests/${requestId}/respond`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          outcome: "changes_requested",
          message: "Restore the old schema in rollback.",
        }),
      },
    );
    assert.equal(responded.status, 200);
    const responseBody = (await responded.json()) as {
      data: {
        status: string;
        response: { outcome: string; message: string; createdAt: string };
      };
    };
    assert.equal(responseBody.data.status, "changes_requested");
    assert.equal(responseBody.data.response.outcome, "changes_requested");
    assert.equal(
      responseBody.data.response.message,
      "Restore the old schema in rollback.",
    );
    assert.ok(!Number.isNaN(Date.parse(responseBody.data.response.createdAt)));

    const conflict = await authorized(
      value,
      `/api/v1/review-requests/${requestId}/respond`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ outcome: "approved", message: "" }),
      },
    );
    assert.equal(conflict.status, 409);
  } finally {
    await closeFixture(value);
  }
});

test("registers documents through validated producer-neutral input", async () => {
  const value = await fixture();
  try {
    const documentPath = join(value.workspace, "review.md");
    await writeFile(documentPath, "# Review\n", "utf8");
    const response = await authorized(value, "/api/v1/documents", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: "example",
        producer: "hermes",
        kind: "review",
        title: "Review",
        path: documentPath,
        attention: "none",
        tags: ["agent"],
      }),
    });
    assert.equal(response.status, 201);
    assert.match(response.headers.get("location") ?? "", /^\/api\/v1\/documents\/doc-/);
    const body = (await response.json()) as { data: Record<string, unknown> };
    assert.equal(body.data.producer, "hermes");
    assert.equal("path" in body.data, false);

    const invalid = await authorized(value, "/api/v1/documents", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "example" }),
    });
    assert.equal(invalid.status, 422);
    assert.deepEqual(await invalid.json(), {
      error: {
        code: "validation_error",
        message: "Invalid document registration",
      },
    });

    const rejected = await authorized(value, "/api/v1/documents", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: "example",
        kind: "review",
        title: "Not Markdown",
        path: join(value.workspace, "review.txt"),
        attention: "none",
      }),
    });
    assert.equal(rejected.status, 422);
    assert.deepEqual(await rejected.json(), {
      error: {
        code: "validation_error",
        message: "only Markdown files can be registered",
      },
    });
  } finally {
    await closeFixture(value);
  }
});

test("returns an actionable Mermaid diagnostic to document producers", async () => {
  const value = await fixture();
  try {
    const documentPath = join(value.workspace, "broken-diagram.md");
    await writeFile(documentPath, [
      "# Broken",
      "```mermaid",
      "stateDiagram-v2",
      "  [*] -->",
      "```",
      "",
      "```mermaid",
      "flowchart LR",
      "  Valid --> Diagram",
      "```",
      "",
      "```mermaid",
      "stateDiagram-v2",
      "  Ready -->",
      "```",
    ].join("\n"), "utf8");

    const response = await authorized(value, "/api/v1/documents", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: "example",
        kind: "review",
        title: "Broken",
        path: documentPath,
        attention: "review",
      }),
    });
    assert.equal(response.status, 422);
    const body = (await response.json()) as {
      error: {
        code: string;
        message: string;
        validation: {
          kind: string;
          valid: boolean;
          diagramCount: number;
          issues: Array<{ block: number; line: number; message: string }>;
        };
      };
    };
    assert.equal(body.error.code, "invalid_mermaid");
    assert.match(body.error.message, /Mermaid diagram 1.*line 2.*parse error/is);
    assert.equal(body.error.validation.kind, "mermaid");
    assert.equal(body.error.validation.valid, false);
    assert.equal(body.error.validation.diagramCount, 3);
    assert.deepEqual(
      body.error.validation.issues.map(({ block, line }) => ({ block, line })),
      [
        { block: 1, line: 2 },
        { block: 3, line: 12 },
      ],
    );
    assert.ok(
      body.error.validation.issues.every(({ message }) =>
        /parse error/i.test(message)
      ),
    );
  } finally {
    await closeFixture(value);
  }
});

test("imports outside documents without leaking source or managed paths", async () => {
  const value = await fixture();
  try {
    const outsidePath = join(value.root, "outside-agent-output.md");
    await writeFile(outsidePath, "# Imported through API\n", "utf8");
    const response = await authorized(value, "/api/v1/imports", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: "example",
        producer: "codex",
        kind: "brief",
        title: "Imported through API",
        path: outsidePath,
        attention: "review",
      }),
    });

    assert.equal(response.status, 201);
    assert.match(response.headers.get("location") ?? "", /^\/api\/v1\/documents\/doc-/);
    const body = (await response.json()) as { data: Record<string, unknown> };
    assert.equal(body.data.storage, "managed");
    assert.equal("path" in body.data, false);
    assert.equal("sourcePath" in body.data, false);
    assert.doesNotMatch(JSON.stringify(body), new RegExp(value.root));

    await rm(outsidePath);
    const rendered = await authorized(
      value,
      `/api/v1/documents/${String(body.data.id)}/render?target=web`,
    );
    assert.equal(rendered.status, 200);
    assert.match(await rendered.text(), /Imported through API/);

    const invalid = await authorized(value, "/api/v1/imports", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "example" }),
    });
    assert.equal(invalid.status, 422);
    assert.deepEqual(await invalid.json(), {
      error: {
        code: "validation_error",
        message: "Invalid document import",
      },
    });

    const rejected = await authorized(value, "/api/v1/imports", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: "example",
        kind: "brief",
        title: "Not Markdown",
        path: join(value.root, "outside.txt"),
        attention: "none",
      }),
    });
    assert.equal(rejected.status, 422);
    assert.deepEqual(await rejected.json(), {
      error: {
        code: "validation_error",
        message: "only Markdown files can be imported",
      },
    });
  } finally {
    await closeFixture(value);
  }
});

test("adds workspaces through validated producer-neutral input", async () => {
  const root = await mkdtemp(join(tmpdir(), "mdmaid-desk-server-workspace-"));
  const workspace = join(root, "workspace");
  await mkdir(workspace);
  const catalog = await Catalog.open(join(root, "catalog.sqlite3"), {
    legacyStatePath: false,
  });
  const server = await startDeskServer({
    catalog,
    host: "127.0.0.1",
    port: 0,
    token: "workspace-token",
  });
  const value = { catalog, root, server, workspace } as ServerFixture;
  try {
    const response = await authorized(value, "/api/v1/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "created",
        name: "Created",
        root: workspace,
        artifactRoots: [workspace],
      }),
    });
    assert.equal(response.status, 201);
    assert.equal(response.headers.get("location"), "/api/v1/workspaces/created");
    assert.deepEqual(await response.json(), {
      data: {
        id: "created",
        name: "Created",
        documentCount: 0,
        route: "/w/created",
      },
    });

    const conflict = await authorized(value, "/api/v1/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "task-derived",
        name: "Task derived",
        root: workspace,
        artifactRoots: [workspace],
      }),
    });
    assert.equal(conflict.status, 409);
    assert.deepEqual(await conflict.json(), {
      error: {
        code: "workspace_conflict",
        message:
          "workspace root is already registered as created; reconcile it before using task-derived",
      },
    });

    const invalidReconciliation = await authorized(
      value,
      "/api/v1/workspaces/created/reconcile",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          targetWorkspaceId: "task-derived",
          apply: "yes",
        }),
      },
    );
    assert.equal(invalidReconciliation.status, 422);
    assert.deepEqual(await invalidReconciliation.json(), {
      error: {
        code: "validation_error",
        message: "Invalid workspace reconciliation",
      },
    });

    const invalid = await authorized(value, "/api/v1/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "created", root: workspace }),
    });
    assert.equal(invalid.status, 422);
    assert.deepEqual(await invalid.json(), {
      error: {
        code: "validation_error",
        message: "Invalid workspace registration",
      },
    });
  } finally {
    await server.close();
    catalog.close();
  }
});

test("bootstraps a browser cookie and serves secure workspace routes", async () => {
  const value = await fixture();
  try {
    const bootstrap = await fetch(
      new URL("/?token=test-token", value.server.url),
      { redirect: "manual" },
    );
    assert.equal(bootstrap.status, 303);
    assert.equal(bootstrap.headers.get("location"), "/");
    const cookie = bootstrap.headers.get("set-cookie") ?? "";
    assert.match(cookie, /mdmaid_desk_session_[a-f0-9]{24}=/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.match(cookie, /Max-Age=31536000/);
    assert.doesNotMatch(cookie, /Secure/);

    const anotherBrowser = await fetch(
      new URL("/?token=test-token", value.server.url),
      { redirect: "manual" },
    );
    assert.equal(anotherBrowser.status, 303);

    const page = await fetch(new URL("/", value.server.url), {
      headers: { cookie: cookie.split(";")[0] ?? "" },
    });
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-security-policy") ?? "", /default-src 'self'/);
    assert.equal(page.headers.get("x-content-type-options"), "nosniff");
    const pageContent = await page.text();
    assert.match(pageContent, /mdmaid\.desk/);
    assert.match(pageContent, /id="actions-filter"/);
    assert.match(pageContent, /id="change-reviews-filter"/);
    assert.match(pageContent, /id="change-review-viewer"/);
    assert.match(pageContent, /id="change-file-list"/);
    assert.match(pageContent, /id="change-layout"/);
    assert.doesNotMatch(pageContent, /id="change-hunk-previous"/);
    assert.doesNotMatch(pageContent, /id="change-hunk-next"/);
    assert.match(pageContent, /id="change-view-document"/);
    assert.match(pageContent, /id="copy-link"/);
    assert.match(pageContent, /id="review-panel"/);
    assert.match(pageContent, /id="review-feedback-section"/);
    assert.match(pageContent, /id="review-feedback-message"/);
    assert.match(pageContent, /id="feedback-panel"/);
    assert.match(pageContent, /id="feedback-general-message"/);
    assert.match(pageContent, /id="document-feedback-add-selection"/);
    assert.match(pageContent, /id="review-response"/);
    assert.doesNotMatch(pageContent, /<textarea\b[^>]*\bmaxlength\s*=/i);
    assert.match(pageContent, /id="review-approve"/);
    assert.match(pageContent, /id="review-changes"/);
    assert.match(pageContent, /id="review-reject"/);
    assert.match(pageContent, /id="review-supersede"/);
    assert.ok(
      pageContent.indexOf('id="reader-content"') <
        pageContent.indexOf('id="review-panel"'),
      "the human decision panel should follow the document content",
    );

    const route = await fetch(
      new URL(`/d/${value.document.id}`, value.server.url),
      { headers: { cookie: cookie.split(";")[0] ?? "" } },
    );
    assert.equal(route.status, 200);
    assert.match(await route.text(), new RegExp(value.document.id));
  } finally {
    await closeFixture(value);
  }
});

test("isolates browser cookies for daemons sharing one localhost hostname", async () => {
  const first = await fixture({ token: "first-daemon-token" });
  const second = await fixture({ token: "second-daemon-token" });
  try {
    const firstBootstrap = await fetch(
      new URL("/?token=first-daemon-token", first.server.url),
      { redirect: "manual" },
    );
    const secondBootstrap = await fetch(
      new URL("/?token=second-daemon-token", second.server.url),
      { redirect: "manual" },
    );
    const firstCookie =
      (firstBootstrap.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const secondCookie =
      (secondBootstrap.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const firstCookieName = firstCookie.split("=", 1)[0];
    const secondCookieName = secondCookie.split("=", 1)[0];

    assert.equal(firstBootstrap.status, 303);
    assert.equal(secondBootstrap.status, 303);
    assert.match(firstCookieName ?? "", /^mdmaid_desk_session_[a-f0-9]{24}$/);
    assert.match(secondCookieName ?? "", /^mdmaid_desk_session_[a-f0-9]{24}$/);
    assert.notEqual(firstCookieName, secondCookieName);
    assert.doesNotMatch(firstCookieName ?? "", /first-daemon-token/);

    const crossedCookie = await fetch(
      new URL("/api/v1/documents", first.server.url),
      { headers: { cookie: secondCookie } },
    );
    assert.equal(crossedCookie.status, 401);

    const browserCookies = `${firstCookie}; ${secondCookie}`;
    const firstDocuments = await fetch(
      new URL("/api/v1/documents", first.server.url),
      { headers: { cookie: browserCookies } },
    );
    const secondDocuments = await fetch(
      new URL("/api/v1/documents", second.server.url),
      { headers: { cookie: browserCookies } },
    );
    assert.equal(firstDocuments.status, 200);
    assert.equal(secondDocuments.status, 200);
  } finally {
    await closeFixture(first);
    await closeFixture(second);
  }
});

test("keeps a browser cookie valid when a daemon restarts with its token", async () => {
  const value = await fixture({ token: "stable-restart-token" });
  let server: RunningDeskServer | undefined = value.server;
  try {
    const bootstrap = await fetch(
      new URL("/?token=stable-restart-token", server.url),
      { redirect: "manual" },
    );
    const cookie =
      (bootstrap.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    assert.equal(bootstrap.status, 303);
    assert.match(cookie, /^mdmaid_desk_session_[a-f0-9]{24}=/);

    await server.close();
    server = undefined;
    server = await startDeskServer({
      catalog: value.catalog,
      host: "127.0.0.1",
      port: 0,
      token: "stable-restart-token",
    });

    const documents = await fetch(new URL("/api/v1/documents", server.url), {
      headers: { cookie },
    });
    assert.equal(documents.status, 200);
  } finally {
    await server?.close();
    value.catalog.close();
  }
});

test("accepts the legacy browser cookie during upgrade", async () => {
  const value = await fixture();
  try {
    const documents = await fetch(
      new URL("/api/v1/documents", value.server.url),
      { headers: { cookie: "mdmaid_desk_session=test-token" } },
    );
    assert.equal(documents.status, 200);
  } finally {
    await closeFixture(value);
  }
});

test("uses the configured localhost HTTPS origin for browser security", async () => {
  const value = await fixture({
    publicUrl: "https://mdmaid.desk.localhost",
  });
  try {
    assert.equal(
      value.server.webUrl,
      "https://mdmaid.desk.localhost/?token=test-token",
    );

    const bootstrap = await fetch(
      new URL("/?token=test-token", value.server.url),
      { redirect: "manual" },
    );
    const cookie = bootstrap.headers.get("set-cookie") ?? "";
    assert.equal(bootstrap.status, 303);
    assert.match(cookie, /Secure/);
    assert.equal(
      bootstrap.headers.get("strict-transport-security"),
      "max-age=31536000",
    );

    const accepted = await fetch(
      new URL(`/api/v1/documents/${value.document.id}/read`, value.server.url),
      {
        method: "POST",
        headers: {
          cookie: cookie.split(";")[0] ?? "",
          origin: "https://mdmaid.desk.localhost",
        },
      },
    );
    assert.equal(accepted.status, 200);

    const rejected = await fetch(
      new URL(`/api/v1/documents/${value.document.id}/unread`, value.server.url),
      {
        method: "POST",
        headers: {
          cookie: cookie.split(";")[0] ?? "",
          origin: value.server.url,
        },
      },
    );
    assert.equal(rejected.status, 403);
  } finally {
    await closeFixture(value);
  }
});

test("uses a direct localhost HTTP origin without certificate-only headers", async () => {
  const value = await fixture({
    publicUrl: "http://mdmaid.desk.localhost:43127",
  });
  try {
    assert.equal(
      value.server.webUrl,
      "http://mdmaid.desk.localhost:43127/?token=test-token",
    );

    const bootstrap = await fetch(
      new URL("/?token=test-token", value.server.url),
      { redirect: "manual" },
    );
    const cookie = bootstrap.headers.get("set-cookie") ?? "";
    assert.equal(bootstrap.status, 303);
    assert.doesNotMatch(cookie, /Secure/);
    assert.equal(bootstrap.headers.get("strict-transport-security"), null);

    const accepted = await fetch(
      new URL(`/api/v1/documents/${value.document.id}/read`, value.server.url),
      {
        method: "POST",
        headers: {
          cookie: cookie.split(";")[0] ?? "",
          origin: "http://mdmaid.desk.localhost:43127",
        },
      },
    );
    assert.equal(accepted.status, 200);
  } finally {
    await closeFixture(value);
  }
});

test("rejects unsafe public web origins", async () => {
  const value = await fixture();
  try {
    for (const publicUrl of [
      "ftp://mdmaid.desk.localhost",
      "https://example.com",
      "https://mdmaid.desk.localhost/path",
      "https://user:password@mdmaid.desk.localhost",
    ]) {
      await assert.rejects(
        startDeskServer({
          catalog: value.catalog,
          publicUrl,
          token: "another-test-token",
        }),
        /public URL must be an HTTP or HTTPS \.localhost origin/,
      );
    }
  } finally {
    await closeFixture(value);
  }
});

test("rejects cross-origin cookie mutations and oversized JSON", async () => {
  const value = await fixture();
  try {
    const crossOrigin = await fetch(
      new URL(`/api/v1/documents/${value.document.id}/read`, value.server.url),
      {
        method: "POST",
        headers: {
          cookie: "mdmaid_desk_session=test-token",
          origin: "https://example.com",
        },
      },
    );
    assert.equal(crossOrigin.status, 403);

    const oversized = await authorized(value, "/api/v1/documents", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ padding: "x".repeat(70_000) }),
    });
    assert.equal(oversized.status, 413);
  } finally {
    await closeFixture(value);
  }
});

test("serves the browser workspace and local visual assets", async () => {
  const value = await fixture();
  try {
    const bootstrap = await fetch(
      new URL("/?token=test-token", value.server.url),
      { redirect: "manual" },
    );
    const cookie = (bootstrap.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const headers = { cookie };

    const page = await fetch(new URL("/", value.server.url), { headers });
    const html = await page.text();
    assert.match(html, /<title>mdmaid\.desk<\/title>/);
    assert.match(html, /<link rel="icon" href="\/assets\/favicon\.svg"/);
    assert.match(html, /data-testid="project-select"/);
    assert.match(html, /data-testid="document-queue"/);
    assert.match(html, /aria-label="Group documents"/);
    assert.match(html, /data-grouping="project"[^>]*>projects<\/button>/);
    assert.match(html, /data-grouping="tag"[^>]*>tags<\/button>/);
    assert.match(html, /data-grouping="all"[^>]*>all in order<\/button>/);
    assert.match(html, /data-testid="document-reader"/);
    assert.match(html, /data-testid="reader-toc"/);
    assert.match(html, /data-testid="queue-error"/);
    assert.match(html, /id="print"[^>]*>print<\/button>/);
    assert.match(html, /id="export-pdf"[^>]*>save PDF<\/button>/);
    assert.match(html, /id="export-html"[^>]*>download HTML<\/button>/);
    assert.match(html, /id="export-status"[^>]*role="status"/);
    assert.match(html, /\/assets\/app\.css/);
    assert.match(html, /\/assets\/app\.js/);
    assert.match(html, /\/assets\/mermaid\.min\.js/);

    const workspacePage = await fetch(new URL("/w/example", value.server.url), {
      headers,
    });
    assert.equal(workspacePage.status, 200);
    const workspaceHtml = await workspacePage.text();
    assert.match(workspaceHtml, /data-workspace-id="example"/);
    assert.match(workspaceHtml, /<title>mdmaid\.desk<\/title>/);

    const projectPage = await fetch(
      new URL(`/p/${value.document.projectId}`, value.server.url),
      { headers },
    );
    assert.equal(projectPage.status, 200);
    assert.match(
      await projectPage.text(),
      new RegExp(`data-project-id="${value.document.projectId}"`),
    );

    const css = await fetch(new URL("/assets/app.css", value.server.url), {
      headers,
    });
    assert.equal(css.status, 200);
    assert.match(css.headers.get("content-type") ?? "", /text\/css/);
    const cssText = await css.text();
    assert.match(cssText, /Departure Mono/);
    assert.match(
      cssText,
      /\.reader\s*\{[^}]*width:\s*100%;/,
    );
    assert.doesNotMatch(cssText, /\.reader\s*\{[^}]*max-width:\s*\d/);
    assert.match(cssText, /\.reader-toc/);
    assert.match(cssText, /\.syntax-keyword/);
    assert.match(cssText, /\.diff-line-feedback-marker/);
    assert.match(cssText, /--syntax-string:/);
    assert.match(cssText, /@media print/);

    const app = await fetch(new URL("/assets/app.js", value.server.url), {
      headers,
    });
    assert.equal(app.status, 200);
    assert.match(app.headers.get("content-type") ?? "", /javascript/);
    const appText = await app.text();
    assert.match(appText, /mdmaid\.desk web client/);
    assert.match(appText, /document-export\.js/);

    const exportModule = await fetch(new URL("/assets/document-export.js", value.server.url), { headers });
    assert.equal(exportModule.status, 200);
    assert.match(exportModule.headers.get("content-type") ?? "", /javascript/);
    assert.match(
      appText,
      /Line feedback: click \+ beside a line; Shift-click another same-side line for a range\./,
    );
    assert.match(appText, /mdmaid-desk-review-draft:/);
    assert.match(appText, /update feedback/);
    assert.match(appText, /requestDocumentPrint\(window\)/);

    const mermaid = await fetch(
      new URL("/assets/mermaid.min.js", value.server.url),
      { headers },
    );
    assert.equal(mermaid.status, 200);
    assert.match(mermaid.headers.get("content-type") ?? "", /javascript/);

    const font = await fetch(
      new URL("/assets/departure-mono.woff2", value.server.url),
      { headers },
    );
    assert.equal(font.status, 200);
    assert.equal(font.headers.get("content-type"), "font/woff2");
    assert.ok((await font.arrayBuffer()).byteLength > 1_000);
  } finally {
    await closeFixture(value);
  }
});

test("names document tabs by their catalog title and keeps the service favicon", async () => {
  const value = await fixture();
  try {
    const response = await authorized(value, `/d/${value.document.id}`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<title>Visible plan<\/title>/);
    assert.match(html, /<link rel="icon" href="\/assets\/favicon\.svg"/);

    const favicon = await authorized(value, "/assets/favicon.svg");
    assert.equal(favicon.status, 200);
    assert.match(favicon.headers.get("content-type") ?? "", /image\/svg\+xml/);
    assert.match(await favicon.text(), /<svg\b/);
  } finally {
    await closeFixture(value);
  }
});

test("keeps document tab titles within the selected Space", async () => {
  const value = await fixture();
  try {
    value.catalog.createSpace({
      id: "other",
      name: "Other",
      matchers: [{ kind: "tag", value: "other" }],
    });
    const response = await authorized(value, `/d/${value.document.id}?space=other`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<title>mdmaid\.desk<\/title>/);
  } finally {
    await closeFixture(value);
  }
});

test("escapes document tab titles and falls back for unknown documents", async () => {
  const value = await fixture();
  try {
    await value.catalog.registerDocument({
      workspaceId: "example",
      kind: "plan",
      title: '</title><script>alert("tab")</script> & notes',
      path: join(value.workspace, "plan.md"),
      attention: "review",
    });
    const response = await authorized(value, `/d/${value.document.id}`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<title>&lt;\/title&gt;&lt;script&gt;alert\(&quot;tab&quot;\)&lt;\/script&gt; &amp; notes<\/title>/);
    assert.doesNotMatch(html, /<script>alert\("tab"\)<\/script>/);

    const unknown = await authorized(value, "/d/doc-00000000000000000000");
    assert.equal(unknown.status, 200);
    assert.match(await unknown.text(), /<title>mdmaid\.desk<\/title>/);
  } finally {
    await closeFixture(value);
  }
});

test("pins browser modules for the lifetime of a running server", async () => {
  let clientScript = "/* client build one */";
  let exportScript = "/* export build one */";
  let annotationScript = "/* annotation build one */";
  let diagramScript = "/* diagram build one */";
  const value = await fixture({}, {
    readWebClient: async () => Buffer.from(clientScript),
    readDocumentExport: async () => Buffer.from(exportScript),
    readWebAnnotations: async () => Buffer.from(annotationScript),
    readDiagramAsset: async (name) => Buffer.from(`${name}: ${diagramScript}`),
  });
  try {
    clientScript = "/* client build two */";
    exportScript = "/* export build two */";
    annotationScript = "/* annotation build two */";
    diagramScript = "/* diagram build two */";
    const response = await authorized(value, "/assets/app.js");
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "/* client build one */");
    const exportResponse = await authorized(value, "/assets/document-export.js");
    assert.equal(await exportResponse.text(), "/* export build one */");
    const annotationResponse = await authorized(value, "/assets/web-annotations.js");
    assert.equal(annotationResponse.status, 200);
    assert.equal(await annotationResponse.text(), "/* annotation build one */");
    for (const name of ["excalidraw-client.js", "excalidraw-scene.js", "excalidraw-runtime.js"]) {
      const diagramResponse = await authorized(value, `/assets/${name}`);
      assert.equal(diagramResponse.status, 200);
      assert.equal(await diagramResponse.text(), `${name}: /* diagram build one */`);
    }
  } finally {
    await closeFixture(value);
  }
});

test("Explorer keeps files out of the queue and scopes discovery, links and downloads", async () => {
  const f = await fixture();
  try {
    const get = (params: Record<string, string>) =>
      authorized(f, "/api/v1/explorer?" + new URLSearchParams(params));
    const roots = (await (await get({ op: "roots" })).json()).data.roots;
    const root = roots[0].id;
    const before = f.catalog.listDocuments();
    await writeFile(join(f.workspace, ".env"), "KEY=needle");
    await writeFile(join(f.workspace, "blob"), Buffer.from([0, 1, 2]));
    await symlink(f.root, join(f.workspace, "escape"));
    const list = (await (await get({ op: "list", root })).json()).data.entries;
    assert.ok(list.some((e: { path: string }) => e.path === ".env"));
    const file = (
      await (await get({ op: "read", root, path: "plan.md" })).json()
    ).data.file;
    assert.equal(file.document.id, f.document.id);
    assert.doesNotMatch(file.content, /<script>|javascript:/);
    assert.match(file.content, /explorer/);
    const terminal = (await (await get({
      op:"read", root, path:"plan.md", target:"terminal", width:"60", color:"true"
    })).json()).data.file;
    const native = (await (await authorized(f,
      `/api/v1/documents/${f.document.id}/render?target=terminal&width=60&color=true&overflow=scroll`
    )).json()).data;
    assert.deepEqual(terminal.blocks, native.blocks);
    assert.equal(terminal.content, native.content);
    const search = (await (await get({ op: "text", root, q: "needle" })).json())
      .data;
    assert.equal(search.entries[0].path, ".env");
    assert.equal(search.entries[0].line, 1);
    assert.ok(search.skipped.binary);
    assert.equal(
      (await (await get({ op: "read", root, path: "blob" })).json()).data.file
        .kind,
      "binary",
    );
    for (const op of ["list", "read", "download", "media", "text", "path"]) {
      for (const path of [
        "../catalog.sqlite3",
        "escape/catalog.sqlite3",
        "/etc/passwd",
      ]) {
        assert.ok(
          (await get({ op, root, path, q: "x" })).status >= 400,
          op + path,
        );
      }
    }
    assert.deepEqual(f.catalog.listDocuments(), before);
  } finally {
    await closeFixture(f);
    await rm(f.root, { recursive: true, force: true });
  }
});

test("Explorer paginates empty workspaces, scopes filters and rejects browser grants", async () => {
  const f = await fixture();
  try {
    const base = join(f.root, "empty");
    await mkdir(base);
    await f.catalog.addWorkspace({
      id: "empty",
      name: "Empty",
      root: base,
      artifactRoots: [base],
    });
    await writeFile(join(base, ".gitignore"), "secret.txt\n");
    await writeFile(join(base, "secret.txt"), "only here");
    await writeFile(join(base, "large.txt"), Buffer.alloc(1024 * 1024 + 1, 65));
    await Promise.all(
      Array.from({ length: 101 }, (_, i) =>
        writeFile(join(base, i + ".txt"), "sample"),
      ),
    );
    const get = async (params: Record<string, string>) =>
      (
        await (
          await authorized(f, "/api/v1/explorer?" + new URLSearchParams(params))
        ).json()
      ).data;
    const root = (await get({ op: "roots" })).roots.find(
      (r: { label: string }) => r.label.startsWith("Empty"),
    ).id;
    const first = await get({ root, op: "list" });
    assert.equal(first.entries.length, 100);
    const next = await get({ root, op: "list", cursor: first.cursor });
    assert.equal(next.entries.length, 4);
    assert.equal(
      (await get({ root, op: "path", q: "secret", hide: "i" })).entries.length,
      0,
    );
    assert.equal(
      (await get({ root, op: "path", q: "secret" })).entries.length,
      1,
    );
    assert.equal(
      (await get({ root, op: "read", path: "large.txt" })).file.kind,
      "large",
    );
    const download = await authorized(
      f,
      "/api/v1/explorer?" +
        new URLSearchParams({ root, op: "download", path: "secret.txt" }),
    );
    assert.match(
      download.headers.get("content-disposition") ?? "",
      /^attachment/,
    );
    assert.equal(await download.text(), "only here");
    const bootstrap = await fetch(f.server.webUrl, { redirect: "manual" });
    const cookie = bootstrap.headers.get("set-cookie")!.split(";")[0]!;
    const denied = await fetch(new URL("/api/v1/workspaces", f.server.url), {
      method: "POST",
      headers: {
        cookie,
        origin: f.server.url,
        "content-type": "application/json",
      },
      body: "{}",
    });
    assert.equal(denied.status, 403);
  } finally {
    await closeFixture(f);
    await rm(f.root, { recursive: true, force: true });
  }
});
