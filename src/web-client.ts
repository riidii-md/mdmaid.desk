/* mdmaid.desk web client */

import { mountAnnotationPrototype } from "./web-annotations.js";
import { renderExcalidrawDiagrams } from "./excalidraw-client.js";

import {
  downloadDocumentHtml,
  prepareDocumentExport,
  printDocumentExport,
  type ExportDocument,
  type PreparedDocumentExport,
} from "./document-export.js";

import type {
  BulkDocumentResult,
  ChangeReviewDiff,
  FeedbackSubmissionRegistration,
  PublicDocument,
  PublicFeedbackPage,
  PublicFeedbackSubmission,
  PublicReviewRequest,
  PublicSpace,
  PublicWorkspace,
  ReadingStatus,
  ReviewFeedbackItem,
  ReviewOutcome,
} from "./api-types.js";
import type {
  ChangeLineKind,
  ChangeReviewHunk,
  ChangeReviewLine,
} from "./change-review.js";
import type { MarkdownSourceMapV1 } from "mdmaid";
import type { MarkdownFeedbackAnchor } from "./domain.js";

export type WebReadingStatus = ReadingStatus;
export type WebDocument = PublicDocument;
export type WebWorkspace = PublicWorkspace;
export type WebReviewRequest = PublicReviewRequest;
export type WebQueueGrouping = "project" | "tag" | "all";
export type WebContentMode = "docs" | "change-reviews" | "archive";
export type WebMutationAction = "archive" | "restore" | "purge";

export interface WebFilters {
  workspaceId?: string | undefined;
  status?: WebReadingStatus | "all" | undefined;
  search?: string | undefined;
  actionsOnly?: boolean | undefined;
  changeReviewsOnly?: boolean | undefined;
  contentMode?: WebContentMode | undefined;
}

export interface WebProjectQueueSelection {
  filters: WebFilters;
  route: string;
}

export interface WebDiffCell {
  kind: ChangeLineKind;
  line: number | null;
  prefix: string;
  changed: string;
  suffix: string;
}

export interface WebDiffRow {
  old?: WebDiffCell;
  new?: WebDiffCell;
}

export interface WebDiffLineControlModel {
  lineText: string;
  feedbackMarker?: string;
  feedbackLabel?: string;
}

export const WEB_LINE_FEEDBACK_HINT =
  "Line feedback: click + beside a line; Shift-click another same-side line for a range.";

export function webDiffLineControlModel(
  line: number | null,
  side: "old" | "new",
  feedbackEnabled: boolean,
): WebDiffLineControlModel {
  if (line === null) {
    return { lineText: "" };
  }
  const lineText = String(line);
  return feedbackEnabled
    ? {
        lineText,
        feedbackMarker: "+",
        feedbackLabel: `Add feedback on ${side} line ${line}`,
      }
    : { lineText };
}

export type WebSyntaxKind =
  | "plain"
  | "comment"
  | "function"
  | "keyword"
  | "literal"
  | "number"
  | "operator"
  | "property"
  | "string"
  | "type";

export interface WebSyntaxToken {
  kind: WebSyntaxKind;
  text: string;
}

export interface WebMermaidRenderer {
  run(options: { nodes: Element[] }): Promise<void>;
}

export interface DocumentOutlineItem {
  id: string;
  level: number;
  text: string;
}

export interface HeadingPosition {
  id: string;
  top: number;
}

export interface LiveSourceCatalogEvent {
  action: "source-changed" | "source-missing" | "source-restored";
  documentId: string;
  revision: number;
}

export interface WebDocumentGroup {
  key: string;
  label?: string;
  documents: WebDocument[];
}

export interface WebLoadFailure {
  guidance: string;
  liveStatus: string;
  title: string;
}

