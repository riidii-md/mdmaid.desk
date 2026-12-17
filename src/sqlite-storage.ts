import { createHash } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync } from "node:fs";
import { dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";

import Database from "better-sqlite3";

import {
  FeedbackConflictError,
  isAttention,
  isDocumentKind,
  isReviewKind,
  isReviewOutcome,
  isReviewStatus,
  isSpaceMatcherKind,
  projectDisplayName,
  type Attention,
  type ContentScope,
  type DocumentFilters,
  type DocumentKind,
  type DocumentSourceLink,
  type DocumentStorage,
  type FeedbackAnchor,
  type FeedbackComment,
  type FeedbackStoragePage,
  type FeedbackSubmissionFilters,
  type Project,
  type RepositoryIdentity,
  type RepositoryInventoryItem,
  type ReviewRequestFilters,
  type ReviewFeedbackItem,
  type ReviewResponse,
  type StoredDocument,
  type StoredFeedbackSubmission,
  type StoredReviewRequest,
  type Space,
  type SpaceMatcher,
  type Workspace,
} from "./domain.js";
import type { CatalogStorage } from "./storage.js";

export const SQLITE_SCHEMA_VERSION = 11;

interface WorkspaceRow {
  id: string;
  name: string;
  root: string;
}

interface ArtifactRootRow {
  path: string;
}

interface WorkspaceArtifactRootRow extends ArtifactRootRow {
  workspace_id: string;
}

export interface SqliteCatalogStorageOptions {
  onQuery?: (sql: string) => void;
}

interface WorkspaceRepositoryRow {
  repository_key: string;
  repository_name: string;
}

interface WorkspaceRepositoryInventoryRow extends WorkspaceRepositoryRow {
  workspace_id: string;
}

interface SpaceRow {
  id: string;
  name: string;
}

interface SpaceMatcherRow {
  kind: string;
  value: string;
}

interface ProjectRow {
  id: string;
  repository_key: string;
  repository_name: string;
  task_key: string;
  feature_name: string | null;
  created_at: string;
  updated_at: string;
}

interface DocumentRow {
  id: string;
  workspace_id: string;
  task_id: string | null;
  producer: string | null;
  kind: string;
  title: string;
  storage_kind: string;
  path: string;
  source_path: string | null;
  attention: string;
  content_hash: string;
  revision: number;
  opened_revision: number | null;
  completed_revision: number | null;
  archived_at: string | null;
  missing_at: string | null;
  created_at: string;
  updated_at: string;
  project_id: string;
  project_repository_name: string;
  project_task_key: string;
  project_feature_name: string | null;
}

interface TagRow {
  name: string;
}

interface DocumentTagRow extends TagRow {
  document_id: string;
}

interface SourceLinkRow {
  id: string;
  href: string;
  workspace_path: string;
}

interface DocumentSourceLinkRow extends SourceLinkRow {
  document_id: string;
}

interface DocumentIdRow {
  id: string;
}

interface ReviewRequestRow {
  id: string;
  document_id: string;
  document_revision: number;
  document_content_hash: string;
  kind: string;
  request_message: string;
  status: string;
  stale_at: string | null;
  created_at: string;
}

interface ReviewResponseRow {
  outcome: string;
  feedback_id: string | null;
  created_at: string;
}

interface ReviewResponseWithIdRow extends ReviewResponseRow {
  review_request_id: string;
}

interface LegacyReviewResponseRow {
  review_request_id: string;
  outcome: string;
  message: string;
  items_json: string | null;
  created_at: string;
  document_id: string;
  document_revision: number;
  document_content_hash: string;
}

interface FeedbackSubmissionRow {
  id: string;
  document_id: string;
  document_revision: number;
  document_content_hash: string;
  general_message: string | null;
  review_request_id: string | null;
  created_at: string;
}

interface FeedbackCommentRow {
  submission_id: string;
  id: string;
  ordinal: number;
  intent: string;
  anchor_kind: string;
  anchor_json: string;
  message: string;
}

const DOCUMENT_COMMENTS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS document_comments (
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    document_revision INTEGER NOT NULL CHECK (document_revision > 0),
    id TEXT NOT NULL,
    intent TEXT NOT NULL CHECK (intent IN ('feedback', 'todo')),
    anchor_kind TEXT NOT NULL,
    anchor_json TEXT NOT NULL,
    message TEXT NOT NULL,
    PRIMARY KEY (document_id, document_revision, id)
  ) STRICT;
`;

const INITIAL_SCHEMA = `
  CREATE TABLE workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    root TEXT NOT NULL
  ) STRICT;

  CREATE TABLE workspace_artifact_roots (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    PRIMARY KEY (workspace_id, path)
  ) STRICT;

  CREATE TABLE workspace_repositories (
    workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    repository_key TEXT NOT NULL,
    repository_name TEXT NOT NULL
  ) STRICT;

  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    repository_key TEXT NOT NULL,
    repository_name TEXT NOT NULL,
    task_key TEXT NOT NULL DEFAULT '',
    feature_name TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (repository_key, task_key)
  ) STRICT;

  CREATE TABLE documents (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
    task_id TEXT,
    producer TEXT,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    storage_kind TEXT NOT NULL CHECK (storage_kind IN ('reference', 'managed')),
    path TEXT NOT NULL,
    source_path TEXT,
    attention TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    opened_revision INTEGER CHECK (opened_revision IS NULL OR opened_revision > 0),
    completed_revision INTEGER CHECK (completed_revision IS NULL OR completed_revision > 0),
    archived_at TEXT,
    missing_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (workspace_id, path)
  ) STRICT;

  CREATE TABLE document_source_links (
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    href TEXT NOT NULL,
    workspace_path TEXT NOT NULL,
    PRIMARY KEY (document_id, id),
    UNIQUE (document_id, href)
  ) STRICT;

  CREATE TABLE document_projects (
    document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT
  ) STRICT;

  CREATE TABLE review_requests (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE RESTRICT,
    document_revision INTEGER NOT NULL CHECK (document_revision > 0),
    document_content_hash TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('plan-decision', 'change-decision')),
    request_message TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'changes_requested', 'rejected', 'superseded', 'stale')),
    stale_at TEXT,
    created_at TEXT NOT NULL
  ) STRICT;

  ${DOCUMENT_COMMENTS_SCHEMA}

  CREATE TABLE feedback_submissions (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    document_revision INTEGER NOT NULL CHECK (document_revision > 0),
    document_content_hash TEXT NOT NULL,
    general_message TEXT,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE feedback_comments (
    submission_id TEXT NOT NULL REFERENCES feedback_submissions(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    intent TEXT NOT NULL CHECK (intent IN ('feedback', 'todo')),
    anchor_kind TEXT NOT NULL CHECK (anchor_kind IN ('markdown-v1', 'diff-file-v1', 'diff-lines-v1')),
    anchor_json TEXT NOT NULL,
    message TEXT NOT NULL,
    PRIMARY KEY (submission_id, id),
    UNIQUE (submission_id, ordinal)
  ) STRICT;

  CREATE TABLE review_responses (
    review_request_id TEXT PRIMARY KEY REFERENCES review_requests(id) ON DELETE CASCADE,
    outcome TEXT NOT NULL CHECK (outcome IN ('approved', 'changes_requested', 'rejected', 'superseded')),
    feedback_id TEXT UNIQUE REFERENCES feedback_submissions(id) ON DELETE RESTRICT,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE tags (
    name TEXT PRIMARY KEY
  ) STRICT;

  CREATE TABLE document_tags (
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    tag_name TEXT NOT NULL REFERENCES tags(name) ON DELETE CASCADE,
    PRIMARY KEY (document_id, tag_name)
  ) STRICT;

  CREATE TABLE spaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL
  ) STRICT;

  CREATE TABLE space_matchers (
    space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('repository', 'repository-namespace', 'tag')),
    value TEXT NOT NULL,
    PRIMARY KEY (space_id, kind, value)
  ) STRICT;

  CREATE INDEX documents_workspace_idx ON documents(workspace_id);
  CREATE INDEX documents_task_idx ON documents(task_id);
  CREATE INDEX documents_kind_idx ON documents(kind);
  CREATE INDEX documents_attention_idx ON documents(attention);
  CREATE INDEX documents_updated_idx ON documents(updated_at DESC);
  CREATE INDEX document_tags_tag_idx ON document_tags(tag_name);
  CREATE INDEX workspace_repositories_key_idx
    ON workspace_repositories(repository_key);
  CREATE INDEX space_matchers_lookup_idx
    ON space_matchers(space_id, kind, value);
  CREATE UNIQUE INDEX review_requests_pending_document_idx
    ON review_requests(document_id) WHERE status = 'pending';
  CREATE INDEX review_requests_document_idx
    ON review_requests(document_id, created_at DESC);
  CREATE INDEX review_requests_status_idx
    ON review_requests(status, created_at DESC);
  CREATE INDEX feedback_submissions_document_idx
    ON feedback_submissions(document_id, document_revision, created_at DESC, id DESC);
`;

const DOCUMENT_SELECT = `SELECT d.*,
  dp.project_id,
  p.repository_name AS project_repository_name,
  p.task_key AS project_task_key,
  p.feature_name AS project_feature_name
  FROM documents d
  JOIN document_projects dp ON dp.document_id = d.id
  JOIN projects p ON p.id = dp.project_id
  JOIN workspace_repositories wr ON wr.workspace_id = d.workspace_id`;

const SPACE_MEMBERSHIP_PREDICATE = `EXISTS (
  SELECT 1 FROM space_matchers sm
  WHERE sm.space_id = ? AND (
    (sm.kind = 'repository' AND sm.value = wr.repository_key)
    OR (
      sm.kind = 'repository-namespace'
      AND substr(wr.repository_key, 1, length(sm.value) + 1) = sm.value || '/'
    )
    OR (
      sm.kind = 'tag'
      AND EXISTS (
        SELECT 1 FROM document_tags scope_tags
        WHERE scope_tags.document_id = d.id
          AND scope_tags.tag_name = sm.value
      )
    )
  )
)`;

export class SqliteCatalogStorage implements CatalogStorage {
  readonly #database: Database.Database;

  private constructor(database: Database.Database) {
    this.#database = database;
  }

  static open(
    databasePath: string,
    options: SqliteCatalogStorageOptions = {},
  ): SqliteCatalogStorage {
    const canonicalPath = resolve(databasePath);
    mkdirSync(dirname(canonicalPath), { recursive: true, mode: 0o700 });
    try {
      const info = lstatSync(canonicalPath);
      if (info.isSymbolicLink() || !info.isFile()) {
        throw new Error("SQLite catalog must be a regular, non-symlink file");
      }
    } catch (error) {
      if (!isNodeError(error) || error.code !== "ENOENT") {
        throw error;
      }
    }

    const database = new Database(
      canonicalPath,
      options.onQuery === undefined
        ? undefined
        : {
            verbose: (message: unknown) => {
              if (typeof message === "string") {
                options.onQuery?.(message);
              }
            },
          },
    );
    try {
      chmodSync(canonicalPath, 0o600);
      database.pragma("foreign_keys = ON");
      database.pragma("journal_mode = DELETE");
      database.pragma("busy_timeout = 5000");
      migrate(database);
      return new SqliteCatalogStorage(database);
    } catch (error) {
      database.close();
      throw error;
    }
  }

  close(): void {
    if (this.#database.open) {
      this.#database.close();
    }
  }

  isEmpty(): boolean {
    const row = this.#database
      .prepare<[], { count: number }>(
        `SELECT (SELECT count(*) FROM workspaces) +
                (SELECT count(*) FROM documents) +
                (SELECT count(*) FROM spaces) AS count`,
      )
      .get();
    return row?.count === 0;
  }

  transaction<T>(operation: () => T): T {
    return this.#database.transaction(operation)();
  }

  listSpaces(): Space[] {
    const rows = this.#database
      .prepare<[], SpaceRow>("SELECT id, name FROM spaces")
      .all();
    const matchers = this.#database.prepare<[string], SpaceMatcherRow>(
      `SELECT kind, value FROM space_matchers
       WHERE space_id = ? ORDER BY kind, value`,
    );
    return rows
      .map((row) => validateSpaceRow(row, matchers.all(row.id)))
      .sort(compareSpaces);
  }

  getSpace(id: string): Space | undefined {
    const row = this.#database
      .prepare<[string], SpaceRow>("SELECT id, name FROM spaces WHERE id = ?")
      .get(id);
    if (!row) {
      return undefined;
    }
    const matchers = this.#database
      .prepare<[string], SpaceMatcherRow>(
        `SELECT kind, value FROM space_matchers
         WHERE space_id = ? ORDER BY kind, value`,
      )
      .all(id);
    return validateSpaceRow(row, matchers);
  }

  saveSpace(space: Space): void {
    this.transaction(() => {
      this.#database
        .prepare(
          `INSERT INTO spaces (id, name) VALUES (?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name`,
        )
        .run(space.id, space.name);
      this.#database
        .prepare("DELETE FROM space_matchers WHERE space_id = ?")
        .run(space.id);
      const insert = this.#database.prepare(
        `INSERT INTO space_matchers (space_id, kind, value)
         VALUES (?, ?, ?)`,
      );
      for (const matcher of space.matchers) {
        insert.run(space.id, matcher.kind, matcher.value);
      }
    });
  }

  deleteSpace(id: string): boolean {
    return this.#database.prepare("DELETE FROM spaces WHERE id = ?").run(id)
      .changes === 1;
  }

  listRepositories(): RepositoryInventoryItem[] {
    const rows = this.#database
      .prepare<[], WorkspaceRepositoryInventoryRow>(
        `SELECT workspace_id, repository_key, repository_name
         FROM workspace_repositories
         ORDER BY repository_key, repository_name, workspace_id`,
      )
      .all();
    const grouped = new Map<
      string,
      { names: string[]; workspaceIds: string[] }
    >();
    for (const row of rows) {
      const current = grouped.get(row.repository_key) ?? {
        names: [],
        workspaceIds: [],
      };
      if (!current.names.includes(row.repository_name)) {
        current.names.push(row.repository_name);
      }
      current.workspaceIds.push(row.workspace_id);
      grouped.set(row.repository_key, current);
    }
    return [...grouped.entries()].map(([key, value]) => ({
      key,
      name: value.names.sort(compareText)[0] ?? key,
      workspaceIds: value.workspaceIds.sort(compareText),
      kind: key.startsWith("local:") ? "local" : "remote",
    }));
  }

  listWorkspaces(scope: ContentScope = {}): Workspace[] {
    const scopedWhere = scope.spaceId === undefined
      ? ""
      : ` WHERE EXISTS (
          SELECT 1 FROM documents d
          JOIN workspace_repositories wr ON wr.workspace_id = d.workspace_id
          WHERE d.workspace_id = workspaces.id
            AND d.archived_at IS NULL
            AND ${SPACE_MEMBERSHIP_PREDICATE}
        )`;
    const rows = this.#database
      .prepare<string[], WorkspaceRow>(
        `SELECT id, name, root FROM workspaces${scopedWhere} ORDER BY id`,
      )
      .all(...(scope.spaceId === undefined ? [] : [scope.spaceId]));
    const rootsByWorkspace = new Map<string, string[]>();
    if (rows.length > 0) {
      const placeholders = rows.map(() => "?").join(", ");
      const rootRows = this.#database
        .prepare<string[], WorkspaceArtifactRootRow>(
          `SELECT workspace_id, path
           FROM workspace_artifact_roots
           WHERE workspace_id IN (${placeholders})
           ORDER BY workspace_id, path`,
        )
        .all(...rows.map(({ id }) => id));
      for (const root of rootRows) {
        const paths = rootsByWorkspace.get(root.workspace_id) ?? [];
        paths.push(root.path);
        rootsByWorkspace.set(root.workspace_id, paths);
      }
    }
    return rows.map((row) =>
      validateWorkspaceRow(
        row,
        rootsByWorkspace.get(row.id) ?? [],
      ),
    );
  }

  getWorkspace(id: string): Workspace | undefined {
    const row = this.#database
      .prepare<[string], WorkspaceRow>(
        "SELECT id, name, root FROM workspaces WHERE id = ?",
      )
      .get(id);
    if (!row) {
      return undefined;
    }
    const artifactRoots = this.#database
      .prepare<[string], ArtifactRootRow>(
        "SELECT path FROM workspace_artifact_roots WHERE workspace_id = ? ORDER BY path",
      )
      .all(id)
      .map(({ path }) => path);
    return validateWorkspaceRow(row, artifactRoots);
  }

  getWorkspaceRepository(id: string): RepositoryIdentity | undefined {
    const row = this.#database
      .prepare<[string], WorkspaceRepositoryRow>(
        `SELECT repository_key, repository_name
         FROM workspace_repositories WHERE workspace_id = ?`,
      )
      .get(id);
    return row
      ? { key: row.repository_key, name: row.repository_name }
      : undefined;
  }

  workspaceHasDocuments(id: string): boolean {
    return this.#database
      .prepare<[string], { present: number }>(
        "SELECT EXISTS(SELECT 1 FROM documents WHERE workspace_id = ?) AS present",
      )
      .get(id)?.present === 1;
  }

  saveWorkspace(
    workspace: Workspace,
    repository: RepositoryIdentity,
  ): void {
    this.transaction(() => {
      this.#database
        .prepare(
          `INSERT INTO workspaces (id, name, root)
           VALUES (@id, @name, @root)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, root = excluded.root`,
        )
        .run(workspace);
      this.#database
        .prepare("DELETE FROM workspace_artifact_roots WHERE workspace_id = ?")
        .run(workspace.id);
      const insertRoot = this.#database.prepare(
        "INSERT INTO workspace_artifact_roots (workspace_id, path) VALUES (?, ?)",
      );
      for (const artifactRoot of workspace.artifactRoots) {
        insertRoot.run(workspace.id, artifactRoot);
      }
      this.#database
        .prepare(
          `INSERT INTO workspace_repositories (
             workspace_id, repository_key, repository_name
           ) VALUES (?, ?, ?)
           ON CONFLICT(workspace_id) DO UPDATE SET
             repository_key = excluded.repository_key,
             repository_name = excluded.repository_name`,
        )
        .run(workspace.id, repository.key, repository.name);
    });
  }

  reconcileWorkspaces(
    sourceWorkspaceId: string,
    targetWorkspaceId: string,
    movedDocumentIds: string[],
    discardedDocumentIds: string[],
  ): void {
    this.transaction(() => {
      const discardDocument = this.#database.prepare(
        "DELETE FROM documents WHERE id = ? AND workspace_id = ?",
      );
      for (const documentId of discardedDocumentIds) {
        if (discardDocument.run(documentId, sourceWorkspaceId).changes !== 1) {
          throw new Error(`could not discard document ${documentId}`);
        }
      }
      const moveDocument = this.#database.prepare(
        `UPDATE documents SET workspace_id = ?
         WHERE id = ? AND workspace_id = ?`,
      );
      for (const documentId of movedDocumentIds) {
        if (
          moveDocument.run(
            targetWorkspaceId,
            documentId,
            sourceWorkspaceId,
          ).changes !== 1
        ) {
          throw new Error(`could not move document ${documentId}`);
        }
      }
      if (this.workspaceHasDocuments(sourceWorkspaceId)) {
        throw new Error("workspace changed during reconciliation");
      }
      if (
        this.#database
          .prepare("DELETE FROM workspaces WHERE id = ?")
          .run(sourceWorkspaceId).changes !== 1
      ) {
        throw new Error(`unknown workspace ${sourceWorkspaceId}`);
      }
    });
  }

  saveProject(project: Project): Project {
    this.#database
      .prepare(
        `INSERT INTO projects (
           id, repository_key, repository_name, task_key, feature_name,
           created_at, updated_at
         ) VALUES (
           @id, @repositoryKey, @repositoryName, @taskKey, @featureName,
           @createdAt, @updatedAt
         )
         ON CONFLICT(repository_key, task_key) DO UPDATE SET
           feature_name = COALESCE(projects.feature_name, excluded.feature_name),
           updated_at = CASE
             WHEN projects.feature_name IS NULL AND excluded.feature_name IS NOT NULL
             THEN excluded.updated_at ELSE projects.updated_at END`,
      )
      .run({ ...project, featureName: project.featureName ?? null });
    const row = this.#database
      .prepare<[string, string], ProjectRow>(
        "SELECT * FROM projects WHERE repository_key = ? AND task_key = ?",
      )
      .get(project.repositoryKey, project.taskKey);
    if (!row) {
      throw new Error("could not persist project");
    }
    return mapProject(row);
  }

  listDocuments(
    filters: DocumentFilters = {},
    scope: ContentScope = {},
  ): StoredDocument[] {
    const clauses: string[] = [];
    const parameters: Array<string | number> = [];

    if (filters.workspaceId !== undefined) {
      clauses.push("d.workspace_id = ?");
      parameters.push(filters.workspaceId);
    }
    if (filters.taskId !== undefined) {
      clauses.push("d.task_id = ?");
      parameters.push(filters.taskId);
    }
    if (filters.kind !== undefined) {
      clauses.push("d.kind = ?");
      parameters.push(filters.kind);
    }
    if (filters.attention !== undefined) {
      clauses.push("d.attention = ?");
      parameters.push(filters.attention);
    }
    if (filters.tag !== undefined) {
      clauses.push(
        "EXISTS (SELECT 1 FROM document_tags dt WHERE dt.document_id = d.id AND dt.tag_name = ?)",
      );
      parameters.push(filters.tag);
    }
    if (filters.status === "done") {
      clauses.push("d.completed_revision = d.revision");
    } else if (filters.status === "reading") {
      clauses.push(
        "d.completed_revision IS NOT d.revision AND d.opened_revision = d.revision",
      );
    } else if (filters.status === "unread") {
      clauses.push(
        "d.completed_revision IS NOT d.revision AND d.opened_revision IS NOT d.revision",
      );
    }

    clauses.push(filters.archived === true ? "d.archived_at IS NOT NULL" : "d.archived_at IS NULL");
    if (filters.missing !== undefined) {
      clauses.push(filters.missing ? "d.missing_at IS NOT NULL" : "d.missing_at IS NULL");
    }
    if (scope.spaceId !== undefined) {
      clauses.push(SPACE_MEMBERSHIP_PREDICATE);
      parameters.push(scope.spaceId);
    }

    const where = clauses.length > 0 ? ` WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.#database
      .prepare<Array<string | number>, DocumentRow>(
        `${DOCUMENT_SELECT}${where} ORDER BY d.updated_at DESC, d.id`,
      )
      .all(...parameters);
    return this.#mapDocuments(rows);
  }

  getDocument(id: string, scope: ContentScope = {}): StoredDocument | undefined {
    const scoped = scope.spaceId === undefined
      ? ""
      : ` AND ${SPACE_MEMBERSHIP_PREDICATE}`;
    const parameters = scope.spaceId === undefined ? [id] : [id, scope.spaceId];
    const row = this.#database
      .prepare<string[], DocumentRow>(
        `${DOCUMENT_SELECT} WHERE d.id = ?${scoped}`,
      )
      .get(...parameters);
    return row ? this.#mapDocument(row) : undefined;
  }

  getReferenceDocumentIdByPath(
    workspaceId: string,
    path: string,
    scope: ContentScope = {},
  ): string | undefined {
    const scoped = scope.spaceId === undefined
      ? ""
      : ` AND ${SPACE_MEMBERSHIP_PREDICATE}`;
    const parameters = scope.spaceId === undefined
      ? [workspaceId, path]
      : [workspaceId, path, scope.spaceId];
    return this.#database
      .prepare<string[], DocumentIdRow>(
        `SELECT d.id
         FROM documents d
         JOIN workspace_repositories wr ON wr.workspace_id = d.workspace_id
         WHERE d.workspace_id = ? AND d.path = ?
           AND d.storage_kind = 'reference'${scoped}`,
      )
      .get(...parameters)?.id;
  }

  saveDocument(document: StoredDocument): void {
    this.transaction(() => {
      this.#database
        .prepare(
          `INSERT INTO documents (
             id, workspace_id, task_id, producer, kind, title, storage_kind,
             path, source_path, attention,
             content_hash, revision, opened_revision, completed_revision,
             archived_at, missing_at, created_at, updated_at
           ) VALUES (
             @id, @workspaceId, @taskId, @producer, @kind, @title, @storage,
             @path, @sourcePath, @attention,
             @contentHash, @revision, @openedRevision, @completedRevision,
             @archivedAt, @missingAt, @createdAt, @updatedAt
           )
           ON CONFLICT(id) DO UPDATE SET
             workspace_id = excluded.workspace_id,
             task_id = excluded.task_id,
             producer = excluded.producer,
             kind = excluded.kind,
             title = excluded.title,
             storage_kind = excluded.storage_kind,
             path = excluded.path,
             source_path = excluded.source_path,
             attention = excluded.attention,
             content_hash = excluded.content_hash,
             revision = excluded.revision,
             opened_revision = excluded.opened_revision,
             completed_revision = excluded.completed_revision,
             archived_at = excluded.archived_at,
             missing_at = excluded.missing_at,
             updated_at = excluded.updated_at`,
        )
        .run({
          id: document.id,
          workspaceId: document.workspaceId,
          taskId: document.taskId ?? null,
          producer: document.producer ?? null,
          kind: document.kind,
          title: document.title,
          storage: document.storage,
          path: document.path,
          sourcePath: document.sourcePath ?? null,
          attention: document.attention,
          contentHash: document.contentHash,
          revision: document.revision,
          openedRevision: document.openedRevision,
          completedRevision: document.completedRevision,
          archivedAt: document.archivedAt,
          missingAt: document.missingAt,
          createdAt: document.createdAt,
          updatedAt: document.updatedAt,
        });

      this.#database
        .prepare("DELETE FROM document_tags WHERE document_id = ?")
        .run(document.id);
      const saveTag = this.#database.prepare(
        "INSERT INTO tags (name) VALUES (?) ON CONFLICT(name) DO NOTHING",
      );
      const assignTag = this.#database.prepare(
        "INSERT INTO document_tags (document_id, tag_name) VALUES (?, ?)",
      );
      for (const tag of document.tags) {
        saveTag.run(tag);
        assignTag.run(document.id, tag);
      }
      this.#database
        .prepare("DELETE FROM document_source_links WHERE document_id = ?")
        .run(document.id);
      const assignSourceLink = this.#database.prepare(
        `INSERT INTO document_source_links (
           document_id, id, href, workspace_path
         ) VALUES (?, ?, ?, ?)`,
      );
      for (const sourceLink of document.sourceLinks) {
        assignSourceLink.run(
          document.id,
          sourceLink.id,
          sourceLink.href,
          sourceLink.workspacePath,
        );
      }
      this.#database
        .prepare(
          `INSERT INTO document_projects (document_id, project_id)
           VALUES (?, ?)
           ON CONFLICT(document_id) DO UPDATE SET project_id = excluded.project_id`,
        )
        .run(document.id, document.projectId);
      this.#database.exec(
        "DELETE FROM tags WHERE NOT EXISTS (SELECT 1 FROM document_tags WHERE document_tags.tag_name = tags.name)",
      );
      this.#database
        .prepare(
          `UPDATE review_requests
           SET status = 'stale', stale_at = @staleAt
           WHERE document_id = @documentId
             AND status = 'pending'
             AND (
               document_revision <> @documentRevision
               OR document_content_hash <> @documentContentHash
               OR @missingAt IS NOT NULL
             )`,
        )
        .run({
          documentId: document.id,
          documentRevision: document.revision,
          documentContentHash: document.contentHash,
          missingAt: document.missingAt,
          staleAt: document.updatedAt,
        });
    });
  }

  deleteDocuments(ids: readonly string[]): number {
    return this.transaction(() => {
      const deleteReviews = this.#database.prepare(
        "DELETE FROM review_requests WHERE document_id = ?",
      );
      const deleteDocument = this.#database.prepare(
        "DELETE FROM documents WHERE id = ?",
      );
      let deleted = 0;
      for (const id of ids) {
        deleteReviews.run(id);
        deleted += deleteDocument.run(id).changes;
      }
      this.#database.prepare(
        `DELETE FROM tags
         WHERE NOT EXISTS (
           SELECT 1 FROM document_tags dt WHERE dt.tag_name = tags.name
         )`,
      ).run();
      return deleted;
    });
  }

  listDocumentComments(documentId: string, revision: number): FeedbackComment[] {
    const rows = this.#database.prepare<[string, number, string, number], FeedbackCommentRow>(
      `SELECT '' AS submission_id, id, 0 AS ordinal, intent, anchor_kind, anchor_json, message
       FROM document_comments WHERE document_id = ? AND document_revision = ?
       UNION ALL
       SELECT c.submission_id, c.id, c.ordinal, c.intent, c.anchor_kind, c.anchor_json, c.message
       FROM feedback_comments c JOIN feedback_submissions s ON s.id = c.submission_id
       WHERE s.document_id = ? AND s.document_revision = ?
       ORDER BY submission_id, ordinal, id`,
    ).all(documentId, revision, documentId, revision);
    return rows.map(mapFeedbackCommentRow);
  }

  saveDocumentComment(documentId: string, revision: number, comment: FeedbackComment): boolean {
    if (!isValidFeedbackComment(comment)) throw new Error("invalid document comment");
    const saved = this.#database.prepare(
      `INSERT INTO document_comments (
         document_id, document_revision, id, intent, anchor_kind, anchor_json, message
       ) SELECT ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (
         SELECT 1 FROM feedback_comments c JOIN feedback_submissions s ON s.id = c.submission_id
         WHERE s.document_id = ? AND s.document_revision = ? AND c.id = ?
       )
       ON CONFLICT(document_id, document_revision, id) DO UPDATE SET
         intent = excluded.intent, anchor_kind = excluded.anchor_kind,
         anchor_json = excluded.anchor_json, message = excluded.message`,
    ).run(documentId, revision, comment.id, comment.intent, comment.anchor.kind,
      JSON.stringify(comment.anchor), comment.message, documentId, revision, comment.id);
    return saved.changes === 1;
  }

  removeDocumentComment(documentId: string, revision: number, id: string): void {
    this.#database.prepare(
      "DELETE FROM document_comments WHERE document_id = ? AND document_revision = ? AND id = ?",
    ).run(documentId, revision, id);
  }

  listFeedbackSubmissions(
    filters: FeedbackSubmissionFilters,
    page: FeedbackStoragePage,
    scope: ContentScope = {},
  ): StoredFeedbackSubmission[] {
    if (
      !/^doc-[a-f0-9]{20}$/.test(filters.documentId) ||
      (filters.documentRevision !== undefined &&
        !isPositiveInteger(filters.documentRevision)) ||
      !Number.isSafeInteger(page.limit) ||
      page.limit < 1 ||
      page.limit > 101 ||
      (page.before !== undefined &&
        (!isDate(page.before.createdAt) ||
          !/^feedback-[a-f0-9]{20}$/.test(page.before.id)))
    ) {
      throw new Error("invalid feedback page query");
    }
    const clauses = ["fs.document_id = ?"];
    const parameters: Array<string | number> = [filters.documentId];
    if (filters.documentRevision !== undefined) {
      clauses.push("fs.document_revision = ?");
      parameters.push(filters.documentRevision);
    }
    if (page.before !== undefined) {
      clauses.push("(fs.created_at < ? OR (fs.created_at = ? AND fs.id < ?))");
      parameters.push(
        page.before.createdAt,
        page.before.createdAt,
        page.before.id,
      );
    }
    if (scope.spaceId !== undefined) {
      clauses.push(SPACE_MEMBERSHIP_PREDICATE);
      parameters.push(scope.spaceId);
    }
    parameters.push(page.limit);
    const rows = this.#database
      .prepare<Array<string | number>, FeedbackSubmissionRow>(
        `SELECT fs.*, rr.review_request_id
         FROM feedback_submissions fs
         JOIN documents d ON d.id = fs.document_id
         JOIN workspace_repositories wr ON wr.workspace_id = d.workspace_id
         LEFT JOIN review_responses rr ON rr.feedback_id = fs.id
         WHERE ${clauses.join(" AND ")}
         ORDER BY fs.created_at DESC, fs.id DESC
         LIMIT ?`,
      )
      .all(...parameters);
    return this.#mapFeedbackSubmissions(rows);
  }

  getFeedbackSubmission(
    id: string,
    scope: ContentScope = {},
  ): StoredFeedbackSubmission | undefined {
    const scoped = scope.spaceId === undefined
      ? ""
      : ` AND ${SPACE_MEMBERSHIP_PREDICATE}`;
    const parameters = scope.spaceId === undefined ? [id] : [id, scope.spaceId];
    const row = this.#database
      .prepare<string[], FeedbackSubmissionRow>(
        `SELECT fs.*, rr.review_request_id
         FROM feedback_submissions fs
         JOIN documents d ON d.id = fs.document_id
         JOIN workspace_repositories wr ON wr.workspace_id = d.workspace_id
         LEFT JOIN review_responses rr ON rr.feedback_id = fs.id
         WHERE fs.id = ?${scoped}`,
      )
      .get(...parameters);
    return row ? this.#mapFeedbackSubmission(row) : undefined;
  }

  saveFeedbackSubmission(submission: StoredFeedbackSubmission): boolean {
    validateFeedbackSubmission(submission);
    return this.transaction(() => {
      const result = this.#database
        .prepare(
          `INSERT INTO feedback_submissions (
             id, document_id, document_revision, document_content_hash,
             general_message, created_at
           ) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO NOTHING`,
        )
        .run(
          submission.id,
          submission.documentId,
          submission.documentRevision,
          submission.documentContentHash,
          submission.generalMessage ?? null,
          submission.createdAt,
        );
      if (result.changes === 0) return false;
      const saveComment = this.#database.prepare(
        `INSERT INTO feedback_comments (
           submission_id, id, ordinal, intent, anchor_kind, anchor_json, message
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const takeSaved = this.#database.prepare<[string, number, string], FeedbackCommentRow>(
        `DELETE FROM document_comments
         WHERE document_id = ? AND document_revision = ? AND id = ?
         RETURNING '' AS submission_id, id, 0 AS ordinal, intent, anchor_kind, anchor_json, message`,
      );
      for (const [ordinal, comment] of submission.comments.entries()) {
        const saved = takeSaved.get(submission.documentId, submission.documentRevision, comment.id);
        if (saved && !isDeepStrictEqual(mapFeedbackCommentRow(saved), comment)) {
          // Throw inside the transaction to restore all saved comments and any pending review.
          throw new FeedbackConflictError("saved comment changed since this draft was opened");
        }
        saveComment.run(
          submission.id,
          comment.id,
          ordinal,
          comment.intent,
          comment.anchor.kind,
          JSON.stringify(comment.anchor),
          comment.message,
        );
      }
      return true;
    });
  }

  listReviewRequests(
    filters: ReviewRequestFilters = {},
    scope: ContentScope = {},
  ): StoredReviewRequest[] {
    const clauses: string[] = [];
    const parameters: string[] = [];
    if (filters.documentId !== undefined) {
      clauses.push("rr.document_id = ?");
      parameters.push(filters.documentId);
    }
    if (filters.status !== undefined) {
      clauses.push("rr.status = ?");
      parameters.push(filters.status);
    }
    if (scope.spaceId !== undefined) {
      clauses.push(SPACE_MEMBERSHIP_PREDICATE);
      parameters.push(scope.spaceId);
    }
    const where = clauses.length === 0 ? "" : ` WHERE ${clauses.join(" AND ")}`;
    const rows = this.#database
      .prepare<string[], ReviewRequestRow>(
        `SELECT rr.* FROM review_requests rr
         JOIN documents d ON d.id = rr.document_id
         JOIN workspace_repositories wr ON wr.workspace_id = d.workspace_id
         ${where} ORDER BY rr.created_at DESC, rr.id`,
      )
      .all(...parameters);
    return this.#mapReviewRequests(rows);
  }

  getReviewRequest(
    id: string,
    scope: ContentScope = {},
  ): StoredReviewRequest | undefined {
    const scoped = scope.spaceId === undefined
      ? ""
      : ` AND ${SPACE_MEMBERSHIP_PREDICATE}`;
    const parameters = scope.spaceId === undefined ? [id] : [id, scope.spaceId];
    const row = this.#database
      .prepare<string[], ReviewRequestRow>(
        `SELECT rr.* FROM review_requests rr
         JOIN documents d ON d.id = rr.document_id
         JOIN workspace_repositories wr ON wr.workspace_id = d.workspace_id
         WHERE rr.id = ?${scoped}`,
      )
      .get(...parameters);
    return row ? this.#mapReviewRequest(row) : undefined;
  }

  saveReviewRequest(request: StoredReviewRequest): void {
    if (
      request.status !== "pending" ||
      request.response !== null ||
      request.staleAt !== null
    ) {
      throw new Error("new review request must be pending");
    }
    this.#database
      .prepare(
        `INSERT INTO review_requests (
           id, document_id, document_revision, document_content_hash,
           kind, request_message, status, stale_at, created_at
         ) VALUES (
           @id, @documentId, @documentRevision, @documentContentHash,
           @kind, @requestMessage, @status, @staleAt, @createdAt
         )`,
      )
      .run(request);
  }

  completeReviewRequest(
    request: StoredReviewRequest,
    feedback?: StoredFeedbackSubmission,
  ): boolean {
    if (request.response === null) {
      throw new Error("completed review request requires a response");
    }
    const response = request.response;
    return this.transaction(() => {
      const result = this.#database
        .prepare(
          `UPDATE review_requests
           SET status = @status
           WHERE id = @id
             AND status = 'pending'
             AND document_revision = @documentRevision
             AND document_content_hash = @documentContentHash`,
        )
        .run(request);
      if (result.changes !== 1) {
        return false;
      }
      const linkedFeedback = feedback ?? feedbackFromReviewResponse(request, response);
      if (linkedFeedback !== undefined) {
        const created = this.saveFeedbackSubmission(linkedFeedback);
        if (!created) {
          const existing = this.getFeedbackSubmission(linkedFeedback.id);
          if (!existing || !sameStoredFeedback(existing, linkedFeedback)) {
            throw new Error("review feedback id conflicts with stored feedback");
          }
        }
      }
      this.#database
        .prepare(
          `INSERT INTO review_responses (
             review_request_id, outcome, feedback_id, created_at
           ) VALUES (?, ?, ?, ?)`,
        )
        .run(
          request.id,
          response.outcome,
          linkedFeedback?.id ?? null,
          response.createdAt,
        );
      return true;
    });
  }

  staleReviewRequest(id: string, staleAt: string): boolean {
    const result = this.#database
      .prepare(
        `UPDATE review_requests
         SET status = 'stale', stale_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(staleAt, id);
    return result.changes === 1;
  }

  #mapDocuments(rows: DocumentRow[]): StoredDocument[] {
    if (rows.length === 0) {
      return [];
    }
    const documentIds = JSON.stringify(rows.map(({ id }) => id));
    const tagsByDocument = new Map<string, string[]>();
    const sourceLinksByDocument = new Map<string, DocumentSourceLink[]>();
    const tagRows = this.#database
      .prepare<[string], DocumentTagRow>(
        `SELECT dt.document_id, t.name
         FROM tags t
         JOIN document_tags dt ON dt.tag_name = t.name
         WHERE dt.document_id IN (SELECT value FROM json_each(?))
         ORDER BY dt.document_id, t.name`,
      )
      .all(documentIds);
    for (const { document_id: documentId, name } of tagRows) {
      const tags = tagsByDocument.get(documentId) ?? [];
      tags.push(name);
      tagsByDocument.set(documentId, tags);
    }
    const sourceLinkRows = this.#database
      .prepare<[string], DocumentSourceLinkRow>(
        `SELECT document_id, id, href, workspace_path
         FROM document_source_links
         WHERE document_id IN (SELECT value FROM json_each(?))
         ORDER BY document_id, href`,
      )
      .all(documentIds);
    for (const {
      document_id: documentId,
      id,
      href,
      workspace_path: workspacePath,
    } of sourceLinkRows) {
      const links = sourceLinksByDocument.get(documentId) ?? [];
      links.push({ id, href, workspacePath });
      sourceLinksByDocument.set(documentId, links);
    }
    return rows.map((row) => this.#mapDocument(
      row,
      tagsByDocument.get(row.id) ?? [],
      sourceLinksByDocument.get(row.id) ?? [],
    ));
  }

  #mapFeedbackSubmissions(
    rows: FeedbackSubmissionRow[],
  ): StoredFeedbackSubmission[] {
    if (rows.length === 0) return [];
    const commentRows = this.#database
      .prepare<[string], FeedbackCommentRow>(
        `SELECT submission_id, id, ordinal, intent, anchor_kind, anchor_json, message
         FROM feedback_comments
         WHERE submission_id IN (SELECT value FROM json_each(?))
         ORDER BY submission_id, ordinal`,
      )
      .all(JSON.stringify(rows.map(({ id }) => id)));
    const comments = new Map<string, FeedbackCommentRow[]>();
    for (const row of commentRows) {
      const submissionComments = comments.get(row.submission_id) ?? [];
      submissionComments.push(row);
      comments.set(row.submission_id, submissionComments);
    }
    return rows.map((row) =>
      this.#mapFeedbackSubmission(row, comments.get(row.id) ?? [])
    );
  }

  #mapFeedbackSubmission(
    row: FeedbackSubmissionRow,
    providedComments?: FeedbackCommentRow[],
  ): StoredFeedbackSubmission {
    const commentRows = providedComments ?? this.#database
      .prepare<[string], FeedbackCommentRow>(
        `SELECT submission_id, id, ordinal, intent, anchor_kind, anchor_json, message
         FROM feedback_comments
         WHERE submission_id = ? ORDER BY ordinal`,
      )
      .all(row.id);
    const comments = commentRows.map(mapFeedbackCommentRow);
    const submission: StoredFeedbackSubmission = {
      id: row.id,
      documentId: row.document_id,
      documentRevision: row.document_revision,
      documentContentHash: row.document_content_hash,
      ...(row.general_message === null
        ? {}
        : { generalMessage: row.general_message }),
      comments,
      ...(row.review_request_id === null
        ? {}
        : { reviewRequestId: row.review_request_id }),
      createdAt: row.created_at,
    };
    validateFeedbackSubmission(submission);
    return submission;
  }

  #mapDocument(
    row: DocumentRow,
    providedTags?: string[],
    providedSourceLinks?: DocumentSourceLink[],
  ): StoredDocument {
    const tags = providedTags ?? this.#database
      .prepare<[string], TagRow>(
        `SELECT t.name
         FROM tags t
         JOIN document_tags dt ON dt.tag_name = t.name
         WHERE dt.document_id = ?
         ORDER BY t.name`,
      )
      .all(row.id)
      .map(({ name }) => name);
    const sourceLinks = providedSourceLinks ?? this.#database
      .prepare<[string], SourceLinkRow>(
        `SELECT id, href, workspace_path
         FROM document_source_links
         WHERE document_id = ?
         ORDER BY href`,
      )
      .all(row.id)
      .map(({ id, href, workspace_path: workspacePath }) => ({
        id,
        href,
        workspacePath,
      }));
    validateDocumentRow(row, tags, sourceLinks);
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      projectId: row.project_id,
      projectName: projectDisplayName({
        repositoryName: row.project_repository_name,
        taskKey: row.project_task_key,
        ...(row.project_feature_name === null
          ? {}
          : { featureName: row.project_feature_name }),
      }),
      ...(row.task_id === null ? {} : { taskId: row.task_id }),
      ...(row.producer === null ? {} : { producer: row.producer }),
      kind: row.kind as DocumentKind,
      title: row.title,
      storage: row.storage_kind as DocumentStorage,
      path: row.path,
      ...(row.source_path === null ? {} : { sourcePath: row.source_path }),
      attention: row.attention as Attention,
      tags,
      sourceLinks,
      contentHash: row.content_hash,
      revision: row.revision,
      openedRevision: row.opened_revision,
      completedRevision: row.completed_revision,
      archivedAt: row.archived_at,
      missingAt: row.missing_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  #mapReviewRequests(rows: ReviewRequestRow[]): StoredReviewRequest[] {
    if (rows.length === 0) {
      return [];
    }
    const responseRows = this.#database
      .prepare<[string], ReviewResponseWithIdRow>(
        `SELECT review_request_id, outcome, feedback_id, created_at
         FROM review_responses
         WHERE review_request_id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(rows.map(({ id }) => id)));
    const responses = new Map(
      responseRows.map((response) => [response.review_request_id, response]),
    );
    return rows.map((row) =>
      this.#mapReviewRequest(row, responses.get(row.id) ?? null),
    );
  }

  #mapReviewRequest(
    row: ReviewRequestRow,
    providedResponseRow?: ReviewResponseRow | null,
  ): StoredReviewRequest {
    const responseRow = providedResponseRow === undefined
      ? this.#database
          .prepare<[string], ReviewResponseRow>(
            `SELECT outcome, feedback_id, created_at
             FROM review_responses WHERE review_request_id = ?`,
          )
          .get(row.id)
      : providedResponseRow;
    const linkedFeedback = responseRow?.feedback_id === null || !responseRow
      ? undefined
      : this.#database
          .prepare<[string], FeedbackSubmissionRow>(
            `SELECT fs.*, rr.review_request_id
             FROM feedback_submissions fs
             LEFT JOIN review_responses rr ON rr.feedback_id = fs.id
             WHERE fs.id = ?`,
          )
          .get(responseRow.feedback_id);
    const storedFeedback = linkedFeedback
      ? this.#mapFeedbackSubmission(linkedFeedback)
      : undefined;
    const response: ReviewResponse | null = responseRow
      ? {
          outcome: responseRow.outcome as ReviewResponse["outcome"],
          message: storedFeedback?.generalMessage ?? "",
          ...projectReviewFeedbackItems(storedFeedback?.comments ?? []),
          ...(storedFeedback === undefined
            ? {}
            : { feedbackId: storedFeedback.id }),
          createdAt: responseRow.created_at,
        }
      : null;
    validateReviewRequestRow(row, response);
    return {
      id: row.id,
      documentId: row.document_id,
      documentRevision: row.document_revision,
      documentContentHash: row.document_content_hash,
      kind: row.kind as StoredReviewRequest["kind"],
      requestMessage: row.request_message,
      status: row.status as StoredReviewRequest["status"],
      response,
      staleAt: row.stale_at,
      createdAt: row.created_at,
    };
  }
}

function migrate(database: Database.Database): void {
  const rawVersion = database.pragma("user_version", { simple: true });
  if (typeof rawVersion !== "number" || !Number.isSafeInteger(rawVersion)) {
    throw new Error("could not determine SQLite catalog schema version");
  }
  if (rawVersion > SQLITE_SCHEMA_VERSION) {
    throw new Error(`unsupported SQLite catalog schema ${rawVersion}`);
  }
  if (rawVersion < 1) {
    database.transaction(() => {
      database.exec(INITIAL_SCHEMA);
      database.pragma(`user_version = ${SQLITE_SCHEMA_VERSION}`);
    })();
    return;
  }
  if (rawVersion < 2) {
    database.transaction(() => {
      database.exec(
        "ALTER TABLE documents ADD COLUMN storage_kind TEXT NOT NULL DEFAULT 'reference' CHECK (storage_kind IN ('reference', 'managed'))",
      );
      database.exec("ALTER TABLE documents ADD COLUMN source_path TEXT");
      database.pragma("user_version = 2");
    })();
  }
  if (rawVersion < 3) {
    database.transaction(() => {
      database.exec(
        `CREATE TABLE IF NOT EXISTS document_source_links (
           document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
           id TEXT NOT NULL,
           href TEXT NOT NULL,
           workspace_path TEXT NOT NULL,
           PRIMARY KEY (document_id, id),
           UNIQUE (document_id, href)
         ) STRICT`,
      );
      database.pragma("user_version = 3");
    })();
  }
  if (rawVersion < 4) {
    database.transaction(() => {
      database.exec(
        `CREATE TABLE IF NOT EXISTS review_requests (
           id TEXT PRIMARY KEY,
           document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE RESTRICT,
           document_revision INTEGER NOT NULL CHECK (document_revision > 0),
           document_content_hash TEXT NOT NULL,
           kind TEXT NOT NULL CHECK (kind IN ('plan-decision')),
           request_message TEXT NOT NULL,
           status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'changes_requested', 'rejected', 'stale')),
           stale_at TEXT,
           created_at TEXT NOT NULL
         ) STRICT;
         CREATE TABLE IF NOT EXISTS review_responses (
           review_request_id TEXT PRIMARY KEY REFERENCES review_requests(id) ON DELETE CASCADE,
           outcome TEXT NOT NULL CHECK (outcome IN ('approved', 'changes_requested', 'rejected')),
           message TEXT NOT NULL,
           created_at TEXT NOT NULL
         ) STRICT;
         CREATE UNIQUE INDEX IF NOT EXISTS review_requests_pending_document_idx
           ON review_requests(document_id) WHERE status = 'pending';
         CREATE INDEX IF NOT EXISTS review_requests_document_idx
           ON review_requests(document_id, created_at DESC);
         CREATE INDEX IF NOT EXISTS review_requests_status_idx
           ON review_requests(status, created_at DESC);`,
      );
      database.pragma("user_version = 4");
    })();
  }
  if (rawVersion < 5) {
    database.transaction(() => {
      database.exec(
        `CREATE TABLE review_requests_v5 (
           id TEXT PRIMARY KEY,
           document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE RESTRICT,
           document_revision INTEGER NOT NULL CHECK (document_revision > 0),
           document_content_hash TEXT NOT NULL,
           kind TEXT NOT NULL CHECK (kind IN ('plan-decision', 'change-decision')),
           request_message TEXT NOT NULL,
           status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'changes_requested', 'rejected', 'stale')),
           stale_at TEXT,
           created_at TEXT NOT NULL
         ) STRICT;
         CREATE TABLE review_responses_v5 (
           review_request_id TEXT PRIMARY KEY REFERENCES review_requests_v5(id) ON DELETE CASCADE,
           outcome TEXT NOT NULL CHECK (outcome IN ('approved', 'changes_requested', 'rejected')),
           message TEXT NOT NULL,
           created_at TEXT NOT NULL
         ) STRICT;
         INSERT INTO review_requests_v5 SELECT * FROM review_requests;
         INSERT INTO review_responses_v5 (
           review_request_id, outcome, message, created_at
         ) SELECT review_request_id, outcome, message, created_at
           FROM review_responses;
         DROP TABLE review_responses;
         DROP TABLE review_requests;
         ALTER TABLE review_requests_v5 RENAME TO review_requests;
         ALTER TABLE review_responses_v5 RENAME TO review_responses;
         CREATE UNIQUE INDEX review_requests_pending_document_idx
           ON review_requests(document_id) WHERE status = 'pending';
         CREATE INDEX review_requests_document_idx
           ON review_requests(document_id, created_at DESC);
         CREATE INDEX review_requests_status_idx
           ON review_requests(status, created_at DESC);`,
      );
      database.pragma("user_version = 5");
    })();
  }
  if (rawVersion < 6) {
    database.transaction(() => {
      database.exec("ALTER TABLE review_responses ADD COLUMN items_json TEXT");
      database.pragma("user_version = 6");
    })();
  }
  if (rawVersion < 7) {
    database.transaction(() => {
      database.exec(
        `CREATE TABLE IF NOT EXISTS workspace_repositories (
           workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
           repository_key TEXT NOT NULL,
           repository_name TEXT NOT NULL
         ) STRICT;
         CREATE TABLE IF NOT EXISTS projects (
           id TEXT PRIMARY KEY,
           repository_key TEXT NOT NULL,
           repository_name TEXT NOT NULL,
           task_key TEXT NOT NULL DEFAULT '',
           feature_name TEXT,
           created_at TEXT NOT NULL,
           updated_at TEXT NOT NULL,
           UNIQUE (repository_key, task_key)
         ) STRICT;
         CREATE TABLE IF NOT EXISTS document_projects (
           document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
           project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT
         ) STRICT;`,
      );
      const workspaces = database
        .prepare<[], { id: string; name: string; root: string }>(
          "SELECT id, name, root FROM workspaces ORDER BY id",
        )
        .all();
      const saveRepository = database.prepare(
        `INSERT INTO workspace_repositories (
           workspace_id, repository_key, repository_name
         ) VALUES (?, ?, ?)
         ON CONFLICT(workspace_id) DO NOTHING`,
      );
      for (const workspace of workspaces) {
        saveRepository.run(
          workspace.id,
          localRepositoryKey(workspace.root),
          workspace.name,
        );
      }
      const documents = database
        .prepare<[], {
          id: string;
          task_id: string | null;
          created_at: string;
          updated_at: string;
          repository_key: string;
          repository_name: string;
        }>(
          `SELECT d.id, d.task_id, d.created_at, d.updated_at,
                  wr.repository_key, wr.repository_name
           FROM documents d
           JOIN workspace_repositories wr ON wr.workspace_id = d.workspace_id
           ORDER BY d.id`,
        )
        .all();
      const saveProject = database.prepare(
        `INSERT OR IGNORE INTO projects (
           id, repository_key, repository_name, task_key, feature_name,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, NULL, ?, ?)`,
      );
      const mapDocument = database.prepare(
        `INSERT INTO document_projects (document_id, project_id) VALUES (?, ?)
         ON CONFLICT(document_id) DO NOTHING`,
      );
      for (const document of documents) {
        const taskKey = document.task_id?.trim().toUpperCase() ?? "";
        const id = projectId(document.repository_key, taskKey);
        saveProject.run(
          id,
          document.repository_key,
          document.repository_name,
          taskKey,
          document.created_at,
          document.updated_at,
        );
        mapDocument.run(document.id, id);
      }
      database.pragma("user_version = 7");
    })();
  }
  if (rawVersion < 8) {
    database.transaction(() => {
      database.exec(
        `CREATE TABLE review_requests_v8 (
           id TEXT PRIMARY KEY,
           document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE RESTRICT,
           document_revision INTEGER NOT NULL CHECK (document_revision > 0),
           document_content_hash TEXT NOT NULL,
           kind TEXT NOT NULL CHECK (kind IN ('plan-decision', 'change-decision')),
           request_message TEXT NOT NULL,
           status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'changes_requested', 'rejected', 'superseded', 'stale')),
           stale_at TEXT,
           created_at TEXT NOT NULL
         ) STRICT;
         CREATE TABLE review_responses_v8 (
           review_request_id TEXT PRIMARY KEY REFERENCES review_requests_v8(id) ON DELETE CASCADE,
           outcome TEXT NOT NULL CHECK (outcome IN ('approved', 'changes_requested', 'rejected', 'superseded')),
           message TEXT NOT NULL,
           items_json TEXT,
           created_at TEXT NOT NULL
         ) STRICT;
         INSERT INTO review_requests_v8 SELECT * FROM review_requests;
         INSERT INTO review_responses_v8 (
           review_request_id, outcome, message, items_json, created_at
         ) SELECT review_request_id, outcome, message, items_json, created_at
           FROM review_responses;
         DROP TABLE review_responses;
         DROP TABLE review_requests;
         ALTER TABLE review_requests_v8 RENAME TO review_requests;
         ALTER TABLE review_responses_v8 RENAME TO review_responses;
         CREATE UNIQUE INDEX review_requests_pending_document_idx
           ON review_requests(document_id) WHERE status = 'pending';
         CREATE INDEX review_requests_document_idx
           ON review_requests(document_id, created_at DESC);
         CREATE INDEX review_requests_status_idx
           ON review_requests(status, created_at DESC);`,
      );
      database.pragma("user_version = 8");
    })();
  }
  if (rawVersion < 9) {
    database.transaction(() => {
      database.exec(
        `CREATE TABLE spaces (
           id TEXT PRIMARY KEY,
           name TEXT NOT NULL
         ) STRICT;
         CREATE TABLE space_matchers (
           space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
           kind TEXT NOT NULL CHECK (kind IN ('repository', 'repository-namespace', 'tag')),
           value TEXT NOT NULL,
           PRIMARY KEY (space_id, kind, value)
         ) STRICT;
         CREATE INDEX workspace_repositories_key_idx
           ON workspace_repositories(repository_key);
         CREATE INDEX space_matchers_lookup_idx
           ON space_matchers(space_id, kind, value);`,
      );
      database.pragma("user_version = 9");
    })();
  }
  if (rawVersion < 10) {
    database.transaction(() => {
      const legacyResponses = database
        .prepare<[], LegacyReviewResponseRow>(
          `SELECT rr.review_request_id, rr.outcome, rr.message, rr.items_json,
                  rr.created_at, rq.document_id, rq.document_revision,
                  rq.document_content_hash
           FROM review_responses rr
           JOIN review_requests rq ON rq.id = rr.review_request_id
           ORDER BY rr.review_request_id`,
        )
        .all();
      const normalized = legacyResponses.map((row) => {
        if (
          !isReviewOutcome(row.outcome) ||
          !isValidReviewMessage(row.message) ||
          !isDate(row.created_at) ||
          !/^review-[a-f0-9]{20}$/.test(row.review_request_id) ||
          !/^doc-[a-f0-9]{20}$/.test(row.document_id) ||
          !isPositiveInteger(row.document_revision) ||
          !/^[a-f0-9]{64}$/.test(row.document_content_hash)
        ) {
          throw new Error(`invalid legacy review response ${row.review_request_id}`);
        }
        const { items } = parseReviewFeedbackItems(row.items_json);
        return { row, items: items ?? [] };
      });

      database.exec(
        `CREATE TABLE feedback_submissions (
           id TEXT PRIMARY KEY,
           document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
           document_revision INTEGER NOT NULL CHECK (document_revision > 0),
           document_content_hash TEXT NOT NULL,
           general_message TEXT,
           created_at TEXT NOT NULL
         ) STRICT;
         CREATE TABLE feedback_comments (
           submission_id TEXT NOT NULL REFERENCES feedback_submissions(id) ON DELETE CASCADE,
           id TEXT NOT NULL,
           ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
           intent TEXT NOT NULL CHECK (intent IN ('feedback', 'todo')),
           anchor_kind TEXT NOT NULL CHECK (anchor_kind IN ('markdown-v1', 'diff-file-v1', 'diff-lines-v1')),
           anchor_json TEXT NOT NULL,
           message TEXT NOT NULL,
           PRIMARY KEY (submission_id, id),
           UNIQUE (submission_id, ordinal)
         ) STRICT;
         CREATE TABLE review_responses_v10 (
           review_request_id TEXT PRIMARY KEY REFERENCES review_requests(id) ON DELETE CASCADE,
           outcome TEXT NOT NULL CHECK (outcome IN ('approved', 'changes_requested', 'rejected', 'superseded')),
           feedback_id TEXT UNIQUE REFERENCES feedback_submissions(id) ON DELETE RESTRICT,
           created_at TEXT NOT NULL
         ) STRICT;`,
      );

      const saveSubmission = database.prepare(
        `INSERT INTO feedback_submissions (
           id, document_id, document_revision, document_content_hash,
           general_message, created_at
         ) VALUES (?, ?, ?, ?, ?, ?)`,
      );
      const saveComment = database.prepare(
        `INSERT INTO feedback_comments (
           submission_id, id, ordinal, intent, anchor_kind, anchor_json, message
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const saveResponse = database.prepare(
        `INSERT INTO review_responses_v10 (
           review_request_id, outcome, feedback_id, created_at
         ) VALUES (?, ?, ?, ?)`,
      );

      for (const { row, items } of normalized) {
        const hasMessage = row.message.trim() !== "";
        const feedbackId = hasMessage || items.length > 0
          ? legacyFeedbackId(row.review_request_id)
          : null;
        if (feedbackId !== null) {
          saveSubmission.run(
            feedbackId,
            row.document_id,
            row.document_revision,
            row.document_content_hash,
            hasMessage ? row.message : null,
            row.created_at,
          );
          for (const [ordinal, item] of items.entries()) {
            const anchor: FeedbackAnchor = item.line === undefined
              ? { kind: "diff-file-v1", path: item.path }
              : {
                  kind: "diff-lines-v1",
                  path: item.path,
                  hunkId: item.hunkId!,
                  side: item.side!,
                  line: item.line,
                  ...(item.endLine === undefined
                    ? {}
                    : { endLine: item.endLine }),
                };
            saveComment.run(
              feedbackId,
              item.id,
              ordinal,
              item.kind,
              anchor.kind,
              JSON.stringify(anchor),
              item.message,
            );
          }
        }
        saveResponse.run(
          row.review_request_id,
          row.outcome,
          feedbackId,
          row.created_at,
        );
      }

      database.exec(
        `DROP TABLE review_responses;
         ALTER TABLE review_responses_v10 RENAME TO review_responses;
         CREATE INDEX feedback_submissions_document_idx
           ON feedback_submissions(document_id, document_revision, created_at DESC, id DESC);`,
      );
      database.pragma("user_version = 10");
    })();
  }
  if (rawVersion < 11) {
    database.transaction(() => {
      database.exec(DOCUMENT_COMMENTS_SCHEMA);
      database.pragma("user_version = 11");
    })();
  }
}