export interface ReviewDraftStorage {
  readonly length?: number;
  key?(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface WebReviewDraft {
  message: string;
  items: ReviewFeedbackItem[];
}

export interface WebReviewDraftActivation {
  requestId: string;
  resetComposer: true;
  draft: WebReviewDraft;
}

export type WebFeedbackAnchorInput =
  FeedbackSubmissionRegistration["comments"][number]["anchor"];

export interface WebFeedbackCommentDraft {
  id: string;
  intent: "feedback" | "todo";
  anchor: WebFeedbackAnchorInput;
  label: string;
  message: string;
}

export interface WebDocumentFeedbackDraft {
  generalMessage: string;
  comments: WebFeedbackCommentDraft[];
}

interface DocumentHeading {
  id: string;
  tagName: string;
  textContent: string | null;
}

interface PrintTarget {
  print(): void;
}

type SyntaxLanguage =
  | "c-like"
  | "css"
  | "go"
  | "javascript"
  | "json"
  | "markup"
  | "markdown"
  | "python"
  | "ruby"
  | "rust"
  | "shell"
  | "sql"
  | "yaml";

const SYNTAX_LANGUAGE_BY_EXTENSION: Readonly<Record<string, SyntaxLanguage>> = {
  bash: "shell",
  c: "c-like",
  cc: "c-like",
  cjs: "javascript",
  cpp: "c-like",
  cs: "c-like",
  css: "css",
  cts: "javascript",
  go: "go",
  h: "c-like",
  hpp: "c-like",
  htm: "markup",
  html: "markup",
  java: "c-like",
  js: "javascript",
  json: "json",
  jsonc: "json",
  jsx: "javascript",
  kt: "c-like",
  kts: "c-like",
  less: "css",
  md: "markdown",
  markdown: "markdown",
  mjs: "javascript",
  mts: "javascript",
  php: "c-like",
  py: "python",
  rb: "ruby",
  rs: "rust",
  scss: "css",
  sh: "shell",
  sql: "sql",
  svg: "markup",
  swift: "c-like",
  ts: "javascript",
  tsx: "javascript",
  xml: "markup",
  yaml: "yaml",
  yml: "yaml",
  zsh: "shell",
};

const SYNTAX_KEYWORDS: Readonly<Record<SyntaxLanguage, ReadonlySet<string>>> = {
  "c-like": new Set([
    "abstract", "as", "async", "await", "break", "case", "catch", "class",
    "const", "continue", "default", "do", "else", "enum", "extends", "final",
    "finally", "for", "foreach", "if", "implements", "import", "in", "interface",
    "namespace", "new", "override", "package", "private", "protected", "public",
    "return", "static", "struct", "switch", "throw", "throws", "try", "using",
    "var", "while", "yield",
  ]),
  css: new Set(["@import", "@media", "from", "to"]),
  go: new Set([
    "break", "case", "chan", "const", "continue", "default", "defer", "else",
    "fallthrough", "for", "func", "go", "goto", "if", "import", "interface",
    "map", "package", "range", "return", "select", "struct", "switch", "type",
    "var",
  ]),
  javascript: new Set([
    "as", "async", "await", "break", "case", "catch", "class", "const",
    "continue", "debugger", "default", "delete", "do", "else", "export",
    "extends", "finally", "for", "from", "function", "get", "if", "implements",
    "import", "in", "instanceof", "interface", "let", "new", "of", "private",
    "protected", "public", "readonly", "return", "set", "static", "switch",
    "throw", "try", "type", "typeof", "var", "void", "while", "with", "yield",
  ]),
  json: new Set(),
  markdown: new Set(),
  markup: new Set(),
  python: new Set([
    "and", "as", "assert", "async", "await", "break", "class", "continue",
    "def", "del", "elif", "else", "except", "finally", "for", "from", "global",
    "if", "import", "in", "is", "lambda", "nonlocal", "not", "or", "pass",
    "raise", "return", "try", "while", "with", "yield",
  ]),
  ruby: new Set([
    "alias", "begin", "break", "case", "class", "def", "defined", "do", "else",
    "elsif", "end", "ensure", "for", "if", "in", "module", "next", "redo",
    "rescue", "retry", "return", "self", "super", "then", "undef", "unless",
    "until", "when", "while", "yield",
  ]),
  rust: new Set([
    "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else",
    "enum", "extern", "fn", "for", "if", "impl", "in", "let", "loop", "match",
    "mod", "move", "mut", "pub", "ref", "return", "self", "static", "struct",
    "super", "trait", "type", "unsafe", "use", "where", "while",
  ]),
  shell: new Set([
    "case", "do", "done", "elif", "else", "esac", "export", "fi", "for",
    "function", "if", "in", "local", "readonly", "select", "then", "until",
    "while",
  ]),
  sql: new Set([
    "alter", "and", "as", "asc", "begin", "by", "case", "create", "delete",
    "desc", "distinct", "drop", "else", "end", "from", "group", "having",
    "in", "index", "inner", "insert", "into", "is", "join", "left", "limit",
    "not", "null", "offset", "on", "or", "order", "outer", "returning", "right",
    "select", "set", "table", "then", "union", "update", "values", "when", "where",
  ]),
  yaml: new Set(),
};

const SYNTAX_LITERALS = new Set([
  "false", "nil", "none", "null", "true", "undefined",
]);
const SYNTAX_TYPES = new Set([
  "any", "bool", "boolean", "byte", "char", "double", "error", "float",
  "int", "integer", "never", "number", "object", "short", "string", "symbol",
  "unknown", "void",
]);

export function highlightDiffLine(path: string, source: string): WebSyntaxToken[] {
  const basename = path.split("/").at(-1)?.toLowerCase() ?? "";
  const extension = basename.includes(".") ? basename.split(".").at(-1) ?? "" : "";
  const language = basename === "dockerfile" || basename === "makefile"
    ? "shell"
    : SYNTAX_LANGUAGE_BY_EXTENSION[extension];
  if (!language || source === "") {
    return source === "" ? [] : [{ kind: "plain", text: source }];
  }

  const tokens: WebSyntaxToken[] = [];
  const push = (kind: WebSyntaxKind, text: string): void => {
    if (text === "") return;
    const previous = tokens.at(-1);
    if (previous?.kind === kind) previous.text += text;
    else tokens.push({ kind, text });
  };
  const lineComment = language === "python" || language === "ruby" ||
      language === "shell" || language === "yaml"
    ? "#"
    : language === "sql"
      ? "--"
      : language === "javascript" || language === "c-like" ||
          language === "go" || language === "rust"
        ? "//"
        : undefined;
  const keywords = SYNTAX_KEYWORDS[language];
  let cursor = 0;
  while (cursor < source.length) {
    if (lineComment && source.startsWith(lineComment, cursor)) {
      push("comment", source.slice(cursor));
      break;
    }
    if (source.startsWith("/*", cursor)) {
      const close = source.indexOf("*/", cursor + 2);
      const end = close === -1 ? source.length : close + 2;
      push("comment", source.slice(cursor, end));
      cursor = end;
      continue;
    }

    const character = source[cursor] ?? "";
    if (character === '"' || character === "'" || character === "`") {
      let end = cursor + 1;
      while (end < source.length) {
        if (source[end] === "\\") {
          end += 2;
          continue;
        }
        const candidate = source[end];
        end += 1;
        if (candidate === character) break;
      }
      push("string", source.slice(cursor, end));
      cursor = end;
      continue;
    }

    const tail = source.slice(cursor);
    const number = tail.match(/^(?:0[xob][\da-f]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)/i)?.[0];
    if (number) {
      push("number", number);
      cursor += number.length;
      continue;
    }
    const identifier = tail.match(/^[A-Za-z_$][\w$]*/)?.[0];
    if (identifier) {
      const after = source.slice(cursor + identifier.length);
      const normalized = language === "sql" ? identifier.toLowerCase() : identifier;
      let kind: WebSyntaxKind = "plain";
      if (keywords.has(normalized)) kind = "keyword";
      else if (SYNTAX_LITERALS.has(normalized.toLowerCase())) kind = "literal";
      else if (SYNTAX_TYPES.has(normalized.toLowerCase()) || /^[A-Z][\w$]*$/.test(identifier)) {
        kind = "type";
      } else if (/^\s*\(/.test(after)) kind = "function";
      else if (/^\s*:/.test(after)) kind = "property";
      push(kind, identifier);
      cursor += identifier.length;
      continue;
    }
    if (/[{}()[\],;:?=+\-*/%<>!&|^~@]/.test(character)) {
      push("operator", character);
    } else {
      push("plain", character);
    }
    cursor += 1;
  }
  return tokens;
}

interface RenderedDocument {
  document: WebDocument;
  target: "web";
  content: string;
  sourceWitness: string;
  sourceMap: MarkdownSourceMapV1;
  changeReview?: ChangeReviewDiff;
}

interface WebState {
  documents: WebDocument[];
  filters: WebFilters;
  grouping: WebQueueGrouping;
  reviewRequests: WebReviewRequest[];
  selectedDocumentIds: Set<string>;
  selectedId: string | undefined;
  selectedSpace: string | undefined;
  spaces: PublicSpace[];
  workspaces: WebWorkspace[];
}

export interface WebFeedbackAnchor {
  path: string;
  hunkId?: string;
  line?: number;
  endLine?: number;
  side?: "old" | "new";
}

type WebFeedbackDraftAnchor = WebFeedbackAnchor |
  Extract<WebFeedbackAnchorInput, { kind: "markdown-selection-v1" }>;

function isMarkdownFeedbackAnchor(
  anchor: WebFeedbackDraftAnchor,
): anchor is Extract<WebFeedbackAnchorInput, { kind: "markdown-selection-v1" }> {
  return "kind" in anchor && anchor.kind === "markdown-selection-v1";
}

function diffFeedbackAnchorInput(anchor: WebFeedbackAnchor): WebFeedbackAnchorInput {
  return anchor.line === undefined
    ? { kind: "diff-file-v1", path: anchor.path }
    : {
        kind: "diff-lines-v1",
        path: anchor.path,
        hunkId: anchor.hunkId!,
        side: anchor.side!,
        line: anchor.line,
        ...(anchor.endLine === undefined ? {} : { endLine: anchor.endLine }),
      };
}

function draftDiffItems(
  comments: readonly WebFeedbackCommentDraft[],
): ReviewFeedbackItem[] {
  return comments.flatMap((comment) => {
    const anchor = comment.anchor;
    if (anchor.kind === "markdown-selection-v1") return [];
    return [{
      id: comment.id.replace(/^comment-/, "feedback-"),
      kind: comment.intent,
      path: anchor.path,
      ...(anchor.kind === "diff-file-v1"
        ? {}
        : {
            hunkId: anchor.hunkId,
            side: anchor.side,
            line: anchor.line,
            ...(anchor.endLine === undefined ? {} : { endLine: anchor.endLine }),
          }),
      message: comment.message,
    }];
  });
}

function storedDiffItems(
  submissions: readonly PublicFeedbackSubmission[],
): ReviewFeedbackItem[] {
  return submissions.flatMap((submission) => submission.comments.flatMap((comment) => {
    const anchor = comment.anchor;
    if (anchor.kind === "markdown-v1") return [];
    return [{
      id: comment.id.replace(/^comment-/, "feedback-"),
      kind: comment.intent,
      path: anchor.path,
      ...(anchor.kind === "diff-file-v1"
        ? {}
        : {
            hunkId: anchor.hunkId,
            side: anchor.side,
            line: anchor.line,
            ...(anchor.endLine === undefined ? {} : { endLine: anchor.endLine }),
          }),
      message: comment.message,
    }];
  }));
}

function storedFeedbackAnchorLabel(
  comment: PublicFeedbackSubmission["comments"][number],
): string {
  const anchor = comment.anchor;
  if (anchor.kind === "markdown-v1") {
    const lines = anchor.start.line === anchor.end.line
      ? `line ${anchor.start.line}`
      : `lines ${anchor.start.line}-${anchor.end.line}`;
    return `${lines} · “${anchor.exact.slice(0, 160)}”`;
  }
  return feedbackAnchorLabel(anchor.kind === "diff-file-v1"
    ? { path: anchor.path }
    : {
        path: anchor.path,
        hunkId: anchor.hunkId,
        side: anchor.side,
        line: anchor.line,
        ...(anchor.endLine === undefined ? {} : { endLine: anchor.endLine }),
      });
}

class WebApiError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "WebApiError";
  }
}

declare global {
  interface Window {
    mermaid?: {
      initialize(options: Record<string, unknown>): void;
      run(options: { nodes: Element[] }): Promise<void>;
    };
  }
}

export function filterQueue(
  documents: WebDocument[],
  filters: WebFilters,
  reviewRequests: WebReviewRequest[] = [],
): WebDocument[] {
  const terms = (filters.search ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  return documents.filter((document) => {
    const contentMode = filters.contentMode ??
      (filters.changeReviewsOnly === true ? "change-reviews" : "docs");
    if (
      (contentMode === "archive" && document.archivedAt === null) ||
      (contentMode !== "archive" && document.archivedAt !== null)
    ) {
      return false;
    }
    if (
      filters.contentMode !== undefined &&
      contentMode !== "archive" &&
      ((contentMode === "docs" && document.kind === "change-review") ||
        (contentMode === "change-reviews" && document.kind !== "change-review"))
    ) {
      return false;
    }
    if (
      filters.contentMode === undefined &&
      filters.changeReviewsOnly === true &&
      document.kind !== "change-review"
    ) {
      return false;
    }
    if (
      filters.contentMode === undefined &&
      filters.changeReviewsOnly !== true &&
      filters.actionsOnly !== true &&
      document.kind === "change-review"
    ) {
      return false;
    }
    if (
      filters.actionsOnly === true &&
      pendingReviewForDocument(reviewRequests, document.id) === undefined
    ) {
      return false;
    }
    if (
      filters.workspaceId !== undefined &&
      (document.projectId ?? document.workspaceId) !== filters.workspaceId &&
      document.workspaceId !== filters.workspaceId
    ) {
      return false;
    }
    if (
      filters.status !== undefined &&
      filters.status !== "all" &&
      document.status !== filters.status
    ) {
      return false;
    }
    if (terms.length === 0) {
      return true;
    }
    const haystack = [
      document.title,
      document.projectName ?? "",
      document.workspaceId,
      document.taskId ?? "",
      document.producer ?? "",
      document.kind,
      document.storage,
      document.attention,
      ...document.tags,
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

export function bulkDocumentIds(
  documents: WebDocument[],
  filters: WebFilters,
  reviewRequests: WebReviewRequest[] = [],
): string[] {
  return filterQueue(documents, filters, reviewRequests).map(({ id }) => id);
}

export function webMutationConfirmation(
  action: "archive" | "purge",
  count: number,
): { confirmLabel: string; message: string; title: string } {
  const multiple = count !== 1;
  if (action === "archive") {
    return {
      confirmLabel: multiple ? `archive ${count} documents` : "archive document",
      message: multiple
        ? `Archive ${count} documents? You can restore them later from Archive.`
        : "Archive this document? You can restore it later from Archive.",
      title: multiple ? "Archive documents?" : "Archive document?",
    };
  }
  return {
    confirmLabel: multiple ? `purge ${count} documents forever` : "purge document forever",
    message: multiple
      ? `Purge ${count} documents forever? This cannot be undone. Catalog history and managed snapshots will be deleted. Referenced source files will not be deleted.`
      : "Purge this document forever? This cannot be undone. Catalog history and managed snapshots will be deleted. Referenced source files will not be deleted.",
    title: "Purge forever?",
  };
}

export function projectQueueSelection(
  filters: WebFilters,
  workspace: Pick<WebWorkspace, "id" | "route"> | undefined,
): WebProjectQueueSelection {
  return {
    filters: {
      ...filters,
      workspaceId: workspace?.id,
      actionsOnly: filters.actionsOnly === true,
      changeReviewsOnly: filters.changeReviewsOnly === true,
    },
    route: workspace?.route ?? "/",
  };
}

export function workspaceRouteWithState(
  route: string,
  state: {
    selectedSpace?: string | undefined;
    contentMode: WebContentMode;
    actionsOnly: boolean;
  },
): string {
  const url = new URL(route, "http://mdmaid.desk.localhost");
  url.searchParams.delete("space");
  url.searchParams.delete("view");
  url.searchParams.delete("actions");
  if (state.selectedSpace !== undefined) {
    url.searchParams.set("space", state.selectedSpace);
  }
  url.searchParams.set("view", state.contentMode);
  if (state.actionsOnly) {
    url.searchParams.set("actions", "1");
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

export function workspaceQueryState(search: string): {
  selectedSpace?: string;
  contentMode: WebContentMode;
  actionsOnly: boolean;
} {
  const query = new URLSearchParams(search);
  const selectedSpace = query.get("space") ?? undefined;
  return {
    ...(selectedSpace === undefined ? {} : { selectedSpace }),
    contentMode: query.get("view") === "change-reviews"
      ? "change-reviews"
      : query.get("view") === "archive"
        ? "archive"
        : "docs",
    actionsOnly: query.get("actions") === "1",
  };
}

export function projectQueueRoute(
  workspaceId: string | undefined,
  workspaces: readonly WebWorkspace[],
): string {
  return workspaces.find(({ id }) => id === workspaceId)?.route ?? "/";
}

export function queueHistoryState(
  filters: WebFilters,
): { space?: "actions" | "change-reviews" } {
  if (filters.changeReviewsOnly === true) {
    return { space: "change-reviews" };
  }
  return filters.actionsOnly === true ? { space: "actions" } : {};
}

export function documentHistoryState(
  documentId: string,
  filters: WebFilters,
  workspaces: readonly WebWorkspace[],
): { documentId: string; queueRoute: string; space?: "actions" | "change-reviews" } {
  return {
    documentId,
    queueRoute: projectQueueRoute(filters.workspaceId, workspaces),
    ...queueHistoryState(filters),
  };
}

export function projectQueueSelectionForReaderHistory(
  filters: WebFilters,
  historyState: unknown,
  workspaces: readonly WebWorkspace[],
): WebProjectQueueSelection | undefined {
  if (!isRecord(historyState) || typeof historyState.queueRoute !== "string") {
    return undefined;
  }
  return projectQueueSelectionForRoute(
    filters,
    historyState.queueRoute,
    workspaces,
    historyState,
  );
}

export function actionsQueueTransition(
  filters: WebFilters,
  readerOpen: boolean,
  workspaces: readonly WebWorkspace[],
): WebProjectQueueSelection & {
  historyState: { space?: "actions" | "change-reviews" };
  pushHistory: boolean;
} {
  const actionsOnly = filters.actionsOnly !== true;
  const nextFilters = { ...filters, actionsOnly, changeReviewsOnly: false };
  return {
    filters: nextFilters,
    route: projectQueueRoute(filters.workspaceId, workspaces),
    historyState: queueHistoryState(nextFilters),
    pushHistory: readerOpen,
  };
}

export function projectQueueSelectionForRoute(
  filters: WebFilters,
  route: string,
  workspaces: readonly WebWorkspace[],
  historyState?: unknown,
): WebProjectQueueSelection | undefined {
  let selection: WebProjectQueueSelection | undefined;
  if (route === "/") {
    selection = projectQueueSelection(filters, undefined);
  } else {
    const workspace = workspaces.find((candidate) => candidate.route === route);
    if (workspace) {
      selection = projectQueueSelection(filters, workspace);
    } else if (
      /^\/w\/[a-z0-9][a-z0-9-]{0,63}$/.test(route) ||
      /^\/p\/project-[a-f0-9]{20}$/.test(route)
    ) {
      selection = projectQueueSelection(filters, undefined);
    }
  }
  if (!selection || !isRecord(historyState)) {
    return selection;
  }
  if (route === "/" && historyState.space === "change-reviews") {
    return {
      ...selection,
      filters: { ...selection.filters, changeReviewsOnly: true },
    };
  }
  if (historyState.space === "actions") {
    return {
      ...selection,
      filters: { ...selection.filters, actionsOnly: true },
    };
  }
  return selection;
}

export function webDiffRows(hunk: ChangeReviewHunk): WebDiffRow[] {
  const rows: WebDiffRow[] = [];
  for (let index = 0; index < hunk.lines.length; index += 1) {
    const line = hunk.lines[index]!;
    const next = hunk.lines[index + 1];
    if (line.kind === "deletion" && next?.kind === "addition") {
      const segments = webChangedSegments(line.text, next.text);
      rows.push({
        old: diffCell(line, segments.prefix, segments.oldChanged, segments.suffix),
        new: diffCell(next, segments.prefix, segments.newChanged, segments.suffix),
      });
      index += 1;
    } else if (line.kind === "context") {
      rows.push({
        old: diffCell(line, line.text, "", ""),
        new: diffCell(line, line.text, "", ""),
      });
    } else if (line.kind === "deletion") {
      rows.push({ old: diffCell(line, line.text, "", "") });
    } else {
      rows.push({ new: diffCell(line, line.text, "", "") });
    }
  }
  return rows;
}

export function changeReviewApprovalError(
  changeReview: ChangeReviewDiff | undefined,
): string | undefined {
  if (changeReview && changeReview.warnings.length > 0) {
    return "This native diff is incomplete and cannot be approved.";
  }
  if (!changeReview || changeReview.files.length === 0) {
    return "A complete native diff is required before approval.";
  }
  return undefined;
}

function diffCell(
  line: ChangeReviewLine,
  prefix: string,
  changed: string,
  suffix: string,
): WebDiffCell {
  return {
    kind: line.kind,
    line: line.kind === "addition" ? line.newLine : line.oldLine,
    prefix,
    changed,
    suffix,
  };
}

function webChangedSegments(oldText: string, newText: string): {
  prefix: string;
  oldChanged: string;
  newChanged: string;
  suffix: string;
} {
  const oldCharacters = Array.from(oldText);
  const newCharacters = Array.from(newText);
  let prefixLength = 0;
  while (
    prefixLength < oldCharacters.length &&
    prefixLength < newCharacters.length &&
    oldCharacters[prefixLength] === newCharacters[prefixLength]
  ) {
    prefixLength += 1;
  }
  let suffixLength = 0;
  while (
    suffixLength < oldCharacters.length - prefixLength &&
    suffixLength < newCharacters.length - prefixLength &&
    oldCharacters[oldCharacters.length - suffixLength - 1] ===
      newCharacters[newCharacters.length - suffixLength - 1]
  ) {
    suffixLength += 1;
  }
  return {
    prefix: oldCharacters.slice(0, prefixLength).join(""),
    oldChanged: oldCharacters
      .slice(prefixLength, oldCharacters.length - suffixLength)
      .join(""),
    newChanged: newCharacters
      .slice(prefixLength, newCharacters.length - suffixLength)
      .join(""),
    suffix: suffixLength === 0
      ? ""
      : oldCharacters.slice(oldCharacters.length - suffixLength).join(""),
  };
}

export function pendingReviewForDocument(
  reviewRequests: WebReviewRequest[],
  documentId: string,
): WebReviewRequest | undefined {
  return reviewRequests.find(
    (request) =>
      request.documentId === documentId && request.status === "pending",
  );
}

export function pendingDecisionCount(
  reviewRequests: WebReviewRequest[],
): number {
  return reviewRequests.filter(({ status }) => status === "pending").length;
}

export function feedbackAnchorLabel(anchor: WebFeedbackAnchor): string {
  if (anchor.line !== undefined && anchor.side !== undefined) {
    const lines = anchor.endLine === undefined
      ? String(anchor.line)
      : `${anchor.line}-${anchor.endLine}`;
    return `${anchor.path}:${lines} (${anchor.side})`;
  }
  return anchor.hunkId ? `${anchor.path}#${anchor.hunkId}` : anchor.path;
}

export function feedbackAnchorContainsLine(
  feedback: WebFeedbackAnchor,
  anchor: Required<Pick<WebFeedbackAnchor, "path" | "hunkId" | "line" | "side">>,
): boolean {
  return feedback.path === anchor.path &&
    feedback.hunkId === anchor.hunkId &&
    feedback.side === anchor.side &&
    feedback.line !== undefined &&
    feedback.line <= anchor.line &&
    (feedback.endLine ?? feedback.line) >= anchor.line;
}

export function feedbackEndingAtLine<T extends ReviewFeedbackItem>(
  items: readonly T[],
  anchor: Required<Pick<WebFeedbackAnchor, "path" | "hunkId" | "line" | "side">>,
): T[] {
  return items.filter((item) =>
    item.path === anchor.path &&
    item.hunkId === anchor.hunkId &&
    item.side === anchor.side &&
    (item.endLine ?? item.line) === anchor.line
  );
}

export function reviewResponseError(
  outcome: ReviewOutcome,
  message: string,
  items: readonly ReviewFeedbackItem[] = [],
): string | undefined {
  return outcome === "changes_requested" &&
      message.trim() === "" &&
      items.length === 0
    ? "Explain what needs to change."
    : undefined;
}

export function upsertReviewDraftFeedback(
  draft: WebReviewDraft,
  item: ReviewFeedbackItem,
): WebReviewDraft {
  const index = draft.items.findIndex(({ id }) => id === item.id);
  return {
    message: draft.message,
    items: index < 0
      ? [...draft.items, item]
      : draft.items.map((candidate, candidateIndex) =>
        candidateIndex === index ? item : candidate
      ),
  };
}

export function removeReviewDraftFeedback(
  draft: WebReviewDraft,
  itemId: string,
): WebReviewDraft {
  return {
    message: draft.message,
    items: draft.items.filter(({ id }) => id !== itemId),
  };
}

export function reviewFeedbackItemsForOutcome(
  outcome: ReviewOutcome,
  items: readonly ReviewFeedbackItem[],
): ReviewFeedbackItem[] | undefined {
  return (outcome === "changes_requested" || outcome === "approved") &&
      items.length > 0
    ? [...items]
    : undefined;
}

export function loadReviewDraft(
  storage: ReviewDraftStorage,
  request: WebReviewRequest,
): WebReviewDraft {
  const empty = { message: "", items: [] };
  if (request.status !== "pending") {
    return empty;
  }
  try {
    const raw = storage.getItem(reviewDraftStorageKey(request.id));
    if (raw === null) {
      return empty;
    }
    const value: unknown = JSON.parse(raw);
    if (
      !isRecord(value) ||
      !hasOnlyKeys(value, [
        "version",
        "documentId",
        "documentRevision",
        "message",
        "items",
      ]) ||
      value.version !== 1 ||
      value.documentId !== request.documentId ||
      value.documentRevision !== request.documentRevision ||
      typeof value.message !== "string" ||
      value.message.length > 16 * 1024 ||
      !isSafeReviewMessage(value.message) ||
      !Array.isArray(value.items) ||
      value.items.length > 32 ||
      !value.items.every(isStoredReviewFeedbackItem)
    ) {
      return empty;
    }
    return {
      message: value.message,
      items: value.items.map((item) => ({ ...item })),
    };
  } catch {
    return empty;
  }
}

export function activateReviewDraft(
  storage: ReviewDraftStorage,
  request: WebReviewRequest,
  activeRequestId: string | undefined,
): WebReviewDraftActivation | undefined {
  if (request.status !== "pending" || activeRequestId === request.id) {
    return undefined;
  }
  return {
    requestId: request.id,
    resetComposer: true,
    draft: loadReviewDraft(storage, request),
  };
}

export function persistReviewDraft(
  storage: ReviewDraftStorage,
  request: WebReviewRequest,
  draft: WebReviewDraft,
): void {
  const key = reviewDraftStorageKey(request.id);
  if (draft.message === "" && draft.items.length === 0) {
    storage.removeItem(key);
    return;
  }
  storage.setItem(key, JSON.stringify({
    version: 1,
    documentId: request.documentId,
    documentRevision: request.documentRevision,
    message: draft.message,
    items: draft.items,
  }));
}

export function cleanupReviewDrafts(
  storage: ReviewDraftStorage,
  terminalRequestIds: ReadonlySet<string>,
): void {
  if (storage.length === undefined || storage.key === undefined) {
    return;
  }
  const keys = Array.from(
    { length: storage.length },
    (_, index) => storage.key?.(index) ?? null,
  );
  for (const key of keys) {
    if (
      key?.startsWith(REVIEW_DRAFT_STORAGE_PREFIX) &&
      terminalRequestIds.has(key.slice(REVIEW_DRAFT_STORAGE_PREFIX.length))
    ) {
      storage.removeItem(key);
    }
  }
}

function reviewDraftStorageKey(requestId: string): string {
  return `${REVIEW_DRAFT_STORAGE_PREFIX}${requestId}`;
}

const REVIEW_DRAFT_STORAGE_PREFIX = "mdmaid-desk-review-draft:";

const DOCUMENT_FEEDBACK_DRAFT_STORAGE_PREFIX =
  "mdmaid-desk-feedback-draft:";

export function documentFeedbackDraftStorageKey(
  document: Pick<WebDocument, "id" | "revision">,
): string {
  return `${DOCUMENT_FEEDBACK_DRAFT_STORAGE_PREFIX}${document.id}:${document.revision}`;
}

export function markdownSelectionWitness(
  sourceMap: MarkdownSourceMapV1,
  startRef: string,
  startOffset: number,
  endRef: string,
  endOffset: number,
): Extract<WebFeedbackAnchorInput, { kind: "markdown-selection-v1" }> | undefined {
  const startIndex = sourceMap.segments.findIndex(({ ref }) => ref === startRef);
  const endIndex = sourceMap.segments.findIndex(({ ref }) => ref === endRef);
  const start = sourceMap.segments[startIndex];
  const end = sourceMap.segments[endIndex];
  if (
    !start ||
    !end ||
    start.blockRef !== end.blockRef ||
    !Number.isSafeInteger(startOffset) ||
    !Number.isSafeInteger(endOffset) ||
    startOffset < 0 ||
    startOffset > start.text.length ||
    endOffset < 0 ||
    endOffset > end.text.length ||
    (startIndex > endIndex || (startIndex === endIndex && startOffset >= endOffset))
  ) {
    return undefined;
  }
  return {
    kind: "markdown-selection-v1",
    start: { ref: startRef, offset: startOffset },
    end: { ref: endRef, offset: endOffset },
  };
}

export function markdownFeedbackWitness(
  sourceMap: MarkdownSourceMapV1,
  anchor: MarkdownFeedbackAnchor,
): Extract<WebFeedbackAnchorInput, { kind: "markdown-selection-v1" }> | undefined {
  const boundary = (offset: number, end: boolean) => {
    const segment = sourceMap.segments.find((segment) => end
      ? segment.sourceStart.offset < offset && offset <= segment.sourceEnd.offset
      : segment.sourceStart.offset <= offset && offset < segment.sourceEnd.offset);
    if (!segment) return undefined;
    if (segment.mapping === "atomic" &&
        offset !== segment.sourceStart.offset && offset !== segment.sourceEnd.offset) {
      return undefined;
    }
    return {
      ref: segment.ref,
      offset: segment.mapping === "identity"
        ? offset - segment.sourceStart.offset
        : offset === segment.sourceStart.offset ? 0 : segment.text.length,
    };
  };
  const start = boundary(anchor.start.offset, false);
  const end = boundary(anchor.end.offset, true);
  return start && end
    ? markdownSelectionWitness(sourceMap, start.ref, start.offset, end.ref, end.offset)
    : undefined;
}

export function loadDocumentFeedbackDraft(
  storage: ReviewDraftStorage,
  document: Pick<WebDocument, "id" | "revision">,
): WebDocumentFeedbackDraft {
  const empty = { generalMessage: "", comments: [] };
  try {
    const raw = storage.getItem(documentFeedbackDraftStorageKey(document));
    if (raw === null) return empty;
    const value: unknown = JSON.parse(raw);
    if (
      !isRecord(value) ||
      !hasOnlyKeys(value, ["version", "documentId", "documentRevision", "generalMessage", "comments"]) ||
      value.version !== 1 ||
      value.documentId !== document.id ||
      value.documentRevision !== document.revision ||
      typeof value.generalMessage !== "string" ||
      value.generalMessage.length > 16 * 1024 ||
      !isSafeReviewMessage(value.generalMessage) ||
      !Array.isArray(value.comments) ||
      value.comments.length > 32 ||
      !value.comments.every(isStoredDocumentFeedbackComment)
    ) return empty;
    return {
      generalMessage: value.generalMessage,
      comments: value.comments.map((comment) => ({ ...comment })),
    };
  } catch {
    return empty;
  }
}

export function persistDocumentFeedbackDraft(
  storage: ReviewDraftStorage,
  document: Pick<WebDocument, "id" | "revision">,
  draft: WebDocumentFeedbackDraft,
): void {
  const key = documentFeedbackDraftStorageKey(document);
  if (draft.generalMessage === "" && draft.comments.length === 0) {
    storage.removeItem(key);
    return;
  }
  storage.setItem(key, JSON.stringify({
    version: 1,
    documentId: document.id,
    documentRevision: document.revision,
    generalMessage: draft.generalMessage,
    comments: draft.comments,
  }));
}

function isStoredDocumentFeedbackComment(
  value: unknown,
): value is WebFeedbackCommentDraft {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["id", "intent", "anchor", "label", "message"]) ||
    typeof value.id !== "string" ||
    !/^comment-[a-f0-9]{20}$/.test(value.id) ||
    (value.intent !== "feedback" && value.intent !== "todo") ||
    typeof value.label !== "string" ||
    value.label.length > 512 ||
    typeof value.message !== "string" ||
    value.message.trim() === "" ||
    value.message.length > 512 ||
    !isSafeReviewMessage(value.message) ||
    !isRecord(value.anchor)
  ) return false;
  const anchor = value.anchor;
  if (anchor.kind === "markdown-selection-v1") {
    return isStoredSelectionBoundary(anchor.start) &&
      isStoredSelectionBoundary(anchor.end) &&
      hasOnlyKeys(anchor, ["kind", "start", "end"]);
  }
  if (anchor.kind === "diff-file-v1") {
    return hasOnlyKeys(anchor, ["kind", "path"]) &&
      typeof anchor.path === "string" && isSafeReviewPath(anchor.path);
  }
  return anchor.kind === "diff-lines-v1" &&
    hasOnlyKeys(anchor, ["kind", "path", "hunkId", "side", "line", "endLine"]) &&
    typeof anchor.path === "string" && isSafeReviewPath(anchor.path) &&
    typeof anchor.hunkId === "string" && /^hunk-[a-f0-9]{20}$/.test(anchor.hunkId) &&
    (anchor.side === "old" || anchor.side === "new") &&
    typeof anchor.line === "number" && Number.isSafeInteger(anchor.line) && anchor.line > 0 &&
    (anchor.endLine === undefined ||
      (typeof anchor.endLine === "number" && Number.isSafeInteger(anchor.endLine) && anchor.endLine > anchor.line));
}

function isStoredSelectionBoundary(value: unknown): boolean {
  return isRecord(value) && hasOnlyKeys(value, ["ref", "offset"]) &&
    typeof value.ref === "string" && /^m1-s[1-9][0-9]*$/.test(value.ref) &&
    typeof value.offset === "number" && Number.isSafeInteger(value.offset) && value.offset >= 0;
}

function isStoredReviewFeedbackItem(
  value: unknown,
): value is ReviewFeedbackItem {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "id",
      "kind",
      "path",
      "hunkId",
      "line",
      "endLine",
      "side",
      "message",
    ]) ||
    typeof value.id !== "string" ||
    !/^feedback-[a-f0-9]{20}$/.test(value.id) ||
    (value.kind !== "feedback" && value.kind !== "todo") ||
    typeof value.path !== "string" ||
    !isSafeReviewPath(value.path) ||
    typeof value.message !== "string" ||
    value.message.trim() === "" ||
    value.message.length > 512 ||
    !isSafeReviewMessage(value.message) ||
    (value.hunkId !== undefined &&
      (typeof value.hunkId !== "string" ||
        !/^hunk-[a-f0-9]{20}$/.test(value.hunkId))) ||
    (value.line !== undefined &&
      (typeof value.line !== "number" ||
        !Number.isSafeInteger(value.line) ||
        value.line <= 0)) ||
    (value.endLine !== undefined &&
      (typeof value.endLine !== "number" ||
        !Number.isSafeInteger(value.endLine) ||
        value.endLine <= 0)) ||
    (value.side !== undefined && value.side !== "old" && value.side !== "new") ||
    ((value.line === undefined) !== (value.side === undefined)) ||
    (value.endLine !== undefined &&
      (value.line === undefined || value.endLine <= value.line)) ||
    (value.line !== undefined && value.hunkId === undefined) ||
    (value.kind === "todo" &&
      (value.hunkId !== undefined ||
        value.line !== undefined ||
        value.endLine !== undefined ||
        value.side !== undefined))
  ) {
    return false;
  }
  return true;
}

function isSafeReviewMessage(value: string): boolean {
  return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
}

function isSafeReviewPath(value: string): boolean {
  if (
    value === "" ||
    value.length > 1_024 ||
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

export async function renderMermaidNodes(
  renderer: WebMermaidRenderer,
  nodes: Element[],
  onError: (node: Element, error: unknown) => void,
  fontsReady: PromiseLike<unknown> = Promise.resolve(),
): Promise<void> {
  await fontsReady;
  for (const node of nodes) {
    try {
      await renderer.run({ nodes: [node] });
    } catch (error) {
      onError(node, error);
    }
  }
}

export function mermaidErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "object" && error !== null) {
    if (
      "message" in error &&
      typeof error.message === "string" &&
      error.message.trim() !== ""
    ) {
      return error.message;
    }
    if (
      "str" in error &&
      typeof error.str === "string" &&
      error.str.trim() !== ""
    ) {
      return error.str;
    }
  }
  return String(error);
}

export async function withVisibleMermaidLayout(
  container: HTMLElement,
  operation: () => Promise<void>,
): Promise<void> {
  const wasHidden = container.hasAttribute("hidden");
  if (!wasHidden) {
    await operation();
    return;
  }
  const previousVisibility = container.style.visibility;
  container.style.visibility = "hidden";
  container.removeAttribute("hidden");
  try {
    await operation();
  } finally {
    container.setAttribute("hidden", "");
    container.style.visibility = previousVisibility;
  }
}

export function queueCounts(
  documents: WebDocument[],
): Record<"all" | WebReadingStatus, number> {
  return documents.reduce(
    (counts, document) => {
      counts.all += 1;
      counts[document.status] += 1;
      return counts;
    },
    { all: 0, unread: 0, reading: 0, done: 0 },
  );
}

export function queueGroupingPreference(
  value: string | null,
): WebQueueGrouping {
  return value === "tag" || value === "all" || value === "project"
    ? value
    : "project";
}

export function groupQueue(
  documents: WebDocument[],
  grouping: WebQueueGrouping,
  workspaces: WebWorkspace[],
): WebDocumentGroup[] {
  if (grouping === "all") {
    return [{ key: "all", documents }];
  }

  if (grouping === "project") {
    const names = new Map(workspaces.map(({ id, name }) => [id, name]));
    const groups = new Map<string, WebDocumentGroup>();
    for (const document of documents) {
      const projectId = document.projectId ?? document.workspaceId;
      let group = groups.get(projectId);
      if (!group) {
        group = {
          key: `project:${projectId}`,
          label: document.projectName ??
            names.get(document.workspaceId) ??
            document.workspaceId,
          documents: [],
        };
        groups.set(projectId, group);
      }
      group.documents.push(document);
    }
    return [...groups.values()];
  }

  const tagged = new Map<string, WebDocument[]>();
  const untagged: WebDocument[] = [];
  for (const document of documents) {
    if (document.tags.length === 0) {
      untagged.push(document);
      continue;
    }
    for (const tag of new Set(document.tags)) {
      const matches = tagged.get(tag) ?? [];
      matches.push(document);
      tagged.set(tag, matches);
    }
  }
  const groups = [...tagged.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([tag, matches]) => ({
      key: `tag:${tag}`,
      label: `#${tag}`,
      documents: matches,
    }));
  if (untagged.length > 0) {
    groups.push({
      key: "tag:untagged",
      label: "untagged",
      documents: untagged,
    });
  }
  return groups;
}

export function visibleWorkspaces(
  documents: WebDocument[],
  workspaces: WebWorkspace[],
  includeArchived = false,
): WebWorkspace[] {
  const counts = new Map<string, number>();
  const labels = new Map<string, string>();
  const workspaceNames = new Map(workspaces.map(({ id, name }) => [id, name]));
  for (const document of documents) {
    if (includeArchived || document.archivedAt === null) {
      const projectId = document.projectId ?? document.workspaceId;
      counts.set(
        projectId,
        (counts.get(projectId) ?? 0) + 1,
      );
      labels.set(
        projectId,
        document.projectName ??
          workspaceNames.get(document.workspaceId) ??
          document.workspaceId,
      );
    }
  }
  return [...counts].map(([id, documentCount]) => ({
    id,
    name: labels.get(id) ?? id,
    documentCount,
    route: documents.some(({ projectId }) => projectId === id)
      ? `/p/${id}`
      : `/w/${id}`,
  }));
}

function normalizedProjectSearch(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

export function filterProjectChoices(
  projects: WebWorkspace[],
  query: string,
): WebWorkspace[] {
  const needle = normalizedProjectSearch(query);
  if (needle === "") {
    return projects;
  }
  return projects.filter(({ name }) =>
    normalizedProjectSearch(name).includes(needle)
  );
}

export function isSourceMissing(document: WebDocument): boolean {
  return document.missingAt !== null;
}

export function documentOutline(
  headings: readonly DocumentHeading[],
): DocumentOutlineItem[] {
  return headings.flatMap((heading) => {
    const level = /^H([1-6])$/.exec(heading.tagName.toUpperCase())?.[1];
    const text = heading.textContent?.trim() ?? "";
    return heading.id === "" || level === undefined || text === ""
      ? []
      : [{ id: heading.id, level: Number(level), text }];
  });
}

export function documentFragmentId(hash: string): string | undefined {
  if (!hash.startsWith("#") || hash.length === 1) {
    return undefined;
  }
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return undefined;
  }
}

export function parseLiveSourceCatalogEvent(
  data: string,
): LiveSourceCatalogEvent | undefined {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return undefined;
  }
  if (
    !isRecord(value) ||
    !Object.keys(value).every((key) =>
      ["action", "documentId", "revision"].includes(key),
    ) ||
    (value.action !== "source-changed" &&
      value.action !== "source-missing" &&
      value.action !== "source-restored") ||
    typeof value.documentId !== "string" ||
    !/^doc-[a-f0-9]{20}$/.test(value.documentId) ||
    typeof value.revision !== "number" ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 1
  ) {
    return undefined;
  }
  return {
    action: value.action,
    documentId: value.documentId,
    revision: value.revision,
  };
}

export function shouldRefreshWebReader(
  event: LiveSourceCatalogEvent | undefined,
  selectedId: string | undefined,
  renderedRevision: number | undefined,
): boolean {
  return Boolean(
    event &&
      selectedId === event.documentId &&
      (event.action !== "source-changed" ||
        renderedRevision === undefined ||
        event.revision > renderedRevision),
  );
}

export function nearestHeadingPosition(
  headings: readonly HeadingPosition[],
): HeadingPosition | undefined {
  let nearest: HeadingPosition | undefined;
  for (const heading of headings) {
    if (heading.id === "" || heading.top > 24) {
      continue;
    }
    if (!nearest || heading.top > nearest.top) {
      nearest = heading;
    }
  }
  return nearest ? { ...nearest } : undefined;
}

export function sourceModeLabel(
  storage: WebDocument["storage"],
): "live source" | "snapshot" {
  return storage === "reference" ? "live source" : "snapshot";
}

export function requestDocumentPrint(target: PrintTarget): void {
  target.print();
}

export function webLoadFailure(code?: string): WebLoadFailure {
  return code === "unauthorized"
    ? {
        guidance:
          "Run mdmaid-desk web and open the authenticated URL it prints in this browser.",
        liveStatus: "○ session expired",
        title: "Browser session expired",
      }
    : {
        guidance:
          "Check that the local mdmaid.desk service is running, then reload.",
        liveStatus: "○ unavailable",
        title: "Could not load documents",
      };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const allowed = new Set(keys);
  return Object.keys(value).every((key) => allowed.has(key));
}

const WEB_LIVE_EVENTS = [
  "open", "error", "ready", "catalog-invalidated", "preview-invalidated",
] as const;
type WebLiveEvent = typeof WEB_LIVE_EVENTS[number];

function startWebLiveEvents(receive: (type: WebLiveEvent) => void): void {
  const name = "mdmaid-desk-live-events-v1";
  let stop: (() => void) | undefined;

  function start(): void {
    if (stop) return;
    const controller = new AbortController();
    let channel: BroadcastChannel | undefined;
    let source: EventSource | undefined;
    let release: (() => void) | undefined;
    let timer: number | undefined;
    let stopped = false;
    stop = () => {
      stopped = true;
      controller.abort();
      source?.close();
      channel?.close();
      release?.();
      window.clearInterval(timer);
      stop = undefined;
    };

    // Refreshes are short requests. Never fall back to a stream per tab when
    // browser coordination is unavailable or disallowed by privacy settings.
    const poll = (): void => {
      if (stopped || timer !== undefined) return;
      source?.close();
      release?.();
      channel?.close();
      channel = undefined;
      receive("open");
      timer = window.setInterval(() => {
        if (document.visibilityState !== "hidden") receive("ready");
      }, 2000);
    };
    receive("ready");
    try {
      if (!navigator.locks || typeof BroadcastChannel === "undefined" ||
          typeof EventSource === "undefined") {
        poll();
        return;
      }
      channel = new BroadcastChannel(name);
      const send = (type: WebLiveEvent): void => {
        if (stopped) return;
        receive(type);
        channel?.postMessage(type);
      };
      channel.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
        if (stopped) return;
        if (data === "hello") {
          if (source) send(source.readyState === EventSource.OPEN ? "open" : "error");
        } else if (WEB_LIVE_EVENTS.some((type) => type === data)) {
          receive(data as WebLiveEvent);
        }
      });
      channel.postMessage("hello");
      // The browser releases this exclusive origin-scoped lock if its owner
      // closes or crashes, letting another tab take over without a heartbeat.
      void navigator.locks.request(name, { signal: controller.signal }, () =>
        new Promise<void>((resolve) => {
          release = resolve;
          if (stopped) {
            resolve();
            return;
          }
          source = new EventSource("/api/v1/events");
          for (const type of WEB_LIVE_EVENTS) {
            source.addEventListener(type, () => send(type));
          }
        })
      ).catch(() => {
        if (!stopped) poll();
      });
    } catch {
      poll();
    }
  }