function feedbackFromReviewResponse(
  request: StoredReviewRequest,
  response: ReviewResponse,
): StoredFeedbackSubmission | undefined {
  const items = response.items ?? [];
  const hasMessage = response.message.trim() !== "";
  if (!hasMessage && items.length === 0) return undefined;
  return {
    id: response.feedbackId ?? legacyFeedbackId(request.id),
    documentId: request.documentId,
    documentRevision: request.documentRevision,
    documentContentHash: request.documentContentHash,
    ...(hasMessage ? { generalMessage: response.message } : {}),
    comments: items.map((item): FeedbackComment => ({
      id: item.id,
      intent: item.kind,
      anchor: item.line === undefined
        ? { kind: "diff-file-v1", path: item.path }
        : {
            kind: "diff-lines-v1",
            path: item.path,
            hunkId: item.hunkId!,
            side: item.side!,
            line: item.line,
            ...(item.endLine === undefined ? {} : { endLine: item.endLine }),
          },
      message: item.message,
    })),
    createdAt: response.createdAt,
  };
}

function projectReviewFeedbackItems(
  comments: readonly FeedbackComment[],
): { items?: ReviewFeedbackItem[] } {
  const items = comments.flatMap((comment): ReviewFeedbackItem[] => {
    if (comment.anchor.kind === "markdown-v1") return [];
    if (comment.anchor.kind === "diff-file-v1") {
      return [{
        id: comment.id.replace(/^comment-/, "feedback-"),
        kind: comment.intent,
        path: comment.anchor.path,
        message: comment.message,
      }];
    }
    if (comment.intent === "todo") return [];
    return [{
      id: comment.id.replace(/^comment-/, "feedback-"),
      kind: comment.intent,
      path: comment.anchor.path,
      hunkId: comment.anchor.hunkId,
      side: comment.anchor.side,
      line: comment.anchor.line,
      ...(comment.anchor.endLine === undefined
        ? {}
        : { endLine: comment.anchor.endLine }),
      message: comment.message,
    }];
  });
  return items.length === 0 ? {} : { items };
}

function sameStoredFeedback(
  left: StoredFeedbackSubmission,
  right: StoredFeedbackSubmission,
): boolean {
  const { reviewRequestId: _leftReview, ...leftComparable } = left;
  const { reviewRequestId: _rightReview, ...rightComparable } = right;
  return JSON.stringify(leftComparable) === JSON.stringify(rightComparable);
}

function validateSpaceRow(
  row: SpaceRow,
  matcherRows: SpaceMatcherRow[],
): Space {
  if (
    !/^[a-z0-9][a-z0-9-]{0,63}$/.test(row.id) ||
    row.name.trim() === "" ||
    row.name !== row.name.trim() ||
    /[\u0000-\u001f\u007f]/.test(row.name) ||
    matcherRows.length === 0 ||
    matcherRows.some(
      ({ kind, value }) =>
        !isSpaceMatcherKind(kind) || value.trim() === "" || value !== value.trim(),
    )
  ) {
    throw new Error(`invalid space row ${row.id}`);
  }
  return {
    id: row.id,
    name: row.name,
    matchers: matcherRows.map(({ kind, value }) => ({ kind, value }) as SpaceMatcher),
  };
}

function compareSpaces(left: Space, right: Space): number {
  const leftName = left.name.toLowerCase();
  const rightName = right.name.toLowerCase();
  return compareText(leftName, rightName) || compareText(left.id, right.id);
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function validateWorkspaceRow(
  row: WorkspaceRow,
  artifactRoots: string[],
): Workspace {
  if (
    !/^[a-z0-9][a-z0-9-]{0,63}$/.test(row.id) ||
    row.name.trim() === "" ||
    !isAbsolute(row.root) ||
    artifactRoots.length === 0 ||
    artifactRoots.some(
      (artifactRoot) =>
        !isAbsolute(artifactRoot) || !isWithin(row.root, artifactRoot),
    )
  ) {
    throw new Error(`invalid workspace row ${row.id}`);
  }
  return { ...row, artifactRoots };
}

function mapProject(row: ProjectRow): Project {
  if (
    !/^project-[a-f0-9]{20}$/.test(row.id) ||
    row.repository_key.trim() === "" ||
    row.repository_name.trim() === "" ||
    row.task_key.trim() !== row.task_key ||
    (row.feature_name !== null && row.feature_name.trim() === "") ||
    !isDate(row.created_at) ||
    !isDate(row.updated_at)
  ) {
    throw new Error(`invalid project row ${row.id}`);
  }
  return {
    id: row.id,
    repositoryKey: row.repository_key,
    repositoryName: row.repository_name,
    taskKey: row.task_key,
    ...(row.feature_name === null ? {} : { featureName: row.feature_name }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function localRepositoryKey(root: string): string {
  return `local:${createHash("sha256").update(root).digest("hex")}`;
}

function projectId(repositoryKey: string, taskKey: string): string {
  const hash = createHash("sha256")
    .update(repositoryKey)
    .update("\0")
    .update(taskKey)
    .digest("hex")
    .slice(0, 20);
  return `project-${hash}`;
}

function legacyFeedbackId(reviewRequestId: string): string {
  return `feedback-${createHash("sha256")
    .update("review-feedback\0")
    .update(reviewRequestId)
    .digest("hex")
    .slice(0, 20)}`;
}

function validateDocumentRow(
  row: DocumentRow,
  tags: string[],
  sourceLinks: DocumentSourceLink[],
): void {
  if (
    !/^doc-[a-f0-9]{20}$/.test(row.id) ||
    !/^[a-z0-9][a-z0-9-]{0,63}$/.test(row.workspace_id) ||
    !/^project-[a-f0-9]{20}$/.test(row.project_id) ||
    row.project_repository_name.trim() === "" ||
    row.project_task_key.trim() !== row.project_task_key ||
    (row.project_feature_name !== null &&
      row.project_feature_name.trim() === "") ||
    (row.task_id !== null && row.task_id.trim() === "") ||
    (row.producer !== null && row.producer.trim() === "") ||
    !isDocumentKind(row.kind) ||
    row.title.trim() === "" ||
    (row.storage_kind !== "reference" && row.storage_kind !== "managed") ||
    !isAbsolute(row.path) ||
    extname(row.path).toLowerCase() !== ".md" ||
    !isAttention(row.attention) ||
    (row.storage_kind === "reference" && row.source_path !== null) ||
    (row.storage_kind === "managed" &&
      (row.source_path === null ||
        !isAbsolute(row.source_path) ||
        extname(row.source_path).toLowerCase() !== ".md")) ||
    !/^[a-f0-9]{64}$/.test(row.content_hash) ||
    !isPositiveInteger(row.revision) ||
    !isProgressRevision(row.opened_revision, row.revision) ||
    !isProgressRevision(row.completed_revision, row.revision) ||
    !isNullableDate(row.archived_at) ||
    !isNullableDate(row.missing_at) ||
    !isDate(row.created_at) ||
    !isDate(row.updated_at) ||
    tags.some((tag) => !/^[a-z0-9][a-z0-9._/-]{0,63}$/.test(tag)) ||
    sourceLinks.some(
      ({ id, href, workspacePath }) =>
        !/^source-[a-f0-9]{20}$/.test(id) ||
        href === "" ||
        href.length > 4096 ||
        !isSafeRelativePath(workspacePath),
    )
  ) {
    throw new Error(`invalid document row ${row.id}`);
  }
}

function mapFeedbackCommentRow(row: FeedbackCommentRow): FeedbackComment {
  let anchor: unknown;
  try {
    anchor = JSON.parse(row.anchor_json);
  } catch {
    throw new Error(`invalid stored feedback comment ${row.id}`);
  }
  const comment = {
    id: row.id,
    intent: row.intent,
    anchor,
    message: row.message,
  };
  if (
    !Number.isSafeInteger(row.ordinal) ||
    row.ordinal < 0 ||
    !isValidFeedbackComment(comment) ||
    comment.anchor.kind !== row.anchor_kind
  ) {
    throw new Error(`invalid stored feedback comment ${row.id}`);
  }
  return structuredClone(comment) as FeedbackComment;
}

function validateFeedbackSubmission(submission: StoredFeedbackSubmission): void {
  if (
    !/^feedback-[a-f0-9]{20}$/.test(submission.id) ||
    !/^doc-[a-f0-9]{20}$/.test(submission.documentId) ||
    !isPositiveInteger(submission.documentRevision) ||
    !/^[a-f0-9]{64}$/.test(submission.documentContentHash) ||
    (submission.generalMessage !== undefined &&
      (!isValidFeedbackMessage(submission.generalMessage, 16 * 1024) ||
        submission.generalMessage.trim() === "")) ||
    !Array.isArray(submission.comments) ||
    submission.comments.length > 32 ||
    (submission.generalMessage === undefined && submission.comments.length === 0) ||
    !submission.comments.every(isValidFeedbackComment) ||
    new Set(submission.comments.map(({ id }) => id)).size !==
      submission.comments.length ||
    (submission.reviewRequestId !== undefined &&
      !/^review-[a-f0-9]{20}$/.test(submission.reviewRequestId)) ||
    !isDate(submission.createdAt)
  ) {
    throw new Error(`invalid feedback submission ${submission.id}`);
  }
}

function isValidFeedbackComment(value: unknown): value is FeedbackComment {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const comment = value as Record<string, unknown>;
  return Object.keys(comment).every((key) =>
    ["id", "intent", "anchor", "message"].includes(key)
  ) &&
    typeof comment.id === "string" &&
    /^(?:comment|feedback)-[a-f0-9]{20}$/.test(comment.id) &&
    (comment.intent === "feedback" || comment.intent === "todo") &&
    isValidFeedbackAnchor(comment.anchor) &&
    typeof comment.message === "string" &&
    comment.message.trim() !== "" &&
    isValidFeedbackMessage(comment.message, 512);
}

function isValidFeedbackAnchor(value: unknown): value is FeedbackAnchor {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const anchor = value as Record<string, unknown>;
  if (anchor.kind === "markdown-v1") {
    return hasOnlyRecordKeys(anchor, [
      "kind",
      "start",
      "end",
      "exact",
      "prefix",
      "suffix",
    ]) &&
      isValidMarkdownSourcePoint(anchor.start) &&
      isValidMarkdownSourcePoint(anchor.end) &&
      anchor.end.offset > anchor.start.offset &&
      typeof anchor.exact === "string" &&
      anchor.exact.length > 0 &&
      anchor.exact.length <= 4_096 &&
      typeof anchor.prefix === "string" &&
      anchor.prefix.length <= 128 &&
      typeof anchor.suffix === "string" &&
      anchor.suffix.length <= 128 &&
      isValidFeedbackMessage(anchor.exact, 4_096) &&
      isValidFeedbackMessage(anchor.prefix, 128) &&
      isValidFeedbackMessage(anchor.suffix, 128);
  }
  if (anchor.kind === "diff-file-v1") {
    return hasOnlyRecordKeys(anchor, ["kind", "path"]) &&
      typeof anchor.path === "string" &&
      anchor.path.length <= 1_024 &&
      isSafeFeedbackPath(anchor.path);
  }
  if (anchor.kind === "diff-lines-v1") {
    return hasOnlyRecordKeys(anchor, [
      "kind",
      "path",
      "hunkId",
      "side",
      "line",
      "endLine",
    ]) &&
      typeof anchor.path === "string" &&
      anchor.path.length <= 1_024 &&
      isSafeFeedbackPath(anchor.path) &&
      typeof anchor.hunkId === "string" &&
      /^hunk-[a-f0-9]{16,64}$/.test(anchor.hunkId) &&
      (anchor.side === "old" || anchor.side === "new") &&
      typeof anchor.line === "number" &&
      isPositiveInteger(anchor.line) &&
      (anchor.endLine === undefined ||
        (typeof anchor.endLine === "number" &&
          isPositiveInteger(anchor.endLine) &&
          anchor.endLine >= anchor.line));
  }
  return false;
}

function isValidMarkdownSourcePoint(value: unknown): value is {
  offset: number;
  line: number;
  column: number;
} {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const point = value as Record<string, unknown>;
  return hasOnlyRecordKeys(point, ["offset", "line", "column"]) &&
    typeof point.offset === "number" &&
    Number.isSafeInteger(point.offset) &&
    point.offset >= 0 &&
    typeof point.line === "number" &&
    isPositiveInteger(point.line) &&
    typeof point.column === "number" &&
    isPositiveInteger(point.column);
}

function hasOnlyRecordKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function isValidFeedbackMessage(value: string, maximum: number): boolean {
  return value.length <= maximum &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
}

function validateReviewRequestRow(
  row: ReviewRequestRow,
  response: ReviewResponse | null,
): void {
  const terminal = row.status !== "pending" && row.status !== "stale";
  if (
    !/^review-[a-f0-9]{20}$/.test(row.id) ||
    !/^doc-[a-f0-9]{20}$/.test(row.document_id) ||
    !isPositiveInteger(row.document_revision) ||
    !/^[a-f0-9]{64}$/.test(row.document_content_hash) ||
    !isReviewKind(row.kind) ||
    !isValidReviewMessage(row.request_message) ||
    !isReviewStatus(row.status) ||
    !isNullableDate(row.stale_at) ||
    !isDate(row.created_at) ||
    (row.status === "stale") !== (row.stale_at !== null) ||
    terminal !== (response !== null) ||
    (response !== null &&
      (!isReviewOutcome(response.outcome) ||
        !isValidReviewMessage(response.message) ||
        (response.items !== undefined &&
          !response.items.every(isValidReviewFeedbackItem)) ||
        !isDate(response.createdAt) ||
        response.outcome !== row.status))
  ) {
    throw new Error(`invalid review request row ${row.id}`);
  }
}

function parseReviewFeedbackItems(
  value: string | null,
): { items?: ReviewFeedbackItem[] } {
  if (value === null) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("invalid stored review feedback items");
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length === 0 ||
    parsed.length > 32 ||
    !parsed.every(isValidReviewFeedbackItem)
  ) {
    throw new Error("invalid stored review feedback items");
  }
  return { items: structuredClone(parsed) as ReviewFeedbackItem[] };
}

function isValidReviewFeedbackItem(value: unknown): value is ReviewFeedbackItem {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const item = value as Record<string, unknown>;
  const allowed = new Set([
    "id",
    "kind",
    "path",
    "hunkId",
    "line",
    "endLine",
    "side",
    "message",
  ]);
  return Object.keys(item).every((key) => allowed.has(key)) &&
    typeof item.id === "string" &&
    /^feedback-[a-f0-9]{20}$/.test(item.id) &&
    (item.kind === "feedback" || item.kind === "todo") &&
    typeof item.path === "string" &&
    item.path.length <= 1_024 &&
    isSafeFeedbackPath(item.path) &&
    typeof item.message === "string" &&
    item.message.trim() !== "" &&
    item.message.length <= 512 &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(item.message) &&
    (item.hunkId === undefined ||
      (typeof item.hunkId === "string" && /^hunk-[a-f0-9]{20}$/.test(item.hunkId))) &&
    (item.line === undefined ||
      (typeof item.line === "number" &&
        Number.isSafeInteger(item.line) &&
        item.line > 0)) &&
    (item.endLine === undefined ||
      (typeof item.endLine === "number" &&
        Number.isSafeInteger(item.endLine) &&
        item.endLine > 0)) &&
    (item.side === undefined || item.side === "old" || item.side === "new") &&
    ((item.line === undefined) === (item.side === undefined)) &&
    (item.endLine === undefined ||
      (typeof item.line === "number" && item.endLine > item.line)) &&
    (item.line === undefined || item.hunkId !== undefined) &&
    (item.kind !== "todo" ||
      (item.hunkId === undefined &&
        item.line === undefined &&
        item.endLine === undefined &&
        item.side === undefined));
}

function isSafeFeedbackPath(value: string): boolean {
  if (
    value === "" ||
    value.startsWith("/") ||
    value.startsWith("\\") ||
    /^[A-Za-z]:/.test(value) ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    return false;
  }
  return value
    .replaceAll("\\", "/")
    .split("/")
    .every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

function isValidReviewMessage(value: string): boolean {
  return (
    value.length <= 16 * 1024 &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
  );
}

function isSafeRelativePath(path: string): boolean {
  const normalized = relative(".", path);
  return (
    path !== "" &&
    !isAbsolute(path) &&
    normalized !== ".." &&
    !normalized.startsWith(`..${sep}`) &&
    !isAbsolute(normalized)
  );
}

function isPositiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function isProgressRevision(value: number | null, revision: number): boolean {
  return value === null || (isPositiveInteger(value) && value <= revision);
}

function isNullableDate(value: string | null): boolean {
  return value === null || isDate(value);
}

function isDate(value: string): boolean {
  return !Number.isNaN(Date.parse(value));
}

function isWithin(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return (
    rel === "" ||
    (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel))
  );
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