  window.addEventListener("pagehide", () => stop?.());
  window.addEventListener("pageshow", start);
  document.addEventListener("freeze", () => stop?.());
  document.addEventListener("resume", start);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") receive("ready");
  });
  start();
}

async function boot(): Promise<void> {
  const initialQuery = workspaceQueryState(location.search);
  const state: WebState = {
    documents: [],
    reviewRequests: [],
    selectedDocumentIds: new Set(),
    filters: {
      status: "all",
      workspaceId:
        document.body.dataset.projectId !== ""
          ? document.body.dataset.projectId
          : document.body.dataset.workspaceId === ""
            ? undefined
            : document.body.dataset.workspaceId,
      search: "",
      contentMode: initialQuery.contentMode,
      actionsOnly: initialQuery.actionsOnly,
    },
    grouping: queueGroupingPreference(
      localStorage.getItem("mdmaid-desk-queue-grouping"),
    ),
    selectedId:
      document.body.dataset.documentId === ""
        ? undefined
        : document.body.dataset.documentId,
    selectedSpace: initialQuery.selectedSpace,
    spaces: [],
    workspaces: [],
  };

  const projectSelect = element("project-select") as HTMLInputElement;
  const projectOptions = element("project-options");
  const docsFilter = element("docs-filter") as HTMLButtonElement;
  const changeReviewsFilter = element("change-reviews-filter") as HTMLButtonElement;
  const archiveFilter = element("archive-filter") as HTMLButtonElement;
  const changeReviewsCount = element("change-reviews-count");
  const actionsFilter = element("actions-filter") as HTMLButtonElement;
  const actionsCount = element("actions-count");
  const pendingDecisions = element("pending-decisions");
  const pendingDecisionsCount = element("pending-decisions-count");
  const spaceSelect = element("space-select") as HTMLSelectElement;
  const workspace = element("workspace");
  const sidebar = element("sidebar");
  const queue = element("document-queue");
  const queueEyebrow = element("queue-eyebrow");
  const queueTitle = element("queue-title");
  const queuePanel = element("queue-panel");
  const reader = element("document-reader");
  const readerContent = element("reader-content");
  const readerEyebrow = element("reader-eyebrow");
  const changeReviewViewer = element("change-review-viewer");
  const changeFileList = element("change-file-list");
  const changeDiffStage = element("change-diff-stage");
  const changePosition = element("change-position");
  const changeFilePrevious = element("change-file-previous") as HTMLButtonElement;
  const changeFileNext = element("change-file-next") as HTMLButtonElement;
  const changeLayout = element("change-layout") as HTMLButtonElement;
  const changeViewDiff = element("change-view-diff") as HTMLButtonElement;
  const changeViewDocument = element("change-view-document") as HTMLButtonElement;
  const readerToc = element("reader-toc");
  const readerTocList = element("reader-toc-list");
  const contentsToggle = element("contents-toggle") as HTMLButtonElement;
  const compactViewport = window.matchMedia("(max-width: 1024px)");
  let contentsPreference: boolean | undefined;
  const readerTitle = element("reader-title");
  const readerMeta = element("reader-meta");
  const initialPreviewDocument = location.pathname.match(/^\/d\/(doc-[a-f0-9]{20})$/)?.[1];
  let initialPreviewId = new URLSearchParams(location.search).get("preview");
  const previewFor = (id: string | undefined): string | undefined =>
    id === initialPreviewDocument && initialPreviewId && /^preview-[a-f0-9]{32}$/.test(initialPreviewId)
      ? initialPreviewId : undefined;
  let previewEnded = false;
  const previewNotice = document.createElement("p");
  previewNotice.id = "live-preview-notice";
  previewNotice.textContent = "Unsaved editor preview";
  previewNotice.hidden = true;
  readerMeta.after(previewNotice);
  const feedbackPanel = element("feedback-panel");
  const feedbackGeneralMessage = element("feedback-general-message") as HTMLTextAreaElement;
  const feedbackError = element("feedback-error");
  const feedbackSend = element("feedback-send") as HTMLButtonElement;
  const feedbackHistoryElement = element("feedback-history");
  const feedbackAddSelection = element("document-feedback-add-selection") as HTMLButtonElement;
  const reviewPanel = element("review-panel");
  const reviewRequestMessage = element("review-request-message");
  const reviewStatus = element("review-status");
  const reviewResponse = element("review-response") as HTMLTextAreaElement;
  const reviewFeedbackSection = element("review-feedback-section");
  const reviewFeedbackList = element("review-feedback-list");
  const reviewFeedbackComposer = element("review-feedback-composer");
  const reviewFeedbackAnchor = element("review-feedback-anchor");
  const reviewFeedbackMessage = element("review-feedback-message") as HTMLTextAreaElement;
  const reviewFeedbackSave = element("review-feedback-save") as HTMLButtonElement;
  const reviewFeedbackCancel = element("review-feedback-cancel") as HTMLButtonElement;
  const reviewFeedbackError = element("review-feedback-error");
  const markdownFeedbackPopup = document.createElement("div");
  markdownFeedbackPopup.id = "document-feedback-popup";
  markdownFeedbackPopup.className = "document-feedback-popup";
  markdownFeedbackPopup.setAttribute("role", "dialog");
  markdownFeedbackPopup.setAttribute("aria-label", "Comments on selected text");
  markdownFeedbackPopup.hidden = true;
  document.body.append(markdownFeedbackPopup);
  const reviewError = element("review-error");
  const reviewActions = element("review-actions");
  const reviewApprove = element("review-approve") as HTMLButtonElement;
  const reviewChanges = element("review-changes") as HTMLButtonElement;
  const reviewReject = element("review-reject") as HTMLButtonElement;
  const reviewSupersede = element("review-supersede") as HTMLButtonElement;
  const markRead = element("mark-read") as HTMLButtonElement;
  const markUnread = element("mark-unread") as HTMLButtonElement;
  const copyLink = element("copy-link") as HTMLButtonElement;
  const print = element("print") as HTMLButtonElement;
  const exportPdf = element("export-pdf") as HTMLButtonElement;
  const exportHtml = element("export-html") as HTMLButtonElement;
  const exportStatus = element("export-status");
  const empty = element("queue-empty");
  const bulkActions = element("bulk-actions");
  const selectVisible = element("select-visible") as HTMLButtonElement;
  const selectionCount = element("selection-count");
  const bulkArchive = element("bulk-archive") as HTMLButtonElement;
  const bulkRestore = element("bulk-restore") as HTMLButtonElement;
  const bulkPurge = element("bulk-purge") as HTMLButtonElement;
  const queueError = element("queue-error");
  const queueErrorTitle = element("queue-error-title");
  const queueErrorGuidance = element("queue-error-guidance");
  const archiveButton = element("archive") as HTMLButtonElement;
  const restoreButton = element("restore") as HTMLButtonElement;
  const purgeButton = element("purge") as HTMLButtonElement;
  const actionDialog = element("document-action-dialog") as HTMLDialogElement;
  const actionDialogTitle = element("document-action-title");
  const actionDialogMessage = element("document-action-message");
  const actionCancel = element("document-action-cancel") as HTMLButtonElement;
  const actionConfirm = element("document-action-confirm") as HTMLButtonElement;
  const archiveUndo = element("archive-undo");
  const archiveUndoMessage = element("archive-undo-message");
  const archiveUndoButton = element("archive-undo-button") as HTMLButtonElement;
  const search = element("search") as HTMLInputElement;
  const live = element("live-status");
  const statusButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-status-filter]"),
  );
  const groupingButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-grouping]"),
  );
  let renderedRevision: number | undefined;
  let renderedSourceWitness: string | undefined;
  let feedbackDraftRevision: number | undefined;
  let renderedChangeReview: ChangeReviewDiff | undefined;
  let renderedSourceMap: MarkdownSourceMapV1 | undefined;
  let changeFileIndex = 0;
  let changeReviewLayout: "unified" | "side-by-side" = "side-by-side";
  let changeReviewView: "diff" | "document" = "diff";
  let feedbackComments: WebFeedbackCommentDraft[] = [];
  let feedbackHistory: PublicFeedbackSubmission[] = [];
  let feedbackDraft: WebFeedbackDraftAnchor | undefined;
  let feedbackRangeStart: WebFeedbackAnchor | undefined;
  let feedbackEditingId: string | undefined;
  let selectedMarkdownWitness:
    | Extract<WebFeedbackAnchorInput, { kind: "markdown-selection-v1" }>
    | undefined;
  let selectedMarkdownLabel = "";
  let markdownPopupMarker: HTMLButtonElement | undefined;
  let markdownPopupFocused = false;
  let markdownPopupTimer: ReturnType<typeof setTimeout> | undefined;
  let markdownFeedbackSignature = "";
  let activeReviewDraftId: string | undefined;
  let renderSequence = 0;
  let loadSequence = 0;
  let catalogRefresh = Promise.resolve();
  let readerReady = false;
  const annotations = mountAnnotationPrototype({
    enabled: true,
    root: readerContent,
    selection: () => {
      captureMarkdownSelection();
      return selectedMarkdownWitness && window.getSelection()?.toString()
        ? { anchor: selectedMarkdownWitness, exact: window.getSelection()!.toString() }
        : undefined;
    },
    comment: (anchor, exact) => openFeedbackComposer(anchor, undefined, undefined, false, exact),
    feedback: () => ({
      history: feedbackHistory,
      drafts: feedbackComments,
      highlights: [
        ...feedbackHistory.filter((s) => s.documentRevision === renderedRevision).flatMap((s) => s.comments.flatMap((c) => {
          const anchor = c.anchor.kind === "markdown-v1" && renderedSourceMap
            ? markdownFeedbackWitness(renderedSourceMap, c.anchor) : undefined;
          return anchor ? [{ id: c.id, message: c.message, anchor, exact: markdownFeedbackRange(anchor)?.toString() ?? "", draft: false }] : [];
        })),
        ...feedbackComments.flatMap((c) => c.anchor.kind === "markdown-selection-v1"
          ? [{ id: c.id, message: c.message, anchor: c.anchor, exact: markdownFeedbackRange(c.anchor)?.toString() ?? "", draft: true }] : []),
      ],
    }),
  });
  let exportBusy = false;
  let refreshAfterExport = false;

  function updateExportAvailability(): void {
    const selected = state.documents.find(({ id }) => id === state.selectedId);
    for (const button of [print, exportPdf, exportHtml]) {
      button.disabled = exportBusy || !readerReady || !selected || isSourceMissing(selected);
    }
  }

  async function exportSelectedDocument(format: "html" | "pdf" | "print"): Promise<void> {
    const id = state.selectedId;
    if (!id || !readerReady || exportBusy) return;
    const sequence = renderSequence;
    const isCurrent = (): boolean => state.selectedId === id && renderSequence === sequence;
    let prepared: PreparedDocumentExport | undefined;
    exportBusy = true;
    updateExportAvailability();
    exportStatus.textContent = "Preparing document and pictures…";
    try {
      const rendered = await api<ExportDocument>(`/api/v1/documents/${id}/export`);
      if (!isCurrent()) return;
      prepared = await prepareDocumentExport(
        rendered,
        document.documentElement.dataset.theme === "dark" ? "dark" : "light",
        annotations.exportDecorator(rendered.document.revision),
      );
      if (!isCurrent()) return;
      if (format === "html") {
        downloadDocumentHtml(prepared);
        exportStatus.textContent = "HTML downloaded.";
      } else {
        exportStatus.textContent = format === "pdf"
          ? "Choose Save as PDF as the destination in the print dialog."
          : "Print dialog open.";
        await printDocumentExport(prepared, () => requestDocumentPrint(window));
        if (isCurrent()) exportStatus.textContent = "Print dialog closed.";
      }
    } catch (error) {
      if (isCurrent()) {
        exportStatus.textContent = error instanceof Error ? error.message : "Could not export document. Try again.";
      }
    } finally {
      prepared?.dispose();
      exportBusy = false;
      updateExportAvailability();
      if (refreshAfterExport) {
        refreshAfterExport = false;
        refreshCatalog();
      }
    }
  }
  let projectPickerOpen = false;
  let highlightedProjectIndex = -1;
  let displayedProjectChoices: Array<WebWorkspace | undefined> = [];
  let pendingMutation: { action: "archive" | "purge"; ids: string[] } | undefined;
  let lastArchivedIds: string[] = [];

  function scopedPath(path: string): string {
    const url = new URL(path, location.origin);
    if (state.selectedSpace !== undefined) {
      url.searchParams.set("space", state.selectedSpace);
    }
    return `${url.pathname}${url.search}${url.hash}`;
  }

  function currentRoute(route = location.pathname): string {
    const result = workspaceRouteWithState(route, {
      selectedSpace: state.selectedSpace,
      contentMode: state.filters.contentMode ?? "docs",
      actionsOnly: state.filters.actionsOnly === true,
    });
    const url = new URL(result, location.origin);
    const id = url.pathname.match(/^\/d\/(doc-[a-f0-9]{20})$/)?.[1];
    const preview = previewFor(id);
    if (preview) url.searchParams.set("preview", preview);
    return url.pathname + url.search + url.hash;
  }

  function currentProjectRoute(): string {
    return projectQueueRoute(
      state.filters.workspaceId,
      [
        ...currentVisibleWorkspaces(),
        ...state.workspaces,
      ],
    );
  }

  function currentVisibleWorkspaces(
    documents: WebDocument[] = state.documents,
    workspaces: WebWorkspace[] = state.workspaces,
  ): WebWorkspace[] {
    return visibleWorkspaces(
      documents,
      workspaces,
      state.filters.contentMode === "archive",
    );
  }

  async function api<T>(
    path: string,
    init: RequestInit = {},
    scoped = true,
  ): Promise<T> {
    if (previewFor(state.selectedId) && init.method && init.method !== "GET") {
      throw new Error("Save and reopen the source before submitting feedback or changing document state");
    }
    const response = await fetch(scoped ? scopedPath(path) : path, {
      ...init,
      headers: {
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        ...init.headers,
      },
    });
    const body = (await response.json()) as
      | { data: T }
      | { error: { code: string; message: string } };
    if (!response.ok || !("data" in body)) {
      if ("error" in body) {
        throw new WebApiError(body.error.code, body.error.message);
      }
      throw new Error("Request failed");
    }
    return body.data;
  }

  function projectInventory(): WebWorkspace[] {
    const selected = state.filters.workspaceId ?? "";
    const projects = currentVisibleWorkspaces();
    if (selected !== "" && !projects.some(({ id }) => id === selected)) {
      const selectedProject = state.workspaces.find(({ id }) => id === selected);
      projects.push({
        id: selected,
        name: selectedProject?.name ?? selected,
        documentCount: 0,
        route: selectedProject?.route ?? `/p/${selected}`,
      });
    }
    return projects;
  }

  function projectChoiceLabel(project?: WebWorkspace): string {
    return project === undefined
      ? `All projects (${state.documents.length})`
      : `${project.name} (${project.documentCount})`;
  }

  function syncProjectSelectionLabel(projects = projectInventory()): void {
    const selected = state.filters.workspaceId;
    const project = selected === undefined
      ? undefined
      : projects.find(({ id }) => id === selected);
    projectSelect.value = projectChoiceLabel(project);
    projectSelect.dataset.projectId = selected ?? "";
  }

  function highlightProjectChoice(index: number): void {
    if (displayedProjectChoices.length === 0) {
      highlightedProjectIndex = -1;
      projectSelect.removeAttribute("aria-activedescendant");
      return;
    }
    highlightedProjectIndex =
      (index + displayedProjectChoices.length) % displayedProjectChoices.length;
    const options = Array.from(
      projectOptions.querySelectorAll<HTMLElement>("[role=option]"),
    );
    for (const [optionIndex, option] of options.entries()) {
      option.classList.toggle(
        "highlighted",
        optionIndex === highlightedProjectIndex,
      );
    }
    const highlighted = options[highlightedProjectIndex];
    if (highlighted) {
      projectSelect.setAttribute("aria-activedescendant", highlighted.id);
      highlighted.scrollIntoView({ block: "nearest" });
    }
  }

  function renderProjectOptions(query: string): void {
    const projects = projectInventory();
    const normalizedQuery = normalizedProjectSearch(query);
    const includeAll = normalizedQuery === "" ||
      normalizedProjectSearch("All projects").includes(normalizedQuery);
    displayedProjectChoices = [
      ...(includeAll ? [undefined] : []),
      ...filterProjectChoices(projects, query),
    ];
    projectOptions.replaceChildren();
    for (const [index, project] of displayedProjectChoices.entries()) {
      const option = document.createElement("span");
      option.id = `project-option-${index}`;
      option.className = "project-option";
      option.setAttribute("role", "option");
      option.setAttribute(
        "aria-selected",
        String((project?.id ?? "") === (state.filters.workspaceId ?? "")),
      );
      option.dataset.projectId = project?.id ?? "";
      option.textContent = projectChoiceLabel(project);
      option.addEventListener("pointerdown", (event) => event.preventDefault());
      option.addEventListener("click", () => selectProjectChoice(project));
      projectOptions.append(option);
    }
    if (displayedProjectChoices.length === 0) {
      const message = document.createElement("span");
      message.className = "project-options-empty";
      message.textContent = "No matching projects";
      projectOptions.append(message);
    }
    highlightProjectChoice(displayedProjectChoices.length === 0 ? -1 : 0);
  }

  function openProjectPicker(): void {
    projectPickerOpen = true;
    projectSelect.value = "";
    projectSelect.setAttribute("aria-expanded", "true");
    projectOptions.removeAttribute("hidden");
    renderProjectOptions("");
  }

  function closeProjectPicker(): void {
    projectPickerOpen = false;
    displayedProjectChoices = [];
    highlightedProjectIndex = -1;
    projectSelect.setAttribute("aria-expanded", "false");
    projectSelect.removeAttribute("aria-activedescendant");
    projectOptions.setAttribute("hidden", "");
    syncProjectSelectionLabel();
  }

  function selectProjectChoice(selected?: WebWorkspace): void {
    const selection = projectQueueSelection(state.filters, selected);
    state.filters = selection.filters;
    state.selectedDocumentIds.clear();
    closeProjectPicker();
    closeReader(false);
    history.pushState({}, "", currentRoute(selection.route));
    render();
    window.scrollTo(0, 0);
  }

  function renderProjects(): void {
    if (projectPickerOpen) {
      renderProjectOptions(projectSelect.value);
    } else {
      syncProjectSelectionLabel();
    }
    const reviewCount = filterQueue(
      state.documents,
      {
        contentMode: "change-reviews",
        workspaceId: state.filters.workspaceId,
        status: "all",
      },
      state.reviewRequests,
    ).length;
    changeReviewsCount.textContent = String(reviewCount);
    changeReviewsFilter.classList.toggle(
      "active",
      state.filters.contentMode === "change-reviews",
    );
    docsFilter.classList.toggle("active", state.filters.contentMode === "docs");
    archiveFilter.classList.toggle(
      "active",
      state.filters.contentMode === "archive",
    );
    changeReviewsFilter.setAttribute(
      "aria-pressed",
      String(state.filters.contentMode === "change-reviews"),
    );
    docsFilter.setAttribute(
      "aria-pressed",
      String(state.filters.contentMode === "docs"),
    );
    archiveFilter.setAttribute(
      "aria-pressed",
      String(state.filters.contentMode === "archive"),
    );
  }

  function renderStatusCounts(): void {
    const source = filterQueue(state.documents, {
      workspaceId: state.filters.workspaceId,
      status: "all",
      actionsOnly: false,
      changeReviewsOnly: state.filters.changeReviewsOnly,
      contentMode: state.filters.contentMode,
    }, state.reviewRequests);
    const counts = queueCounts(source);
    const pendingCount = filterQueue(state.documents, {
      workspaceId: state.filters.workspaceId,
      status: "all",
      actionsOnly: true,
      contentMode: state.filters.contentMode,
    }, state.reviewRequests).length;
    actionsCount.textContent = String(pendingCount);
    actionsFilter.classList.toggle("active", state.filters.actionsOnly === true);
    actionsFilter.setAttribute(
      "aria-pressed",
      String(state.filters.actionsOnly === true),
    );
    for (const button of statusButtons) {
      const status = button.dataset.statusFilter as keyof typeof counts;
      const active = state.filters.actionsOnly !== true && state.filters.status === status;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
      const count = button.querySelector(".count");
      if (count) {
        count.textContent = String(counts[status]);
      }
    }
  }

  function renderPendingDecisions(): void {
    const count = pendingDecisionCount(state.reviewRequests);
    pendingDecisionsCount.textContent = String(count);
    pendingDecisions.toggleAttribute("hidden", count === 0);
  }

  function renderQueue(): void {
    queue.replaceChildren();
    const documents = filterQueue(
      state.documents,
      state.filters,
      state.reviewRequests,
    );
    const changes = state.filters.contentMode === "change-reviews";
    const archived = state.filters.contentMode === "archive";
    queueEyebrow.textContent = archived
      ? "reversible document storage"
      : changes
        ? "implementation review workspace"
        : "persistent reading queue";
    queueTitle.textContent = archived
      ? "Archive"
      : changes
        ? "Change Reviews"
        : "What needs your eyes?";
    const visibleIds = new Set(documents.map(({ id }) => id));
    for (const id of state.selectedDocumentIds) {
      if (!visibleIds.has(id)) {
        state.selectedDocumentIds.delete(id);
      }
    }
    renderBulkActions(documents);
    empty.toggleAttribute("hidden", documents.length !== 0);
    for (const group of groupQueue(documents, state.grouping, state.workspaces)) {
      const grid = document.createElement("div");
      grid.className = "document-group-grid";
      for (const item of group.documents) {
        grid.append(documentCard(item));
      }
      if (group.label === undefined) {
        queue.append(grid);
        continue;
      }
      const section = document.createElement("section");
      section.className = "document-group";
      section.dataset.groupKey = group.key;
      const heading = document.createElement("h2");
      heading.textContent = group.label;
      const count = document.createElement("span");
      count.className = "count";
      count.textContent = String(group.documents.length);
      heading.append(count);
      section.append(heading, grid);
      queue.append(section);
    }
  }

  function renderBulkActions(documents: WebDocument[]): void {
    bulkActions.toggleAttribute("hidden", documents.length === 0);
    const selectedCount = state.selectedDocumentIds.size;
    const allSelected = documents.length > 0 &&
      documents.every(({ id }) => state.selectedDocumentIds.has(id));
    selectVisible.textContent = allSelected
      ? "clear selection"
      : state.filters.workspaceId === undefined
        ? "select all visible"
        : "select all in project";
    selectionCount.textContent = `${selectedCount} selected`;
    bulkArchive.disabled = selectedCount === 0;
    bulkRestore.disabled = selectedCount === 0;
    bulkPurge.disabled = selectedCount === 0;
    bulkArchive.toggleAttribute("hidden", state.filters.contentMode === "archive");
    bulkRestore.toggleAttribute("hidden", state.filters.contentMode !== "archive");
  }

  function documentCard(item: WebDocument): HTMLElement {
    const shell = document.createElement("article");
    shell.className = "document-card-shell";
    const selector = document.createElement("label");
    selector.className = "document-selector";
    selector.title = `Select ${item.title}`;
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = state.selectedDocumentIds.has(item.id);
    checkbox.setAttribute("aria-label", `Select ${item.title}`);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        state.selectedDocumentIds.add(item.id);
      } else {
        state.selectedDocumentIds.delete(item.id);
      }
      renderBulkActions(filterQueue(
        state.documents,
        state.filters,
        state.reviewRequests,
      ));
    });
    selector.append(checkbox);

    const card = document.createElement("button");
    card.type = "button";
    card.className = `document-card status-${item.status}`;
    card.classList.toggle("source-missing", isSourceMissing(item));
    card.dataset.documentId = item.id;
    card.setAttribute("aria-label", `Open ${item.title}`);

    const top = document.createElement("span");
    top.className = "card-topline";
    const status = document.createElement("span");
    status.className = "status-label";
    status.textContent = isSourceMissing(item) ? "source missing" : item.status;
    const context = document.createElement("span");
    context.className = "card-context";
    context.textContent = [
      item.projectName ?? item.workspaceId,
      item.taskId,
      item.kind,
      sourceModeLabel(item.storage),
    ]
      .filter(Boolean)
      .join(" / ");
    top.append(status, context);

    const title = document.createElement("strong");
    title.textContent = item.title;
    const detail = document.createElement("span");
    detail.className = "card-detail";
    detail.textContent = [
      item.producer ? `from ${item.producer}` : "",
      item.attention !== "none" ? item.attention.replaceAll("_", " ") : "",
      `rev ${item.revision}`,
    ]
      .filter(Boolean)
      .join(" · ");
    if (pendingReviewForDocument(state.reviewRequests, item.id)) {
      const action = document.createElement("span");
      action.className = "action-required";
      action.textContent = "action required";
      detail.append(
        document.createTextNode(detail.textContent ? " · " : ""),
        action,
      );
    }
    const tags = document.createElement("span");
    tags.className = "tag-row";
    for (const tag of item.tags) {
      const chip = document.createElement("span");
      chip.className = "tag";
      chip.textContent = `#${tag}`;
      tags.append(chip);
    }

    card.append(top, title, detail, tags);
    card.addEventListener("click", () => void openDocument(item.id));
    shell.append(selector, card);
    return shell;
  }

  function renderGroupingControls(): void {
    for (const button of groupingButtons) {
      const active = button.dataset.grouping === state.grouping;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    }
  }

  function renderReaderLayout(): void {
    const readerOpen = state.selectedId !== undefined;
    const hasContents =
      readerOpen && !readerToc.hidden && readerTocList.childElementCount > 0;
    const contentsOpen =
      hasContents && (contentsPreference ?? !compactViewport.matches);
    workspace.classList.toggle("reader-open", readerOpen);
    workspace.classList.toggle("contents-open", contentsOpen);
    sidebar.toggleAttribute("hidden", !contentsOpen);
    contentsToggle.toggleAttribute("hidden", !hasContents);
    contentsToggle.setAttribute("aria-expanded", String(contentsOpen));
    contentsToggle.textContent = contentsOpen ? "hide contents" : "show contents";
  }

  contentsToggle.addEventListener("click", () => {
    contentsPreference = sidebar.hidden;
    renderReaderLayout();
  });
  compactViewport.addEventListener("change", renderReaderLayout);
  const topbar = document.querySelector<HTMLElement>(".topbar");
  const readerToolbar = document.querySelector<HTMLElement>(".reader-toolbar");
  if (topbar) {
    const observer = new ResizeObserver(() => {
      document.documentElement.style.setProperty(
        "--topbar-height",
        `${Math.ceil(topbar.getBoundingClientRect().height)}px`,
      );
      if (readerToolbar) {
        document.documentElement.style.setProperty(
          "--reader-toolbar-height",
          `${Math.ceil(readerToolbar.getBoundingClientRect().height)}px`,
        );
      }
    });
    observer.observe(topbar);
    if (readerToolbar) observer.observe(readerToolbar);
  }

  function renderBrowserTitle(): void {
    document.title = state.documents.find(({ id }) => id === state.selectedId)
      ?.title ?? "mdmaid.desk";
  }

  function render(): void {
    renderBrowserTitle();
    const preview = Boolean(previewFor(state.selectedId));
    document.body.classList.toggle("live-preview", preview);
    previewNotice.hidden = !preview && !previewEnded;
    renderReaderLayout();
    renderProjects();
    renderStatusCounts();
    renderPendingDecisions();
    renderGroupingControls();
    renderQueue();
  }

  function renderDocumentOutline(): void {
    readerTocList.replaceChildren();
    const outline = readerContent.classList.contains("source-missing") ? [] : documentOutline(
      Array.from(
        readerContent.querySelectorAll<HTMLElement>(
          "h1, h2, h3, h4, h5, h6",
        ),
      ),
    );
    readerToc.toggleAttribute("hidden", outline.length === 0);
    for (const item of outline) {
      const entry = document.createElement("li");
      entry.className = `toc-item toc-level-${item.level}`;
      const link = document.createElement("a");
      link.href = `#${item.id}`;
      link.textContent = item.text;
      link.addEventListener("click", (event) => {
        event.preventDefault();
        document.getElementById(item.id)?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      });
      entry.append(link);
      readerTocList.append(entry);
    }
    renderReaderLayout();
  }

  async function load(
    openSelected = true,
    clearBeforeLoad = true,
  ): Promise<boolean> {
    const sequence = ++loadSequence;
    renderSequence += 1;
    if (clearBeforeLoad) {
      state.documents = [];
      state.workspaces = [];
      state.reviewRequests = [];
      state.selectedDocumentIds.clear();
      readerContent.replaceChildren();
      reader.setAttribute("hidden", "");
      queuePanel.removeAttribute("hidden");
      render();
    }
    const routedFeedbackId = document.body.dataset.feedbackId;
    if (state.selectedId === undefined && routedFeedbackId) {
      const submission = await api<PublicFeedbackSubmission>(
        `/api/v1/feedback/${routedFeedbackId}`,
      );
      state.selectedId = submission.documentId;
      feedbackHistory = [submission];
    }
    let loaded: [WebDocument[], WebWorkspace[], WebReviewRequest[], PublicSpace[]];
    try {
      const documentsPath = state.filters.contentMode === "archive"
        ? "/api/v1/documents?archived=true"
        : "/api/v1/documents";
      loaded = await Promise.all([
        api<WebDocument[]>(documentsPath),
        api<WebWorkspace[]>("/api/v1/workspaces"),
        api<WebReviewRequest[]>("/api/v1/review-requests"),
        api<PublicSpace[]>("/api/v1/spaces", {}, false),
      ]);
    } catch (error) {
      if (sequence !== loadSequence) {
        return false;
      }
      throw error;
    }
    if (sequence !== loadSequence) {
      return false;
    }
    const [documents, workspaces, reviewRequests, spaces] = loaded;
    state.documents = documents;
    state.workspaces = workspaces;
    state.reviewRequests = reviewRequests;
    state.spaces = spaces;
    renderSpaceOptions();
    const navigationWorkspaces = currentVisibleWorkspaces(documents, workspaces);
    if (
      state.filters.workspaceId !== undefined &&
      !navigationWorkspaces.some(({ id }) => id === state.filters.workspaceId) &&
      !workspaces.some(({ id }) => id === state.filters.workspaceId)
    ) {
      state.filters.workspaceId = undefined;
    }
    const selectedDocument = state.selectedId === undefined
      ? undefined
      : documents.find(({ id }) => id === state.selectedId);
    if (selectedDocument) {
      state.filters.contentMode = selectedDocument.archivedAt !== null
        ? "archive"
        : selectedDocument.kind === "change-review"
          ? "change-reviews"
          : "docs";
      state.filters.changeReviewsOnly =
        state.filters.contentMode === "change-reviews";
      history.replaceState(
        history.state,
        "",
        currentRoute(location.pathname),
      );
    }
    if (openSelected) {
      const visible = currentVisibleWorkspaces(
        state.documents.filter(({ kind }) => kind !== "change-review"),
      );
      const queueWorkspaces = [...visible, ...state.workspaces];
      const selection = state.selectedId
        ? projectQueueSelectionForReaderHistory(
            state.filters,
            history.state,
            queueWorkspaces,
          )
        : projectQueueSelectionForRoute(
            state.filters,
            location.pathname,
            queueWorkspaces,
            history.state,
          );
      if (selection) {
        state.filters = selection.filters;
        if (!state.selectedId && selection.route !== location.pathname) {
          history.replaceState(queueHistoryState(selection.filters), "", currentRoute(selection.route));
        }
      } else if (state.selectedId) {
        history.replaceState(
          documentHistoryState(state.selectedId, state.filters, queueWorkspaces),
          "",
          currentRoute(location.pathname),
        );
      }
    }
    try {
      cleanupReviewDrafts(
        localStorage,
        new Set(
          reviewRequests
            .filter(({ status }) => status !== "pending")
            .map(({ id }) => id),
        ),
      );
    } catch {
      // An unavailable browser store must not block loading the workspace.
    }
    render();
    if (openSelected && state.selectedId) {
      await openDocument(state.selectedId, false);
    } else if (state.selectedId) {
      renderReviewPanel(state.selectedId);
    }
    return true;
  }

  function renderSpaceOptions(): void {
    const selected = state.selectedSpace ?? "";
    spaceSelect.replaceChildren();
    const all = document.createElement("option");
    all.value = "";
    all.textContent = "All";
    spaceSelect.append(all);
    for (const space of state.spaces) {
      const option = document.createElement("option");
      option.value = space.id;
      option.textContent = space.name;
      spaceSelect.append(option);
    }
    if (
      selected !== "" &&
      !state.spaces.some(({ id }) => id === selected)
    ) {
      const unavailable = document.createElement("option");
      unavailable.value = selected;
      unavailable.textContent = `${selected} (unavailable)`;
      unavailable.disabled = true;
      spaceSelect.append(unavailable);
    }
    spaceSelect.value = selected;
  }

  function selectedSpaceLabel(): string {
    if (state.selectedSpace === undefined) {
      return "All spaces";
    }
    return state.spaces.find(({ id }) => id === state.selectedSpace)?.name ??
      state.selectedSpace;
  }

  function setLiveStatus(status: string, offline = false): void {
    live.textContent = `${offline ? "○" : "●"} ${selectedSpaceLabel()}: ${status}`;
    live.classList.toggle("offline", offline);
  }

  async function failClosedLoad(error: unknown): Promise<void> {
    state.documents = [];
    state.workspaces = [];
    state.reviewRequests = [];
    closeReader(false);
    let selectedSpaceMissing =
      error instanceof WebApiError && error.code === "space_not_found";
    if (state.selectedSpace !== undefined) {
      try {
        state.spaces = await api<PublicSpace[]>("/api/v1/spaces", {}, false);
        selectedSpaceMissing = !state.spaces.some(
          ({ id }) => id === state.selectedSpace,
        );
        renderSpaceOptions();
      } catch {
        // Preserve the fail-closed content state even if inventory reload fails.
      }
    }
    render();
    setLiveStatus(
      selectedSpaceMissing
        ? "space no longer exists"
        : "unavailable",
      true,
    );
  }

  function renderReaderMetadata(selected: WebDocument | undefined): void {
    readerTitle.textContent = selected?.title ?? "Document";
    readerMeta.textContent = selected
      ? [
          selected.projectName ?? selected.workspaceId,
          selected.taskId,
          selected.kind,
          sourceModeLabel(selected.storage),
        ]
          .filter(Boolean)
          .join(" / ")
      : "";
    readerEyebrow.textContent = selected?.kind === "change-review"
      ? "change review"
      : "document";
    const archived = selected?.archivedAt !== null && selected !== undefined;
    archiveButton.toggleAttribute("hidden", archived);
    restoreButton.toggleAttribute("hidden", !archived);
    markRead.toggleAttribute("hidden", archived);
    markUnread.toggleAttribute("hidden", archived);
  }

  function openFeedbackComposer(
    anchor: WebFeedbackDraftAnchor,
    item?: WebFeedbackCommentDraft | ReviewFeedbackItem,
    rangeStart?: WebFeedbackAnchor,
    preserveMessage = false,
    label?: string,
  ): void {
    if (!state.selectedId) return;
    const storedItem = item && "anchor" in item
      ? item
      : item
        ? feedbackComments.find(({ id }) =>
            id === item.id.replace(/^feedback-/, "comment-"))
        : undefined;
    closeMarkdownFeedbackPopup();
    reviewFeedbackError.textContent = "";
    feedbackDraft = anchor;
    feedbackRangeStart = rangeStart ?? (isMarkdownFeedbackAnchor(anchor)
      ? undefined
      : anchor);
    if (!preserveMessage) {
      feedbackEditingId = storedItem?.id;
    }
    const anchorLabel = label ?? storedItem?.label ??
      (isMarkdownFeedbackAnchor(anchor) ? "selected document text" : feedbackAnchorLabel(anchor));
    reviewFeedbackAnchor.textContent = `Feedback on ${anchorLabel}`;
    if (!preserveMessage) {
      reviewFeedbackMessage.value = storedItem?.message ?? "";
    }
    reviewFeedbackSave.textContent = feedbackEditingId
      ? "update feedback"
      : "save feedback";
    reviewFeedbackComposer.removeAttribute("hidden");
    renderChangeReview();
    const range = isMarkdownFeedbackAnchor(anchor) ? markdownFeedbackRange(anchor) : undefined;
    reviewFeedbackComposer.classList.toggle("document-feedback-popup", Boolean(range));
    if (range) {
      reviewFeedbackComposer.classList.remove("diff-inline-composer");
      reviewFeedbackComposer.setAttribute("role", "dialog");
      reviewFeedbackComposer.setAttribute("aria-labelledby", "review-feedback-anchor");
      document.body.append(reviewFeedbackComposer);
      const bounds = markdownRangeEnd(range);
      if (bounds.bottom < 0 || bounds.top > window.innerHeight) {
        range.startContainer.parentElement?.scrollIntoView({ block: "center" });
      }
      positionMarkdownPopup(reviewFeedbackComposer, markdownRangeEnd(range));
      reviewFeedbackMessage.focus({ preventScroll: true });
    } else {
      reviewFeedbackComposer.removeAttribute("role");
      reviewFeedbackComposer.removeAttribute("aria-labelledby");
      reviewFeedbackMessage.focus();
      reviewFeedbackComposer.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  function closeFeedbackComposer(): void {
    feedbackDraft = undefined;
    feedbackRangeStart = undefined;
    feedbackEditingId = undefined;
    reviewFeedbackMessage.value = "";
    reviewFeedbackSave.textContent = "save feedback";
    reviewFeedbackComposer.setAttribute("hidden", "");
    reviewFeedbackComposer.classList.remove("document-feedback-popup");
    reviewFeedbackComposer.removeAttribute("role");
    reviewFeedbackComposer.removeAttribute("aria-labelledby");
    reviewFeedbackComposer.style.removeProperty("top");
    reviewFeedbackComposer.style.removeProperty("left");
    reviewFeedbackError.textContent = "";
    reviewFeedbackSection.append(reviewFeedbackComposer);
  }

  function persistCurrentFeedbackDraft(): void {
    const selected = state.documents.find(({ id }) => id === state.selectedId);
    if (!selected) return;
    try {
      persistDocumentFeedbackDraft(localStorage, {
        id: selected.id,
        revision: feedbackDraftRevision ?? selected.revision,
      }, {
        generalMessage: feedbackGeneralMessage.value,
        comments: feedbackComments,
      });
    } catch {
      // An unavailable browser store must not block feedback submission.
    }
  }

  function persistCurrentReviewDraft(current?: WebReviewRequest): void {
    const request = current ?? (state.selectedId
      ? pendingReviewForDocument(state.reviewRequests, state.selectedId)
      : undefined);
    if (!request) return;
    try {
      persistReviewDraft(localStorage, request, {
        message: reviewResponse.value,
        items: [],
      });
    } catch {
      // An unavailable browser store must not block the review decision.
    }
  }

  function clearStoredReviewDraft(requestId: string): void {
    try {
      localStorage.removeItem(reviewDraftStorageKey(requestId));
    } catch {
      // An unavailable browser store must not block the review decision.
    }
  }

  function renderFeedbackPanel(current: WebReviewRequest | undefined): void {
    const selected = state.documents.find(({ id }) => id === state.selectedId);
    const show = selected !== undefined;
    feedbackPanel.toggleAttribute("hidden", !show);
    reviewFeedbackSection.toggleAttribute("hidden", !show);
    reviewFeedbackList.replaceChildren();
    if (!feedbackDraft || (!isMarkdownFeedbackAnchor(feedbackDraft) && feedbackDraft.line === undefined)) {
      reviewFeedbackComposer.classList.remove("diff-inline-composer");
      reviewFeedbackSection.append(reviewFeedbackComposer);
    }
    if (!show) {
      closeFeedbackComposer();
      return;
    }
    for (const item of feedbackComments) {
      const row = document.createElement("div");
      row.className = "review-feedback-item";
      const content = document.createElement("span");
      content.textContent = `${item.label} — ${item.message}`;
      row.append(content);
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "action";
      edit.textContent = "edit";
      edit.setAttribute("aria-label", `Edit feedback on ${item.label}`);
      edit.addEventListener("click", () => openFeedbackComposer(
        item.anchor.kind === "markdown-selection-v1"
          ? item.anchor
          : item.anchor.kind === "diff-file-v1"
            ? { path: item.anchor.path }
            : {
                path: item.anchor.path,
                hunkId: item.anchor.hunkId,
                side: item.anchor.side,
                line: item.anchor.line,
                ...(item.anchor.endLine === undefined ? {} : { endLine: item.anchor.endLine }),
              },
        item,
        undefined,
        false,
        item.label,
      ));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "action";
      remove.textContent = "remove";
      remove.setAttribute("aria-label", `Remove feedback on ${item.label}`);
      remove.addEventListener("click", () => void updateSavedComment(item.id));
      row.append(edit, remove);
      reviewFeedbackList.append(row);
    }
    reviewFeedbackComposer.toggleAttribute("hidden", !feedbackDraft);
    feedbackHistoryElement.replaceChildren();
    for (const submission of feedbackHistory) {
      const entry = document.createElement("section");
      entry.className = "feedback-history-item";
      entry.id = `feedback-history-${submission.id}`;
      const link = document.createElement("a");
      link.href = currentRoute(submission.route);
      const historical = submission.documentRevision !== selected.revision;
      link.textContent = `${submission.id} · revision ${submission.documentRevision}${historical ? " · historical" : " · current"} · ${submission.createdAt} · ${submission.comments.length} comment${submission.comments.length === 1 ? "" : "s"}`;
      entry.append(link);
      if (submission.generalMessage) {
        const general = document.createElement("p");
        general.textContent = submission.generalMessage;
        entry.append(general);
      }
      for (const comment of submission.comments) {
        const detail = document.createElement("p");
        detail.textContent = `${storedFeedbackAnchorLabel(comment)} — ${comment.message}`;
        entry.append(detail);
      }
      feedbackHistoryElement.append(entry);
    }
    feedbackHistoryElement.toggleAttribute("hidden", feedbackHistory.length === 0);
    renderMarkdownFeedback();
  }

  async function updateSavedComment(id: string, item?: WebFeedbackCommentDraft): Promise<void> {
    const documentId = state.selectedId;
    const revision = feedbackDraftRevision;
    const composer = feedbackDraft;
    if (!documentId || !revision || reviewFeedbackSave.disabled || feedbackSend.disabled) return;
    const path = `/api/v1/documents/${documentId}/comments`;
    const current = () => state.selectedId === documentId && feedbackDraftRevision === revision;
    reviewFeedbackSave.disabled = true;
    feedbackSend.disabled = true;
    reviewFeedbackMessage.readOnly = true;
    feedbackError.textContent = "";
    try {
      if (item) {
        const { label: _label, ...comment } = item;
        await api(path, {
          method: "POST",
          body: JSON.stringify({ documentRevision: revision, sourceWitness: renderedSourceWitness, comment }),
        });
      } else {
        await api(`${path}/${id}?revision=${revision}`, { method: "DELETE" });
      }
      if (!current()) return;
      if (item) {
        annotations.linkComment(item.id, item.anchor);
        feedbackComments = feedbackComments.some(c => c.id === id)
          ? feedbackComments.map(c => c.id === id ? item : c)
          : [...feedbackComments, item];
      } else {
        feedbackComments = feedbackComments.filter(c => c.id !== id);
      }
      if ((item && composer === feedbackDraft) || feedbackEditingId === id) closeFeedbackComposer();
      persistCurrentFeedbackDraft();
      renderFeedbackPanel(pendingReviewForDocument(state.reviewRequests, documentId));
      renderChangeReview();
    } catch (error) {
      if (!current()) return;
      const target = item && composer === feedbackDraft ? reviewFeedbackError : feedbackError;
      target.textContent = error instanceof Error ? error.message : "Could not update the saved comment.";
    } finally {
      reviewFeedbackSave.disabled = false;
      feedbackSend.disabled = false;
      reviewFeedbackMessage.readOnly = false;
    }
  }

  function saveFeedback(): void {
    if (!feedbackDraft) {
      return;
    }
    const message = reviewFeedbackMessage.value.trim();
    if (message === "") {
      reviewFeedbackError.textContent = "Feedback text is required.";
      reviewFeedbackMessage.focus();
      return;
    }
    if (!feedbackEditingId && feedbackComments.length >= 32) {
      reviewFeedbackError.textContent = "A feedback submission can contain at most 32 comments.";
      return;
    }
    const label = reviewFeedbackAnchor.textContent?.replace(/^Feedback on /, "") ?? "selection";
    const item: WebFeedbackCommentDraft = {
      id: feedbackEditingId ??
        `comment-${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`,
      intent: "feedback",
      anchor: isMarkdownFeedbackAnchor(feedbackDraft)
        ? feedbackDraft
        : diffFeedbackAnchorInput(feedbackDraft),
      label,
      message,
    };
    void updateSavedComment(item.id, item);
  }

  function mappedSourceSpan(node: Node): HTMLElement | undefined {
    const element = node instanceof HTMLElement ? node : node.parentElement;
    const span = element?.closest<HTMLElement>("[data-mdmaid-source-ref]");
    return span && readerContent.contains(span) ? span : undefined;
  }

  // Keep icons textless so source-map offsets and later selections stay intact.
  function markdownFeedbackRange(
    anchor: Extract<WebFeedbackAnchorInput, { kind: "markdown-selection-v1" }>,
  ): Range | undefined {
    const spans = Array.from(readerContent.querySelectorAll<HTMLElement>("[data-mdmaid-source-ref]"));
    const point = (boundary: { ref: string; offset: number }) => {
      const span = spans.find((span) => span.dataset.mdmaidSourceRef === boundary.ref);
      if (!span) return undefined;
      const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
      let remaining = boundary.offset;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const length = node.textContent?.length ?? 0;
        if (remaining <= length) return { node, offset: remaining };
        remaining -= length;
      }
      return undefined;
    };
    const start = point(anchor.start);
    const end = point(anchor.end);
    if (!start || !end) return undefined;
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    return range;
  }

  function markdownRangeEnd(range: Range): DOMRect {
    return Array.from(range.getClientRects()).filter(({ width }) => width > 0).at(-1)
      ?? range.getBoundingClientRect();
  }

  function positionMarkdownPopup(popup: HTMLElement, anchor: DOMRect): void {
    const margin = 8;
    const bounds = popup.getBoundingClientRect();
    const left = Math.max(margin, Math.min(anchor.right, window.innerWidth - bounds.width - margin));
    const below = anchor.bottom + margin;
    const top = below + bounds.height <= window.innerHeight - margin
      ? below
      : Math.max(margin, anchor.top - bounds.height - margin);
    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
  }

  function closeMarkdownFeedbackPopup(): void {
    clearTimeout(markdownPopupTimer);
    markdownFeedbackPopup.hidden = true;
    markdownPopupMarker?.setAttribute("aria-expanded", "false");
    markdownPopupMarker = undefined;
    markdownPopupFocused = false;
  }

  function deferCloseMarkdownFeedbackPopup(): void {
    clearTimeout(markdownPopupTimer);
    markdownPopupTimer = setTimeout(() => {
      if (!markdownFeedbackPopup.matches(":hover") &&
          !markdownPopupMarker?.matches(":hover, :focus") &&
          !markdownFeedbackPopup.contains(document.activeElement)) {
        closeMarkdownFeedbackPopup();
      }
    }, 180);
  }

  function renderMarkdownFeedback(): void {
    annotations.refresh();
    if (!renderedSourceMap || !renderedSourceWitness || readerContent.hidden || reader.hidden) {
      closeMarkdownFeedbackPopup();
      readerContent.querySelectorAll(".document-feedback-marker").forEach((marker) => marker.remove());
      markdownFeedbackSignature = "";
      return;
    }
    type InlineComment = { message: string; draft: boolean };
    const groups = new Map<string, {
      anchor: Extract<WebFeedbackAnchorInput, { kind: "markdown-selection-v1" }>;
      comments: InlineComment[];
    }>();
    const add = (
      anchor: Extract<WebFeedbackAnchorInput, { kind: "markdown-selection-v1" }>,
      comment: InlineComment,
    ) => {
      const key = `${anchor.end.ref}:${anchor.end.offset}`;
      const group = groups.get(key) ?? { anchor, comments: [] };
      group.comments.push(comment);
      groups.set(key, group);
    };
    for (const submission of feedbackHistory) {
      if (submission.documentId !== state.selectedId || submission.documentRevision !== feedbackDraftRevision) continue;
      for (const comment of submission.comments) {
        if (comment.anchor.kind !== "markdown-v1") continue;
        const witness = markdownFeedbackWitness(renderedSourceMap, comment.anchor);
        if (witness) add(witness, { message: comment.message, draft: false });
      }
    }
    for (const comment of feedbackComments) {
      if (comment.anchor.kind === "markdown-selection-v1") {
        add(comment.anchor, { message: comment.message, draft: true });
      }
    }
    const signature = JSON.stringify(Array.from(groups));
    if (signature === markdownFeedbackSignature) {
      repositionMarkdownFeedback();
      return;
    }
    markdownFeedbackSignature = signature;
    const activePopupKey = markdownPopupMarker?.dataset.feedbackKey;
    const restoreFocus = markdownPopupFocused;
    closeMarkdownFeedbackPopup();
    readerContent.querySelectorAll(".document-feedback-marker").forEach((marker) => marker.remove());
    for (const [key, { anchor, comments }] of groups) {
      const range = markdownFeedbackRange(anchor);
      if (!range) continue;
      const quote = range.toString().trim().slice(0, 160);
      const marker = document.createElement("button");
      marker.type = "button";
      marker.className = "document-feedback-marker";
      marker.dataset.feedbackKey = key;
      marker.setAttribute("aria-label", `${comments.length} comment${comments.length === 1 ? "" : "s"} on “${quote}”`);
      marker.setAttribute("aria-haspopup", "dialog");
      marker.setAttribute("aria-controls", markdownFeedbackPopup.id);
      marker.setAttribute("aria-expanded", "false");
      const open = () => {
        if (feedbackDraft) return;
        closeMarkdownFeedbackPopup();
        markdownPopupMarker = marker;
        markdownPopupFocused = document.activeElement === marker;
        markdownFeedbackPopup.replaceChildren();
        const heading = document.createElement("strong");
        heading.textContent = `${comments.length} comment${comments.length === 1 ? "" : "s"}`;
        markdownFeedbackPopup.append(heading);
        for (const comment of comments) {
          const entry = document.createElement("p");
          entry.textContent = comment.message;
          if (comment.draft) {
            const label = document.createElement("span");
            label.className = "document-feedback-draft-label";
            label.textContent = "Draft · ";
            entry.prepend(label);
          }
          markdownFeedbackPopup.append(entry);
        }
        markdownFeedbackPopup.hidden = false;
        marker.setAttribute("aria-expanded", "true");
        positionMarkdownPopup(markdownFeedbackPopup, marker.getBoundingClientRect());
      };
      marker.addEventListener("mouseenter", open);
      marker.addEventListener("focus", open);
      marker.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        open();
      });
      marker.addEventListener("mouseleave", deferCloseMarkdownFeedbackPopup);
      marker.addEventListener("blur", deferCloseMarkdownFeedbackPopup);
      range.collapse(false);
      range.insertNode(marker);
      if (key === activePopupKey) {
        if (restoreFocus) marker.focus({ preventScroll: true });
        else open();
      }
    }
    repositionMarkdownFeedback();
  }

  function repositionMarkdownFeedback(): void {
    if (selectedMarkdownWitness && !feedbackAddSelection.hidden) {
      const range = markdownFeedbackRange(selectedMarkdownWitness);
      if (range) positionMarkdownPopup(feedbackAddSelection, markdownRangeEnd(range));
    }
    if (feedbackDraft && isMarkdownFeedbackAnchor(feedbackDraft) &&
        reviewFeedbackComposer.classList.contains("document-feedback-popup")) {
      const range = markdownFeedbackRange(feedbackDraft);
      if (range) positionMarkdownPopup(reviewFeedbackComposer, markdownRangeEnd(range));
    }
    if (markdownPopupMarker?.isConnected) {
      positionMarkdownPopup(markdownFeedbackPopup, markdownPopupMarker.getBoundingClientRect());
    }
  }

  function localTextOffset(
    span: HTMLElement,
    node: Node,
    offset: number,
  ): number | undefined {
    try {
      const range = document.createRange();
      range.selectNodeContents(span);
      range.setEnd(node, offset);
      return range.toString().length;
    } catch {
      return undefined;
    }
  }

  function captureMarkdownSelection(): void {
    if (feedbackDraft && isMarkdownFeedbackAnchor(feedbackDraft)) return;
    selectedMarkdownWitness = undefined;
    selectedMarkdownLabel = "";
    feedbackAddSelection.setAttribute("hidden", "");
    if (!renderedSourceMap || readerContent.hasAttribute("hidden")) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
    const range = selection.getRangeAt(0);
    const startSpan = mappedSourceSpan(range.startContainer);
    const endSpan = mappedSourceSpan(range.endContainer);
    if (!startSpan || !endSpan) return;
    const startRef = startSpan.dataset.mdmaidSourceRef;
    const endRef = endSpan.dataset.mdmaidSourceRef;
    const startOffset = localTextOffset(startSpan, range.startContainer, range.startOffset);
    const endOffset = localTextOffset(endSpan, range.endContainer, range.endOffset);
    if (!startRef || !endRef || startOffset === undefined || endOffset === undefined) return;
    const witness = markdownSelectionWitness(
      renderedSourceMap,
      startRef,
      startOffset,
      endRef,
      endOffset,
    );
    if (!witness) return;
    selectedMarkdownWitness = witness;
    selectedMarkdownLabel = selection.toString().trim().slice(0, 160);
    if (selectedMarkdownLabel === "") return;
    feedbackAddSelection.removeAttribute("hidden");
    closeMarkdownFeedbackPopup();
    positionMarkdownPopup(feedbackAddSelection, markdownRangeEnd(range));
  }

  async function loadFeedbackHistory(documentId: string): Promise<void> {
    const selected = state.documents.find(({ id }) => id === documentId);
    if (!selected) return;
    try {
      const loaded: PublicFeedbackSubmission[] = [];
      let cursor: string | undefined;
      const seenCursors = new Set<string>();
      do {
        const page = await api<PublicFeedbackPage>(
          `/api/v1/feedback?document=${encodeURIComponent(documentId)}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        );
        loaded.push(...page.items);
        cursor = page.nextCursor;
        if (cursor && seenCursors.has(cursor)) {
          throw new Error("Feedback history returned a repeated cursor.");
        }
        if (cursor) seenCursors.add(cursor);
      } while (cursor);
      if (state.selectedId !== documentId) return;
      const routedFeedbackId = document.body.dataset.feedbackId;
      feedbackHistory = [
        ...feedbackHistory.filter(({ id }) => id === routedFeedbackId),
        ...loaded.filter(({ id }, index) =>
          id !== routedFeedbackId && loaded.findIndex((item) => item.id === id) === index
        ),
      ];
      if (routedFeedbackId) {
        feedbackHistory.sort((left, right) =>
          left.id === routedFeedbackId ? -1 : right.id === routedFeedbackId ? 1 : 0
        );
      }
      renderFeedbackPanel(pendingReviewForDocument(state.reviewRequests, documentId));
      if (routedFeedbackId) {
        document.getElementById(`feedback-history-${routedFeedbackId}`)
          ?.scrollIntoView({ block: "center" });
      }
    } catch (error) {
      if (state.selectedId === documentId) {
        feedbackError.textContent = error instanceof Error
          ? error.message
          : "Could not load feedback history";
      }
    }
  }

  function currentFeedbackRegistration(
    selected: WebDocument,
    generalMessage: string,
  ): FeedbackSubmissionRegistration {
    if (feedbackComments.length > 0 && renderedSourceWitness === undefined) {
      throw new Error("The rendered document changed; reopen it before sending anchored feedback.");
    }
    return {
      id: `feedback-${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`,
      documentId: selected.id,
      documentRevision: selected.revision,
      ...(feedbackComments.length === 0 || renderedSourceWitness === undefined
        ? {}
        : { sourceWitness: renderedSourceWitness }),
      ...(generalMessage === "" ? {} : { generalMessage }),
      comments: feedbackComments.map(({ label: _label, ...comment }) => comment),
    };
  }

  async function submitFeedback(): Promise<void> {
    const selected = state.documents.find(({ id }) => id === state.selectedId);
    if (!selected) return;
    const generalMessage = feedbackGeneralMessage.value.trim();
    if (generalMessage === "" && feedbackComments.length === 0) {
      feedbackError.textContent = "Add general feedback or at least one specific comment.";
      feedbackGeneralMessage.focus();
      return;
    }
    feedbackError.textContent = "";
    feedbackSend.disabled = true;
    try {
      const submission = await api<PublicFeedbackSubmission>("/api/v1/feedback", {
        method: "POST",
        body: JSON.stringify(currentFeedbackRegistration(selected, generalMessage)),
      });
      feedbackComments = [];
      feedbackGeneralMessage.value = "";
      closeFeedbackComposer();
      try {
        localStorage.removeItem(documentFeedbackDraftStorageKey(selected));
      } catch {
        // Submission succeeded even when browser draft cleanup is unavailable.
      }
      feedbackHistory = [submission, ...feedbackHistory.filter(({ id }) => id !== submission.id)];
      renderFeedbackPanel(pendingReviewForDocument(state.reviewRequests, selected.id));
      feedbackError.replaceChildren();
      const confirmation = document.createTextNode("Feedback saved: ");
      const link = document.createElement("a");
      link.href = currentRoute(submission.route);
      link.textContent = submission.id;
      feedbackError.append(confirmation, link);
      renderChangeReview();
    } catch (error) {
      feedbackError.textContent = error instanceof Error
        ? error.message
        : "Could not submit feedback";
    } finally {
      feedbackSend.disabled = false;
    }
  }

  function renderChangeReview(): void {
    const review = renderedChangeReview;
    const showDiff = Boolean(
      review && review.files.length > 0 && changeReviewView === "diff",
    );
    changeReviewViewer.toggleAttribute("hidden", !showDiff);
    readerContent.toggleAttribute("hidden", showDiff);
    if (showDiff) {
      feedbackAddSelection.hidden = true;
      closeMarkdownFeedbackPopup();
      if (feedbackDraft && isMarkdownFeedbackAnchor(feedbackDraft)) closeFeedbackComposer();
    }
    renderMarkdownFeedback();
    changeViewDiff.classList.toggle("active", showDiff);
    changeViewDocument.classList.toggle("active", !showDiff);
    changeViewDiff.toggleAttribute("hidden", !review);
    changeViewDocument.toggleAttribute("hidden", !review);
    if (showDiff) {
      readerToc.setAttribute("hidden", "");
      renderReaderLayout();
    } else {
      renderDocumentOutline();
    }
    if (!review || !showDiff) {
      return;
    }
    changeFileIndex = clamp(changeFileIndex, 0, review.files.length - 1);
    const file = review.files[changeFileIndex]!;
    changeFileList.replaceChildren();
    review.files.forEach((candidate, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "change-file-button";
      button.classList.toggle("active", index === changeFileIndex);
      button.textContent = `${changeStatusSymbol(candidate.status)} ${candidate.path}`;
      button.addEventListener("click", () => {
        changeFileIndex = index;
        renderChangeReview();
      });
      changeFileList.append(button);
    });
    changeFilePrevious.disabled = changeFileIndex === 0;
    changeFileNext.disabled = changeFileIndex === review.files.length - 1;
    changeLayout.textContent = changeReviewLayout === "side-by-side"
      ? "side-by-side"
      : "unified";
    changePosition.textContent = `file ${changeFileIndex + 1}/${review.files.length}`;
    changeDiffStage.replaceChildren();
    for (const warning of review.warnings) {
      const warningElement = document.createElement("p");
      warningElement.className = "change-warning";
      warningElement.textContent = `warning: ${warning}`;
      changeDiffStage.append(warningElement);
    }
    const heading = document.createElement("header");
    heading.className = "change-file-heading";
    const path = document.createElement("strong");
    path.textContent = `${changeStatusSymbol(file.status)} ${file.path}`;
    const details = document.createElement("span");
    details.textContent = file.previousPath
      ? `renamed from ${file.previousPath}`
      : file.status;
    heading.append(path, details);
    const fileFeedback = document.createElement("button");
    fileFeedback.type = "button";
    fileFeedback.className = "action change-feedback-button";
    fileFeedback.textContent = "feedback on file";
    fileFeedback.addEventListener("click", () => {
      openFeedbackComposer({ path: file.path });
    });
    heading.append(fileFeedback);
    changeDiffStage.append(heading);
    const feedbackHint = document.createElement("p");
    feedbackHint.className = "change-line-feedback-hint";
    feedbackHint.textContent = WEB_LINE_FEEDBACK_HINT;
    changeDiffStage.append(feedbackHint);
    if (file.hunks.length === 0) {
      const emptyHunk = document.createElement("p");
      emptyHunk.className = "change-empty";
      emptyHunk.textContent = "No text changes. This is a binary or mode-only change.";
      changeDiffStage.append(emptyHunk);
      restoreDetachedFeedbackComposer();
      return;
    }
    const inlineFeedback = [
      ...storedDiffItems(feedbackHistory.filter(
        ({ documentRevision }) => documentRevision === renderedRevision,
      )),
      ...draftDiffItems(feedbackComments),
    ];
    for (const hunk of file.hunks) {
      const region = document.createElement("section");
      region.className = "change-region";
      const regionHeader = document.createElement("div");
      regionHeader.className = "change-region-header";
      regionHeader.textContent = hunk.header;
      region.append(regionHeader);
      const table = document.createElement("div");
      table.className = `native-diff ${changeReviewLayout}`;
      if (changeReviewLayout === "side-by-side") {
        const labels = document.createElement("div");
        labels.className = "diff-labels";
        const oldLabel = document.createElement("span");
        oldLabel.textContent = "old";
        const newLabel = document.createElement("span");
        newLabel.textContent = "new";
        labels.append(oldLabel, newLabel);
        table.append(labels);
        for (const row of webDiffRows(hunk)) {
          const rowElement = document.createElement("div");
          rowElement.className = "diff-row";
          rowElement.append(
            renderDiffCell(row.old, file.path, hunk.id, "old"),
            renderDiffCell(row.new, file.path, hunk.id, "new"),
          );
          table.append(rowElement);
          appendInlineFeedback(table, [
            ...(row.old?.line === null || row.old?.line === undefined
              ? []
              : feedbackEndingAtLine(inlineFeedback, {
                  path: file.path,
                  hunkId: hunk.id,
                  line: row.old.line,
                  side: "old",
                })),
            ...(row.new?.line === null || row.new?.line === undefined
              ? []
              : feedbackEndingAtLine(inlineFeedback, {
                  path: file.path,
                  hunkId: hunk.id,
                  line: row.new.line,
                  side: "new",
                })),
          ], true);
          appendInlineComposer(table, [
            ...(row.old?.line === null || row.old?.line === undefined
              ? []
              : [{ line: row.old.line, side: "old" as const }]),
            ...(row.new?.line === null || row.new?.line === undefined
              ? []
              : [{ line: row.new.line, side: "new" as const }]),
          ], file.path, hunk.id);
        }
      } else {
        for (const row of webDiffRows(hunk)) {
          if (row.old?.kind === "context") {
            table.append(renderUnifiedCell(row.old, row.new?.line ?? null, file.path, hunk.id));
            appendInlineFeedback(table, unifiedLineFeedback(
              inlineFeedback,
              row.old,
              row.new?.line ?? null,
              file.path,
              hunk.id,
            ), true);
            appendInlineComposer(table, [
              ...(row.old.line === null
                ? []
                : [{ line: row.old.line, side: "old" as const }]),
              ...(row.new?.line === null || row.new?.line === undefined
                ? []
                : [{ line: row.new.line, side: "new" as const }]),
            ], file.path, hunk.id);
          } else {
            if (row.old) {
              table.append(renderUnifiedCell(row.old, null, file.path, hunk.id));
              appendInlineFeedback(table, unifiedLineFeedback(
                inlineFeedback,
                row.old,
                null,
                file.path,
                hunk.id,
              ), true);
              appendInlineComposer(table, row.old.line === null ? [] : [
                { line: row.old.line, side: "old" },
              ], file.path, hunk.id);
            }
            if (row.new) {
              table.append(renderUnifiedCell(row.new, row.new.line, file.path, hunk.id));
              appendInlineFeedback(table, unifiedLineFeedback(
                inlineFeedback,
                row.new,
                row.new.line,
                file.path,
                hunk.id,
              ), true);
              appendInlineComposer(table, row.new.line === null ? [] : [
                { line: row.new.line, side: "new" },
              ], file.path, hunk.id);
            }
          }
        }
      }
      region.append(table);
      changeDiffStage.append(region);
    }
    restoreDetachedFeedbackComposer();
  }

  function restoreDetachedFeedbackComposer(): void {
    if (feedbackDraft && !reviewFeedbackComposer.isConnected) {
      reviewFeedbackComposer.classList.remove("diff-inline-composer");
      reviewFeedbackSection.append(reviewFeedbackComposer);
    }
  }

  function unifiedLineFeedback(
    items: readonly ReviewFeedbackItem[],
    cell: WebDiffCell,
    newLine: number | null,
    path: string,
    hunkId: string,
  ): ReviewFeedbackItem[] {
    const oldLine = cell.kind === "addition" ? null : cell.line;
    const matches = [
      ...(oldLine === null
        ? []
        : feedbackEndingAtLine(items, { path, hunkId, line: oldLine, side: "old" })),
      ...(newLine === null
        ? []
        : feedbackEndingAtLine(items, { path, hunkId, line: newLine, side: "new" })),
    ];
    return matches.filter(
      (item, index) => matches.findIndex((candidate) => candidate.id === item.id) === index,
    );
  }

  function appendInlineFeedback(
    parent: HTMLElement,
    items: readonly ReviewFeedbackItem[],
    editable: boolean,
  ): void {
    for (const item of items) {
      const block = document.createElement("div");
      block.className = "diff-inline-feedback";
      const content = document.createElement("div");
      const label = document.createElement("strong");
      label.textContent = `comment · ${feedbackAnchorLabel(item)}`;
      const message = document.createElement("p");
      message.textContent = item.message;
      content.append(label, message);
      block.append(content);
      const draftId = item.id.replace(/^feedback-/, "comment-");
      if (editable && feedbackComments.some(({ id }) => id === draftId)) {
        const actions = document.createElement("div");
        actions.className = "diff-inline-feedback-actions";
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "action";
        edit.textContent = "edit";
        edit.addEventListener("click", () => openFeedbackComposer({
          path: item.path,
          ...(item.hunkId === undefined ? {} : { hunkId: item.hunkId }),
          ...(item.line === undefined ? {} : { line: item.line }),
          ...(item.endLine === undefined ? {} : { endLine: item.endLine }),
          ...(item.side === undefined ? {} : { side: item.side }),
        }, item));
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "action";
        remove.textContent = "remove";
        remove.addEventListener("click", () => void updateSavedComment(draftId));
        actions.append(edit, remove);
        block.append(actions);
      }
      parent.append(block);
    }
  }

  function appendInlineComposer(
    parent: HTMLElement,
    endpoints: ReadonlyArray<{ line: number; side: "old" | "new" }>,
    path: string,
    hunkId: string,
  ): void {
    const draft = feedbackDraft;
    if (
      !draft ||
      isMarkdownFeedbackAnchor(draft) ||
      draft.line === undefined ||
      draft.path !== path ||
      draft.hunkId !== hunkId ||
      !endpoints.some(({ line, side }) =>
        line === (draft.endLine ?? draft.line) &&
        side === draft.side
      )
    ) return;
    reviewFeedbackComposer.classList.add("diff-inline-composer");
    parent.append(reviewFeedbackComposer);
  }

  function renderDiffCell(
    cell: WebDiffCell | undefined,
    path: string,
    hunkId: string,
    side: "old" | "new",
  ): HTMLElement {
    const value = document.createElement("div");
    value.className = `diff-cell${cell ? ` ${cell.kind}` : " empty-cell"}`;
    if (!cell) return value;
    const line = renderDiffLineControl(cell.line, { path, hunkId, side });
    value.append(line, diffText(cell, path));
    return value;
  }

  function renderUnifiedCell(
    cell: WebDiffCell,
    newLine: number | null,
    path: string,
    hunkId: string,
  ): HTMLElement {
    const value = document.createElement("div");
    value.className = `diff-unified-line ${cell.kind}`;
    const oldLine = cell.kind === "addition" ? null : cell.line;
    const oldNumber = renderDiffLineControl(oldLine, {
      path,
      hunkId,
      side: "old",
    });
    const newNumber = renderDiffLineControl(newLine, {
      path,
      hunkId,
      side: "new",
    });
    value.append(oldNumber, newNumber, diffText(cell, path));
    return value;
  }

  function renderDiffLineControl(
    line: number | null,
    anchor: Pick<WebFeedbackAnchor, "path" | "hunkId"> & {
      side: "old" | "new";
    },
  ): HTMLElement {
    const model = webDiffLineControlModel(line, anchor.side, state.selectedId !== undefined);
    const value = document.createElement(model.feedbackLabel ? "button" : "span");
    value.className = "diff-line-number";
    const number = document.createElement("span");
    number.className = "diff-line-number-value";
    number.textContent = model.lineText;
    value.append(number);
    if (
      value instanceof HTMLButtonElement &&
      line !== null &&
      model.feedbackLabel &&
      model.feedbackMarker
    ) {
      value.type = "button";
      const clickedAnchor = { ...anchor, line } as Required<
        Pick<WebFeedbackAnchor, "path" | "hunkId" | "line" | "side">
      >;
      value.classList.toggle(
        "selected-range",
        feedbackDraft !== undefined &&
          !isMarkdownFeedbackAnchor(feedbackDraft) &&
          feedbackAnchorContainsLine(feedbackDraft, clickedAnchor),
      );
      const feedbackLabel = `${model.feedbackLabel}; Shift-click another line to select a range`;
      value.title = feedbackLabel;
      value.setAttribute("aria-label", feedbackLabel);
      const marker = document.createElement("span");
      marker.className = "diff-line-feedback-marker";
      marker.setAttribute("aria-hidden", "true");
      marker.textContent = model.feedbackMarker;
      value.append(marker);
      value.addEventListener("click", (event) => {
        const rangeStart = feedbackRangeStart;
        if (
          event.shiftKey &&
          rangeStart?.line !== undefined &&
          rangeStart.path === clickedAnchor.path &&
          rangeStart.hunkId === clickedAnchor.hunkId &&
          rangeStart.side === clickedAnchor.side
        ) {
          const start = Math.min(rangeStart.line, line);
          const end = Math.max(rangeStart.line, line);
          openFeedbackComposer({
            ...clickedAnchor,
            line: start,
            ...(end === start ? {} : { endLine: end }),
          }, undefined, rangeStart, true);
          return;
        }
        openFeedbackComposer(clickedAnchor, undefined, clickedAnchor);
      });
    }
    return value;
  }

  function diffText(cell: WebDiffCell, path: string): HTMLElement {
    const code = document.createElement("code");
    const marker = cell.kind === "addition" ? "+" : cell.kind === "deletion" ? "−" : " ";
    code.append(document.createTextNode(marker));
    const source = `${cell.prefix}${cell.changed}${cell.suffix}`;
    const changedStart = cell.prefix.length;
    const changedEnd = changedStart + cell.changed.length;
    let emphasis: HTMLElement | undefined;
    let offset = 0;
    for (const token of highlightDiffLine(path, source)) {
      const boundaries = [0, token.text.length];
      for (const boundary of [changedStart - offset, changedEnd - offset]) {
        if (boundary > 0 && boundary < token.text.length) boundaries.push(boundary);
      }
      boundaries.sort((left, right) => left - right);
      for (let index = 0; index < boundaries.length - 1; index += 1) {
        const start = boundaries[index] ?? 0;
        const end = boundaries[index + 1] ?? token.text.length;
        const absoluteStart = offset + start;
        const withinChange = cell.changed !== "" &&
          absoluteStart >= changedStart && absoluteStart < changedEnd;
        let target: HTMLElement = code;
        if (withinChange) {
          if (!emphasis) {
            emphasis = document.createElement("mark");
            code.append(emphasis);
          }
          target = emphasis;
        }
        appendSyntaxToken(target, token.kind, token.text.slice(start, end));
      }
      offset += token.text.length;
    }
    return code;
  }

  function appendSyntaxToken(
    parent: HTMLElement,
    kind: WebSyntaxKind,
    text: string,
  ): void {
    if (kind === "plain") {
      parent.append(document.createTextNode(text));
      return;
    }
    const span = document.createElement("span");
    span.className = `syntax-${kind}`;
    span.textContent = text;
    parent.append(span);
  }

  function captureHeadingPosition(): HeadingPosition | undefined {
    return nearestHeadingPosition(
      Array.from(
        readerContent.querySelectorAll<HTMLElement>(
          "h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]",
        ),
      ).map((heading) => ({
        id: heading.id,
        top: heading.getBoundingClientRect().top,
      })),
    );
  }

  function restoreHeadingPosition(position: HeadingPosition): void {
    const heading = Array.from(
      readerContent.querySelectorAll<HTMLElement>("[id]"),
    ).find(({ id }) => id === position.id);
    if (heading) {
      window.scrollBy({
        top: heading.getBoundingClientRect().top - position.top,
      });
    }
  }

  function pushDocumentHistory(id: string, route: string): void {
    const visible = currentVisibleWorkspaces(
      state.documents.filter(({ kind }) => kind !== "change-review"),
    );
    history.pushState(
      documentHistoryState(id, state.filters, [...visible, ...state.workspaces]),
      "",
      currentRoute(route),
    );
  }

  async function renderSelectedDocument(
    id: string,
    options: {
      markOpened: boolean;
      preserveHeading: boolean;
      pushHistory: boolean;
      showLoading: boolean;
    },
  ): Promise<void> {
    const sequence = ++renderSequence;
    readerReady = false;
    updateExportAvailability();
    const selected = state.documents.find((item) => item.id === id);
    renderBrowserTitle();
    renderReaderMetadata(selected);
    renderReviewPanel(id);
    if (!options.markOpened && selected && isSourceMissing(selected)) {
      showMissingSource(selected);
      renderedRevision = selected.revision;
      return;
    }
    const headingPosition = options.preserveHeading
      ? captureHeadingPosition()
      : undefined;
    if (options.showLoading) {
      readerContent.textContent = "Rendering…";
    }
    let documentRendered = false;
    try {
      const rendered = await api<RenderedDocument>(
        `/api/v1/documents/${id}/render?target=web${previewFor(id) ? "&preview=" + previewFor(id) : ""}`,
      );
      if (sequence !== renderSequence || state.selectedId !== id) {
        return;
      }
      setMissingReader(false);
      renderedChangeReview = rendered.changeReview;
      if (feedbackDraftRevision !== rendered.document.revision) {
        persistCurrentFeedbackDraft();
        const draft = loadDocumentFeedbackDraft(localStorage, rendered.document);
        feedbackComments = draft.comments;
        feedbackGeneralMessage.value = draft.generalMessage;
        feedbackDraftRevision = rendered.document.revision;
        closeFeedbackComposer();
      }
      renderedSourceWitness = rendered.sourceWitness;
      renderedSourceMap = rendered.sourceMap;
      selectedMarkdownWitness = undefined;
      feedbackAddSelection.hidden = true;
      changeFileIndex = 0;
      changeReviewView = rendered.changeReview ? "diff" : "document";
      readerContent.innerHTML = rendered.content;
      markdownFeedbackSignature = "";
      for (const link of Array.from(
        readerContent.querySelectorAll<HTMLAnchorElement>("a[href^='/d/']"),
      )) {
        const target = new URL(link.getAttribute("href") ?? "", location.origin);
        link.setAttribute(
          "href",
          currentRoute(`${target.pathname}${target.search}${target.hash}`),
        );
      }
      for (const media of Array.from(
        readerContent.querySelectorAll<HTMLImageElement>("img[src^='/d/']"),
      )) {
        const target = new URL(media.getAttribute("src") ?? "", location.origin);
        media.setAttribute(
          "src",
          currentRoute(`${target.pathname}${target.search}${target.hash}`),
        );
      }
      documentRendered = true;
      renderChangeReview();
      if (options.pushHistory) {
        pushDocumentHistory(id, rendered.document.route);
      }
      await renderExcalidrawDiagrams(readerContent, rendered.document.id);
      if (sequence !== renderSequence || state.selectedId !== id) return;
      const mermaid = window.mermaid;
      if (mermaid) {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: document.documentElement.dataset.theme === "dark" ? "dark" : "default",
          fontFamily: "Departure Mono, monospace",
        });
        const nodes = Array.from(
          readerContent.querySelectorAll<HTMLElement>(".mermaid"),
        );
        const sources = new Map(nodes.map((node) => [node, node.textContent ?? ""]));
        await withVisibleMermaidLayout(readerContent, async () => {
          await renderMermaidNodes(mermaid, nodes, (node, error) => {
            const element = node as HTMLElement;
            const diagnostic = mermaidErrorMessage(error);
            element.classList.add("mermaid-error");
            element.removeAttribute("data-processed");
            element.textContent = [
              `Diagram could not render: ${diagnostic}`,
              "",
              sources.get(element) ?? "",
            ].join("\n");
          }, document.fonts.ready);
        });
      }
      if (sequence !== renderSequence || state.selectedId !== id) {
        return;
      }
      if (headingPosition) {
        restoreHeadingPosition(headingPosition);
      } else if (options.markOpened) {
        const fragmentId = documentFragmentId(location.hash);
        Array.from(readerContent.querySelectorAll<HTMLElement>("[id]"))
          .find(({ id: candidate }) => candidate === fragmentId)
          ?.scrollIntoView({ block: "start" });
      }
      renderedRevision = rendered.document.revision;
      annotations.setDocument({ id, revision: rendered.document.revision, witness: rendered.sourceWitness });
      readerReady = true;
      updateExportAvailability();
      void loadFeedbackHistory(id);
      if (!options.markOpened || previewFor(id)) {
        return;
      }
      const updated = await api<WebDocument>(
        `/api/v1/documents/${id}/opened`,
        { method: "POST" },
      );
      if (sequence !== renderSequence || state.selectedId !== id) {
        return;
      }
      replaceDocument(updated);
    } catch (error) {
      if (sequence !== renderSequence || state.selectedId !== id) {
        return;
      }
      if (error instanceof WebApiError && error.code === "preview_closed" && previewFor(id)) {
        initialPreviewId = null;
        previewEnded = true;
        previewNotice.textContent = "Editor preview ended; showing saved source.";
        const url = new URL(location.href);
        url.searchParams.delete("preview");
        history.replaceState(history.state, "", url.pathname + url.search + url.hash);
        render();
        await renderSelectedDocument(id, { ...options, markOpened: false, pushHistory: false });
        return;
      }
      if (error instanceof WebApiError && error.code === "source_missing") {
        try {
          const [documents, reviewRequests] = await Promise.all([
            api<WebDocument[]>("/api/v1/documents"),
            api<WebReviewRequest[]>("/api/v1/review-requests"),
          ]);
          if (sequence !== renderSequence || state.selectedId !== id) {
            return;
          }
          state.documents = documents;
          state.reviewRequests = reviewRequests;
          render();
        } catch {
          // The safe missing-source state remains actionable without a refresh.
        }
        if (sequence !== renderSequence || state.selectedId !== id) {
          return;
        }
        const missing =
          state.documents.find((item) => item.id === id) ?? selected;
        if (missing) {
          showMissingSource(missing);
          renderedRevision = missing.revision;
          if (options.pushHistory) {
            pushDocumentHistory(id, missing.route);
          }
          return;
        }
      }
      if (options.markOpened && !documentRendered) {
        readerContent.textContent =
          error instanceof Error ? error.message : "Could not render document";
      }
    }
  }

  async function openDocument(id: string, pushHistory = true): Promise<void> {
    exportStatus.textContent = "";
    if (state.selectedId !== id) {
      feedbackComments = [];
      feedbackHistory = [];
      feedbackGeneralMessage.value = "";
      activeReviewDraftId = undefined;
      closeFeedbackComposer();
      renderedSourceWitness = undefined;
    }
    state.selectedId = id;
    const selected = state.documents.find((item) => item.id === id);
    if (selected) {
      const draft = loadDocumentFeedbackDraft(localStorage, selected);
      feedbackComments = draft.comments;
      feedbackGeneralMessage.value = draft.generalMessage;
      feedbackDraftRevision = selected.revision;
    }
    queuePanel.setAttribute("hidden", "");
    reader.removeAttribute("hidden");
    readerToc.setAttribute("hidden", "");
    readerTocList.replaceChildren();
    renderReaderLayout();
    setMissingReader(false);
    await renderSelectedDocument(id, {
      markOpened: true,
      preserveHeading: false,
      pushHistory,
      showLoading: true,
    });
  }

  async function refreshOpenDocument(id: string): Promise<void> {
    queuePanel.setAttribute("hidden", "");
    reader.removeAttribute("hidden");
    await renderSelectedDocument(id, {
      markOpened: false,
      preserveHeading: true,
      pushHistory: false,
      showLoading: false,
    });
  }

  function renderReviewPanel(documentId: string): void {
    const requests = state.reviewRequests.filter(
      (request) => request.documentId === documentId,
    );
    const current =
      pendingReviewForDocument(requests, documentId) ?? requests[0];
    if (!current) {
      reviewPanel.setAttribute("hidden", "");
      reviewRequestMessage.textContent = "";
      reviewStatus.textContent = "";
      reviewResponse.value = "";
      reviewError.textContent = "";
      renderFeedbackPanel(undefined);
      return;
    }
    reviewPanel.removeAttribute("hidden");
    reviewRequestMessage.textContent = current.requestMessage;
    reviewError.textContent = "";
    const pending = current.status === "pending";
    const activation = activateReviewDraft(
      localStorage,
      current,
      activeReviewDraftId,
    );
    if (activation) {
      closeFeedbackComposer();
      reviewResponse.value = activation.draft.message;
      activeReviewDraftId = activation.requestId;
    } else if (!pending) {
      clearStoredReviewDraft(current.id);
      activeReviewDraftId = undefined;
    }
    renderFeedbackPanel(current);
    reviewResponse.toggleAttribute("hidden", !pending);
    reviewActions.toggleAttribute("hidden", !pending);
    if (pending) {
      reviewStatus.textContent = "Waiting for your decision.";
      return;
    }
    reviewStatus.textContent = [
      current.status.replaceAll("_", " "),
      current.response?.message ?? "",
    ]
      .filter(Boolean)
      .join(" — ");
  }

  async function respondToReview(outcome: ReviewOutcome): Promise<void> {
    if (!state.selectedId || feedbackSend.disabled) {
      return;
    }
    const request = pendingReviewForDocument(
      state.reviewRequests,
      state.selectedId,
    );
    if (!request) {
      return;
    }
    const selected = state.documents.find(({ id }) => id === state.selectedId);
    if (!selected) return;
    const decisionMessage = reviewResponse.value.trim();
    const feedbackMessage = feedbackGeneralMessage.value.trim();
    const hasFeedbackDraft = feedbackMessage !== "" || feedbackComments.length > 0;
    const message = decisionMessage === ""
      ? feedbackMessage
      : feedbackMessage === "" || feedbackMessage === decisionMessage
        ? decisionMessage
        : `Feedback:\n${feedbackMessage}\n\nDecision:\n${decisionMessage}`;
    const structuredFeedback = hasFeedbackDraft
      ? currentFeedbackRegistration(selected, message)
      : undefined;
    const validation = selected?.kind === "change-review" && outcome === "approved"
        ? changeReviewApprovalError(renderedChangeReview) ??
          reviewResponseError(outcome, message, feedbackComments.length > 0
            ? draftDiffItems(feedbackComments)
            : [])
        : outcome === "changes_requested" && message === "" && feedbackComments.length > 0
          ? undefined
          : reviewResponseError(outcome, message);
    if (validation) {
      reviewError.textContent = validation;
      reviewResponse.focus();
      return;
    }
    reviewError.textContent = "";
    for (const button of [
      reviewApprove,
      reviewChanges,
      reviewReject,
      reviewSupersede,
    ]) {
      button.disabled = true;
    }
    try {
      const updated = await api<WebReviewRequest>(
        `/api/v1/review-requests/${request.id}/respond`,
        {
          method: "POST",
          body: JSON.stringify({
            outcome,
            message,
            ...(structuredFeedback === undefined ? {} : { feedback: structuredFeedback }),
          }),
        },
      );
      state.reviewRequests = state.reviewRequests.map((item) =>
        item.id === updated.id ? updated : item,
      );
      reviewResponse.value = "";
      if (structuredFeedback !== undefined) {
        feedbackComments = [];
        feedbackGeneralMessage.value = "";
        try {
          localStorage.removeItem(documentFeedbackDraftStorageKey(selected));
        } catch {
          // The decision and feedback were already stored atomically.
        }
        void loadFeedbackHistory(selected.id);
      }
      clearStoredReviewDraft(request.id);
      activeReviewDraftId = undefined;
      closeFeedbackComposer();
      render();
      renderReviewPanel(state.selectedId);
      renderChangeReview();
    } catch (error) {
      reviewError.textContent =
        error instanceof Error ? error.message : "Could not submit response";
    } finally {
      for (const button of [
        reviewApprove,
        reviewChanges,
        reviewReject,
        reviewSupersede,
      ]) {
        button.disabled = false;
      }
    }
  }

  function showMissingSource(item: WebDocument): void {
    closeFeedbackComposer();
    closeMarkdownFeedbackPopup();
    feedbackAddSelection.hidden = true;
    selectedMarkdownWitness = undefined;
    renderedSourceMap = undefined;
    renderedSourceWitness = undefined;
    setMissingReader(true);
    renderedChangeReview = undefined;
    renderChangeReview();
    readerTitle.textContent = item.title;
    readerContent.replaceChildren();
    const title = document.createElement("strong");
    title.textContent = "Source file is missing";
    const guidance = document.createElement("p");
    guidance.textContent =
      "This catalog record is still available. Archive it to remove it from the active queue, or restore the source file and open it again.";
    readerContent.append(title, guidance);
  }

  function setMissingReader(missing: boolean): void {
    readerContent.classList.toggle("source-missing", missing);
    markRead.disabled = missing;
    markUnread.disabled = missing;
    if (missing) readerReady = false;
    updateExportAvailability();
    if (missing) {
      readerToc.setAttribute("hidden", "");
      readerTocList.replaceChildren();
      renderReaderLayout();
    }
  }

  function closeReader(pushHistory = true): void {
    closeFeedbackComposer();
    closeMarkdownFeedbackPopup();
    renderSequence += 1;
    readerReady = false;
    updateExportAvailability();
    renderedRevision = undefined;
    renderedSourceWitness = undefined;
    feedbackDraftRevision = undefined;
    renderedChangeReview = undefined;
    renderedSourceMap = undefined;
    selectedMarkdownWitness = undefined;
    feedbackAddSelection.setAttribute("hidden", "");
    feedbackPanel.setAttribute("hidden", "");
    reviewPanel.setAttribute("hidden", "");
    state.selectedId = undefined;
    renderBrowserTitle();
    reader.setAttribute("hidden", "");
    readerToc.setAttribute("hidden", "");
    readerTocList.replaceChildren();
    renderReaderLayout();
    queuePanel.removeAttribute("hidden");
    if (pushHistory) {
      const workspaces = currentVisibleWorkspaces(
        state.documents.filter(({ kind }) => kind !== "change-review"),
      );
      history.pushState(
        queueHistoryState(state.filters),
        "",
        currentRoute(
          projectQueueRoute(
            state.filters.workspaceId,
            [...workspaces, ...state.workspaces],
          ),
        ),
      );
    }
  }

  function replaceDocument(updated: WebDocument): void {
    state.documents = state.documents.map((item) =>
      item.id === updated.id ? updated : item,
    );
    render();
  }

  async function act(action: "read" | "unread"): Promise<void> {
    const id = state.selectedId;
    if (!id) {
      return;
    }
    const selected = state.documents.find((item) => item.id === id);
    if (selected && isSourceMissing(selected)) {
      return;
    }
    const updated = await api<WebDocument>(
      `/api/v1/documents/${id}/${action}`,
      { method: "POST" },
    );
    replaceDocument(updated);
  }

  function requestMutation(
    action: "archive" | "purge",
    ids: string[],
  ): void {
    if (ids.length === 0) {
      return;
    }
    pendingMutation = { action, ids: [...ids] };
    const confirmation = webMutationConfirmation(action, ids.length);
    actionDialogTitle.textContent = confirmation.title;
    actionDialogMessage.textContent = confirmation.message;
    actionConfirm.textContent = confirmation.confirmLabel;
    actionConfirm.classList.toggle("danger", action === "purge");
    actionDialog.showModal();
  }

  function showQueueFailure(title: string, error: unknown): void {
    queueErrorTitle.textContent = title;
    queueErrorGuidance.textContent = error instanceof Error
      ? error.message
      : "The operation failed. Please try again.";
    queueError.removeAttribute("hidden");
  }

  async function mutateDocuments(
    action: WebMutationAction,
    ids: string[],
  ): Promise<void> {
    if (ids.length === 0) {
      return;
    }
    const previousDocuments = state.documents;
    const selectedId = state.selectedId;
    queueError.setAttribute("hidden", "");
    state.documents = state.documents.filter((document) => !ids.includes(document.id));
    for (const id of ids) {
      state.selectedDocumentIds.delete(id);
    }
    if (selectedId !== undefined && ids.includes(selectedId)) {
      closeReader();
    }
    render();
    try {
      await api<BulkDocumentResult>("/api/v1/documents/bulk", {
        method: "POST",
        body: JSON.stringify({ action, ids }),
      });
      if (action === "archive") {
        lastArchivedIds = [...ids];
        archiveUndoMessage.textContent = ids.length === 1
          ? "Document archived."
          : `${ids.length} documents archived.`;
        archiveUndo.removeAttribute("hidden");
      }
    } catch (error) {
      state.documents = previousDocuments;
      render();
      showQueueFailure(
        action === "archive"
          ? "Could not archive documents"
          : action === "restore"
            ? "Could not restore documents"
            : "Could not purge documents",
        error,
      );
    }
  }

  async function switchContentMode(mode: WebContentMode): Promise<void> {
    state.filters.contentMode = mode;
    state.filters.changeReviewsOnly = mode === "change-reviews";
    if (mode === "archive") {
      state.filters.actionsOnly = false;
      state.filters.status = "all";
    }
    state.selectedDocumentIds.clear();
    closeReader(false);
    history.pushState(
      queueHistoryState(state.filters),
      "",
      currentRoute(currentProjectRoute()),
    );
    setLiveStatus("loading");
    try {
      const loaded = await load(false);
      if (loaded) {
        setLiveStatus(state.documents.length === 0 ? "loaded, empty" : "loaded");
      }
    } catch (error) {
      failClosedLoad(error);
    }
  }

  search.addEventListener("input", () => {
    state.filters.search = search.value;
    renderQueue();
  });
  selectVisible.addEventListener("click", () => {
    const ids = bulkDocumentIds(
      state.documents,
      state.filters,
      state.reviewRequests,
    );
    const allSelected = ids.length > 0 &&
      ids.every((id) => state.selectedDocumentIds.has(id));
    for (const id of ids) {
      if (allSelected) {
        state.selectedDocumentIds.delete(id);
      } else {
        state.selectedDocumentIds.add(id);
      }
    }
    renderQueue();
  });
  bulkArchive.addEventListener("click", () =>
    requestMutation("archive", [...state.selectedDocumentIds])
  );
  bulkRestore.addEventListener("click", () =>
    void mutateDocuments("restore", [...state.selectedDocumentIds])
  );
  bulkPurge.addEventListener("click", () =>
    requestMutation("purge", [...state.selectedDocumentIds])
  );
  actionsFilter.addEventListener("click", () => {
    if (state.filters.actionsOnly === true) {
      return;
    }
    const workspaces = currentVisibleWorkspaces(
      state.documents.filter(({ kind }) => kind !== "change-review"),
    );
    const transition = actionsQueueTransition(
      state.filters,
      state.selectedId !== undefined,
      [...workspaces, ...state.workspaces],
    );
    state.filters = transition.filters;
    state.filters.status = "all";
    if (transition.pushHistory) {
      closeReader(false);
      history.pushState(
        transition.historyState,
        "",
        currentRoute(transition.route),
      );
      window.scrollTo(0, 0);
    } else {
      history.replaceState(
        transition.historyState,
        "",
        currentRoute(transition.route),
      );
    }
    render();
  });
  changeReviewsFilter.addEventListener("click", () => {
    void switchContentMode("change-reviews");
  });
  docsFilter.addEventListener("click", () => {
    void switchContentMode("docs");
  });
  archiveFilter.addEventListener("click", () => void switchContentMode("archive"));
  spaceSelect.addEventListener("change", () => {
    state.selectedSpace = spaceSelect.value === "" ? undefined : spaceSelect.value;
    closeReader(false);
    history.pushState(
      queueHistoryState(state.filters),
      "",
      currentRoute(currentProjectRoute()),
    );
    setLiveStatus("loading");
    void load(false)
      .then((loaded) => {
        if (!loaded) {
          return;
        }
        setLiveStatus(state.documents.length === 0 ? "loaded, empty" : "loaded");
        spaceSelect.focus();
      })
      .catch(failClosedLoad);
  });
  projectSelect.addEventListener("focus", () => {
    if (!projectPickerOpen) {
      openProjectPicker();
    }
  });
  projectSelect.addEventListener("click", () => {
    if (!projectPickerOpen) {
      openProjectPicker();
    }
  });
  projectSelect.addEventListener("input", () => {
    if (!projectPickerOpen) {
      projectPickerOpen = true;
      projectSelect.setAttribute("aria-expanded", "true");
      projectOptions.removeAttribute("hidden");
    }
    renderProjectOptions(projectSelect.value);
  });
  projectSelect.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!projectPickerOpen) {
        openProjectPicker();
        return;
      }
      highlightProjectChoice(
        highlightedProjectIndex + (event.key === "ArrowDown" ? 1 : -1),
      );
      return;
    }
    if (event.key === "Enter" && projectPickerOpen) {
      event.preventDefault();
      const choice = displayedProjectChoices[highlightedProjectIndex];
      if (highlightedProjectIndex >= 0) {
        selectProjectChoice(choice);
      }
      return;
    }
    if (event.key === "Escape" && projectPickerOpen) {
      event.preventDefault();
      closeProjectPicker();
      projectSelect.select();
    }
  });
  projectSelect.addEventListener("blur", () => {
    if (projectPickerOpen) {
      closeProjectPicker();
    }
  });
  changeFilePrevious.addEventListener("click", () => {
    changeFileIndex -= 1;
    renderChangeReview();
  });
  changeFileNext.addEventListener("click", () => {
    changeFileIndex += 1;
    renderChangeReview();
  });
  changeLayout.addEventListener("click", () => {
    changeReviewLayout = changeReviewLayout === "unified" ? "side-by-side" : "unified";
    renderChangeReview();
  });
  changeViewDiff.addEventListener("click", () => {
    changeReviewView = "diff";
    renderChangeReview();
  });
  changeViewDocument.addEventListener("click", () => {
    changeReviewView = "document";
    renderChangeReview();
  });
  for (const button of statusButtons) {
    button.addEventListener("click", () => {
      const wasActionsOnly = state.filters.actionsOnly === true;
      state.filters.actionsOnly = false;
      state.filters.status =
        button.dataset.statusFilter as WebFilters["status"];
      if (wasActionsOnly) {
        history.replaceState(queueHistoryState(state.filters), "", currentRoute());
      }
      renderStatusCounts();
      renderQueue();
    });
  }
  for (const button of groupingButtons) {
    button.addEventListener("click", () => {
      state.grouping = queueGroupingPreference(button.dataset.grouping ?? null);
      localStorage.setItem("mdmaid-desk-queue-grouping", state.grouping);
      renderGroupingControls();
      renderQueue();
    });
  }
  element("reader-back").addEventListener("click", () => closeReader());
  markRead.addEventListener("click", () => void act("read"));
  markUnread.addEventListener("click", () => void act("unread"));
  copyLink.addEventListener("click", () => {
    const selected = state.documents.find(({ id }) => id === state.selectedId);
    if (!selected) {
      return;
    }
    void navigator.clipboard
      .writeText(new URL(currentRoute(selected.route), location.origin).href)
      .then(() => {
        copyLink.textContent = "copied";
        window.setTimeout(() => {
          copyLink.textContent = "copy link";
        }, 1_500);
      })
      .catch(() => {
        copyLink.textContent = "copy failed";
      });
  });
  print.addEventListener("click", () => void exportSelectedDocument("print"));
  exportPdf.addEventListener("click", () => void exportSelectedDocument("pdf"));
  exportHtml.addEventListener("click", () => void exportSelectedDocument("html"));
  archiveButton.addEventListener("click", () => {
    if (state.selectedId !== undefined) {
      requestMutation("archive", [state.selectedId]);
    }
  });
  restoreButton.addEventListener("click", () => {
    if (state.selectedId !== undefined) {
      void mutateDocuments("restore", [state.selectedId]);
    }
  });
  purgeButton.addEventListener("click", () => {
    if (state.selectedId !== undefined) {
      requestMutation("purge", [state.selectedId]);
    }
  });
  actionCancel.addEventListener("click", () => {
    pendingMutation = undefined;
    actionDialog.close();
  });
  actionDialog.addEventListener("cancel", () => {
    pendingMutation = undefined;
  });
  actionConfirm.addEventListener("click", () => {
    const mutation = pendingMutation;
    pendingMutation = undefined;
    actionDialog.close();
    if (mutation !== undefined) {
      void mutateDocuments(mutation.action, mutation.ids);
    }
  });
  archiveUndoButton.addEventListener("click", () => {
    const ids = [...lastArchivedIds];
    if (ids.length === 0) {
      return;
    }
    archiveUndo.setAttribute("hidden", "");
    lastArchivedIds = [];
    void api<BulkDocumentResult>("/api/v1/documents/bulk", {
      method: "POST",
      body: JSON.stringify({ action: "restore", ids }),
    })
      .then(async () => {
        await load(false, false);
      })
      .catch((error: unknown) => {
        lastArchivedIds = ids;
        archiveUndo.removeAttribute("hidden");
        showQueueFailure("Could not restore documents", error);
      });
  });
  reviewApprove.addEventListener("click", () =>
    void respondToReview("approved"),
  );
  reviewChanges.addEventListener("click", () =>
    void respondToReview("changes_requested"),
  );
  reviewReject.addEventListener("click", () =>
    void respondToReview("rejected"),
  );
  reviewSupersede.addEventListener("click", () =>
    void respondToReview("superseded"),
  );
  reviewFeedbackSave.addEventListener("click", saveFeedback);
  reviewFeedbackMessage.addEventListener("input", () => {
    reviewFeedbackError.textContent = "";
  });
  reviewFeedbackCancel.addEventListener("click", () => {
    closeFeedbackComposer();
    renderChangeReview();
  });
  feedbackAddSelection.addEventListener("click", () => {
    if (!selectedMarkdownWitness) return;
    openFeedbackComposer(
      selectedMarkdownWitness,
      undefined,
      undefined,
      false,
      `“${selectedMarkdownLabel}”`,
    );
    feedbackAddSelection.setAttribute("hidden", "");
  });
  readerContent.addEventListener("mouseup", captureMarkdownSelection);
  readerContent.addEventListener("keyup", captureMarkdownSelection);
  markdownFeedbackPopup.addEventListener("mouseenter", () => clearTimeout(markdownPopupTimer));
  markdownFeedbackPopup.addEventListener("mouseleave", deferCloseMarkdownFeedbackPopup);
  window.addEventListener("resize", repositionMarkdownFeedback);
  window.addEventListener("scroll", repositionMarkdownFeedback, true);
  const markdownFeedbackResize = new ResizeObserver(repositionMarkdownFeedback);
  markdownFeedbackResize.observe(readerContent);
  markdownFeedbackResize.observe(reviewFeedbackComposer);
  markdownFeedbackResize.observe(markdownFeedbackPopup);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (markdownFeedbackPopup.hidden && feedbackAddSelection.hidden &&
        !(feedbackDraft && isMarkdownFeedbackAnchor(feedbackDraft))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeMarkdownFeedbackPopup();
    feedbackAddSelection.hidden = true;
    if (feedbackDraft && isMarkdownFeedbackAnchor(feedbackDraft)) closeFeedbackComposer();
  });
  document.addEventListener("pointerdown", (event) => {
    if (!(event.target instanceof Node)) return;
    if (!markdownFeedbackPopup.contains(event.target) && !markdownPopupMarker?.contains(event.target)) {
      closeMarkdownFeedbackPopup();
    }
    if (!feedbackAddSelection.contains(event.target)) feedbackAddSelection.hidden = true;
  });
  feedbackGeneralMessage.addEventListener("input", persistCurrentFeedbackDraft);
  feedbackSend.addEventListener("click", () => void submitFeedback());
  reviewResponse.addEventListener("input", () => persistCurrentReviewDraft());

  const theme = localStorage.getItem("mdmaid-desk-theme");
  document.documentElement.dataset.theme =
    theme === "dark" || theme === "light"
      ? theme
      : matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
  element("theme-toggle").addEventListener("click", () => {
    const next =
      document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("mdmaid-desk-theme", next);
  });

  document.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement | null;
    if (
      target?.tagName === "INPUT" ||
      target?.tagName === "TEXTAREA" ||
      target?.isContentEditable
    ) {
      if (event.key === "Escape") {
        target.blur();
      }
      return;
    }
    if (event.key === "/") {
      search.focus();
      event.preventDefault();
    } else if (state.selectedId && (event.key === "Escape" || event.key === "b")) {
      closeReader();
    } else if (state.selectedId && event.key === "m") {
      void act("read");
    } else if (state.selectedId && event.key === "u") {
      void act("unread");
    } else if (event.key === "j") {
      scrollBy({ top: 90, behavior: "smooth" });
    } else if (event.key === "k") {
      scrollBy({ top: -90, behavior: "smooth" });
    }
  });

  window.addEventListener("popstate", (event) => {
    void (async () => {
      const queryState = workspaceQueryState(location.search);
      const scopeChanged = queryState.selectedSpace !== state.selectedSpace;
      const contentModeChanged =
        queryState.contentMode !== state.filters.contentMode;
      state.selectedSpace = queryState.selectedSpace;
      state.filters.contentMode = queryState.contentMode;
      state.filters.changeReviewsOnly = queryState.contentMode === "change-reviews";
      state.filters.actionsOnly = queryState.actionsOnly;
      if (queryState.actionsOnly) {
        state.filters.status = "all";
      }
      const match = location.pathname.match(/^\/d\/(doc-[a-f0-9]{20})$/);
      state.selectedId = match?.[1];
      if (scopeChanged || contentModeChanged) {
        setLiveStatus("loading");
        if (!await load(false)) {
          return;
        }
        setLiveStatus(state.documents.length === 0 ? "loaded, empty" : "loaded");
      }
      const navigationDocuments = filterQueue(
        state.documents,
        {
          contentMode: state.filters.contentMode,
          actionsOnly: state.filters.actionsOnly,
          status: "all",
        },
        state.reviewRequests,
      );
      const workspaces = currentVisibleWorkspaces(navigationDocuments);
      const queueWorkspaces = [...workspaces, ...state.workspaces];
      if (match?.[1]) {
        const selection = projectQueueSelectionForReaderHistory(
          state.filters,
          event.state,
          queueWorkspaces,
        );
        if (selection) {
          state.filters = {
            ...selection.filters,
            contentMode: queryState.contentMode,
            changeReviewsOnly: queryState.contentMode === "change-reviews",
            actionsOnly: queryState.actionsOnly,
          };
        }
        render();
        await openDocument(match[1], false);
        return;
      }
      const selection = projectQueueSelectionForRoute(
        state.filters,
        location.pathname,
        queueWorkspaces,
      );
      if (selection) {
        state.filters = {
          ...selection.filters,
          contentMode: queryState.contentMode,
          changeReviewsOnly: queryState.contentMode === "change-reviews",
          actionsOnly: queryState.actionsOnly,
        };
      }
      closeReader(false);
      render();
    })().catch((error: unknown) => {
      state.documents = [];
      state.workspaces = [];
      state.reviewRequests = [];
      closeReader(false);
      render();
      setLiveStatus(error instanceof Error ? error.message : "unavailable", true);
    });
  });

  await load();

  const refreshCatalog = (): void => {
    catalogRefresh = catalogRefresh
      .then(async () => {
        if (exportBusy) {
          refreshAfterExport = true;
          return;
        }
        const selectedId = state.selectedId;
        await load(false, false);
        if (exportBusy) {
          refreshAfterExport = true;
          return;
        }
        if (
          selectedId &&
          state.selectedId === selectedId &&
          state.documents.some(({ id }) => id === selectedId)
        ) {
          await refreshOpenDocument(selectedId);
        }
      })
      .catch(failClosedLoad);
  };
  startWebLiveEvents((type) => {
    if (type === "open") {
      setLiveStatus("connected");
    } else if (type === "error") {
      setLiveStatus("reconnecting", true);
    } else if (type !== "preview-invalidated" || previewFor(state.selectedId)) {
      refreshCatalog();
    }
  });
}

function element(id: string): HTMLElement {
  const value = document.getElementById(id);
  if (!value) {
    throw new Error(`Missing web element #${id}`);
  }
  return value;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

function changeStatusSymbol(status: ChangeReviewDiff["files"][number]["status"]): string {
  return status === "added"
    ? "A"
    : status === "deleted"
      ? "D"
      : status === "renamed"
        ? "R"
        : "M";
}

function showBootFailure(error: unknown): void {
  const failure = webLoadFailure(
    error instanceof WebApiError ? error.code : undefined,
  );
  element("queue-error-title").textContent = failure.title;
  element("queue-error-guidance").textContent = failure.guidance;
  element("queue-error").removeAttribute("hidden");
  const live = element("live-status");
  live.textContent = failure.liveStatus;
  live.classList.add("offline");
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  window.addEventListener("DOMContentLoaded", () => {
    void boot().catch(showBootFailure);
  });
}
