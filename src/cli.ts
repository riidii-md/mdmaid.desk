#!/usr/bin/env node

import { localExplorerPath } from "./explorer.js";
import { execFile } from "node:child_process";
import type { Readable } from "node:stream";
import { sanitizeTerminalText } from "./terminal-text.js";
import { pipePreview } from "./preview-client.js";
import type { TuiIo } from "./tui.js";
import { constants as fsConstants, realpathSync } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  type Attention,
  type AddWorkspaceInput,
  Catalog,
  type DocumentKind,
  type FeedbackPage,
  type FeedbackSubmission,
  type ImportDocumentInput,
  type RegisterDocumentInput,
  type ReviewKind,
  type ReviewOutcome,
  type ReviewRequest,
  type RepositoryInventoryItem,
  type Space,
  type SpaceMatcher,
} from "./catalog.js";
import {
  DeskApiClient,
  DeskApiError,
  isPublicReviewRequest,
} from "./api-client.js";
import {
  connectToDaemon,
  connectToDaemonInfo,
  daemonDescriptorPath,
  descriptorForServer,
  removeDaemonDescriptor,
  writeDaemonDescriptor,
  type DaemonConnection,
} from "./daemon-state.js";
import {
  startDaemon as startBackgroundDaemon,
  stopDaemon as stopBackgroundDaemon,
} from "./daemon-lifecycle.js";
import {
  normalizePublicUrl,
  startDeskServer,
  type DeskServerOptions,
  type RunningDeskServer,
} from "./server.js";
import { readOrCreateAuthToken } from "./auth-state.js";
import { readPackageVersion } from "./package-info.js";
import {
  DEFAULT_DESK_ORIGIN,
  DEFAULT_DESK_PORT,
  FALLBACK_DESK_PORT,
} from "./service-config.js";
import { ensureTraefikRoute as ensureDefaultTraefikRoute } from "./traefik-route.js";
import { runTui as runTerminalWorkspace } from "./tui.js";
import {
  installUserService as installLoginService,
  uninstallUserService as uninstallLoginService,
} from "./user-service.js";
import {
  MermaidValidationError,
  type MermaidValidationReport,
  validateMermaidMarkdown,
} from "./mermaid-validation.js";

const MAX_VALIDATION_BYTES = 2 * 1024 * 1024;

const RUNNING_PACKAGE_VERSION = readPackageVersion();
const MAX_UPDATED_WAITER_OUTPUT_BYTES = 256 * 1024;

const DOCUMENT_KINDS = new Set<DocumentKind>([
  "definition",
  "brief",
  "research",
  "decision",
  "plan",
  "contract",
  "handoff",
  "progress",
  "verification",
  "review",
  "change-review",
  "pr",
  "showcase",
  "other",
]);

const ATTENTION_STATES = new Set<Attention>([
  "none",
  "review",
  "approval",
  "failure",
  "changes_requested",
]);
const REVIEW_KINDS = new Set<ReviewKind>([
  "plan-decision",
  "change-decision",
]);
const REVIEW_OUTCOMES = new Set<ReviewOutcome>([
  "approved",
  "changes_requested",
  "rejected",
  "superseded",
]);

const registerUsage = `Usage:
  mdmaid-desk register <file.md> --workspace <id>
      [--live] [--task <id>] [--feature-name <text>] [--producer <name>]
      [--kind <kind>]
      [--title <title>] [--attention <state>] [--tag <tag> ...]
      [--expect plan-decision|change-decision]
      [--request-message <text>] [--wait] [--json]

  register keeps the authorized Markdown source as a live reference.
  --live explicitly requests this default live-reference behavior.
  A running web service or daemon watches it and refreshes open Web and TUI
  readers after saved changes. Use import for a managed snapshot instead.

  For an implementation approval, use --kind change-review with
  --attention approval --expect change-decision.
`;

const usage = `mdmaid-desk manages a local catalog of Markdown artifacts.

Usage:
  mdmaid-desk --version
  mdmaid-desk workspace add <root> --id <id> [--name <name>]
      [--repository <identity>] [--repository-name <name>]
      [--artifact-root <path> ...]
  mdmaid-desk workspace reconcile <source-id> --into <target-id>
      [--discard-archived-conflicts] [--apply] [--json]
  mdmaid-desk workspace list
  mdmaid-desk space add <id> --name <name>
      [--repository <key-or-name> ...] [--namespace <prefix> ...]
      [--workspace <id> ...] [--tag <tag> ...] [--json]
  mdmaid-desk space list [--json]
  mdmaid-desk space show <id> [--json]
  mdmaid-desk space rename <id> --name <name> [--json]
  mdmaid-desk space matchers set <id>
      [--repository <key-or-name> ...] [--namespace <prefix> ...]
      [--workspace <id> ...] [--tag <tag> ...] [--json]
  mdmaid-desk space delete <id> [--json]
  mdmaid-desk repository list [--json]
  mdmaid-desk validate <file.md> [--json]
  mdmaid-desk register <file.md> --workspace <id>
      [--live] [--task <id>] [--feature-name <text>] [--producer <name>]
      [--kind <kind>] [--title <title>]
      [--attention <state>] [--tag <tag> ...]
      [--expect plan-decision|change-decision] [--request-message <text>]
      [--wait] [--json]
  mdmaid-desk import <file.md> --workspace <id>
      [--task <id>] [--feature-name <text>] [--producer <name>]
      [--kind <kind>] [--title <title>]
      [--attention <state>] [--tag <tag> ...]
      [--expect plan-decision|change-decision] [--request-message <text>]
      [--wait] [--json]
  mdmaid-desk review create <document-id> [--revision <number>]
      [--kind plan-decision|change-decision] [--message <text>] [--json]
  mdmaid-desk review show <review-id> [--json]
  mdmaid-desk review wait <review-id> [--json]
  mdmaid-desk review respond <review-id>
      --outcome approved|changes_requested|rejected|superseded
      [--message <text>] [--json]
  mdmaid-desk comments <document-url|document-id> [--space <id>] [--json]
  mdmaid-desk feedback show <feedback-id> [--space <id>] [--json]
  mdmaid-desk feedback list --document <document-id>
      [--revision <number>] [--cursor <cursor>] [--limit <number>]
      [--space <id>] [--json]
  mdmaid-desk list [--workspace <id>] [--task <id>]
  mdmaid-desk web [--port <port>]
      [--public-url <http[s]://name.localhost[:port]>]
  mdmaid-desk tui [--document <id>] [--preview <id>]
  mdmaid-desk preview --document <id>  # NDJSON buffer updates on stdin
  mdmaid-desk daemon start [--port <port>]
  mdmaid-desk daemon status
  mdmaid-desk daemon stop
  mdmaid-desk daemon install [--port <port>]
  mdmaid-desk daemon uninstall

Document sources:
  register keeps an authorized source as a live reference; --live explicitly
  requests that default behavior. import creates a managed snapshot instead.

Change reviews:
  register <file.md> --workspace <id> --kind change-review
      --attention approval --expect change-decision
`;

interface Writer {
  write(value: string): unknown;
}

interface WebConfiguration {
  explicitPort: boolean;
  explicitPublicUrl: boolean;
  port: number;
  publicUrl: string | undefined;
}

export interface RunOptions {
  statePath?: string;
  connectDaemon?: (statePath: string) => Promise<DeskApiClient | undefined>;
  connectDaemonInfo?: (
    statePath: string,
  ) => Promise<DaemonConnection | undefined>;
  startDaemon?: (
    statePath: string,
    port?: number,
  ) => Promise<DaemonConnection>;
  stopDaemon?: (statePath: string) => Promise<boolean>;
  installUserService?: (statePath: string, port?: number) => Promise<unknown>;
  uninstallUserService?: (statePath: string) => Promise<unknown>;
  startServer?: (options: DeskServerOptions) => Promise<RunningDeskServer>;
  runTui?: (client: DeskApiClient, io?: TuiIo) => Promise<void>;
  input?: Readable;
  waitForShutdown?: (server: RunningDeskServer) => Promise<void>;
  ensureTraefikRoute?: () => Promise<boolean>;
  signal?: AbortSignal;
  reviewPollIntervalMs?: number;
  runningPackageVersion?: string;
  readInstalledPackageVersion?: () => string;
  resumeReviewWait?: (
    id: string,
    signal?: AbortSignal,
  ) => Promise<ReviewRequest>;
  updatedCliEntryPath?: string;
}

class UsageError extends Error {}

class InstalledPackageVersionChanged extends Error {}

const silentWriter: Writer = { write: () => undefined };

export async function run(
  args: string[],
  stdout: Writer,
  stderr: Writer,
  options: RunOptions = {},
): Promise<number> {
  try {
    if (
      args.length === 0 ||
      args[0] === "help" ||
      args[0] === "--help" ||
      args[0] === "-h"
    ) {
      stdout.write(usage);
      return 0;
    }

    if (
      args.length === 1 &&
      (args[0] === "version" || args[0] === "--version" || args[0] === "-V")
    ) {
      stdout.write(`${readPackageVersion()}\n`);
      return 0;
    }

    if (
      args[0] === "register" &&
      args.length === 2 &&
      (args[1] === "help" || args[1] === "--help" || args[1] === "-h")
    ) {
      stdout.write(registerUsage);
      return 0;
    }

    let statePath = options.statePath ?? defaultStatePath();
    if (args[0] === "__daemon-serve") {
      const internal = parseArguments(args.slice(1));
      rejectUnknownOptions(internal, new Set(["state-path", "port"]));
      if (internal.positionals.length > 0) {
        throw new UsageError("invalid internal daemon arguments");
      }
      statePath = firstOption(internal, "state-path") ?? statePath;
      const port = firstOption(internal, "port");
      const webArgs = port === undefined ? [] : ["--port", port];
      const web = parseWebConfiguration(webArgs);
      const catalog = await Catalog.open(statePath);
      try {
        return await runWeb(catalog, statePath, web, silentWriter, options);
      } finally {
        catalog.close();
      }
    }
    if (args[0] === "preview") {
      return await runPreview(statePath, args.slice(1), stdout, options);
    }
    if (args[0] === "tui") {
      return await runTerminal(statePath, args.slice(1), options);
    }
    if (args[0] === "daemon") {
      return await runDaemon(statePath, args.slice(1), stdout, options);
    }
    if (args[0] === "validate") {
      return await runValidate(args.slice(1), stdout);
    }
    if (args[0] === "web") {
      const web = parseWebConfiguration(args.slice(1));
      const running = await (
        options.connectDaemonInfo ?? connectToDaemonInfo
      )(statePath);
      if (running) {
        if (
          web.explicitPublicUrl ||
          (web.explicitPort && web.port !== running.descriptor.port)
        ) {
          throw new Error(
            `daemon is already running on port ${running.descriptor.port}`,
          );
        }
        stdout.write(`mdmaid.desk web: ${daemonWebUrl(running)}\n`);
        return 0;
      }
      const catalog = await Catalog.open(statePath);
      try {
        return await runWeb(catalog, statePath, web, stdout, options);
      } finally {
        catalog.close();
      }
    }
    if (args[0] === "workspace" && args[1] === "add") {
      return await runWorkspaceAdd(statePath, args.slice(2), stdout, options);
    }
    if (args[0] === "workspace" && args[1] === "reconcile") {
      return await runWorkspaceReconcile(
        statePath,
        args.slice(2),
        stdout,
        options,
      );
    }
    if (args[0] === "register") {
      return await runRegister(statePath, args.slice(1), stdout, options);
    }
    if (args[0] === "import") {
      return await runImport(statePath, args.slice(1), stdout, options);
    }
    if (args[0] === "review") {
      return await runReview(statePath, args.slice(1), stdout, options);
    }
    if (args[0] === "comments") {
      return await runComments(statePath, args.slice(1), stdout, options);
    }
    if (args[0] === "feedback") {
      return await runFeedback(statePath, args.slice(1), stdout, options);
    }
    if (args[0] === "space") {
      return await runSpace(statePath, args.slice(1), stdout, options);
    }
    if (args[0] === "repository") {
      return await runRepository(statePath, args.slice(1), stdout, options);
    }
    if (args[0] === "list" && args.includes("--space")) {
      return await runScopedList(statePath, args.slice(1), stdout, options);
    }
    const catalog = await Catalog.open(statePath);
    try {
      const command = args[0];

      if (command === "workspace") {
        return runWorkspaceList(catalog, args.slice(1), stdout);
      }
      if (command === "list") {
        return runList(catalog, args.slice(1), stdout);
      }
      throw new UsageError(`unknown command ${command}`);
    } finally {
      catalog.close();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const validation = validationReportFromError(error);
    if (
      args.includes("--json") &&
      (args[0] === "space" || args[0] === "repository" || args[0] === "feedback")
    ) {
      const code = error instanceof DeskApiError
        ? error.code
        : error instanceof UsageError
        ? "validation_error"
        : "operation_failed";
      stderr.write(`${JSON.stringify({
        schemaVersion: 1,
        error: { code, message },
      })}\n`);
    } else if (args.includes("--json") && validation !== undefined) {
      stderr.write(`${JSON.stringify({
        schemaVersion: 1,
        error: {
          code: "invalid_mermaid",
          message,
          validation,
        },
      })}\n`);
    } else {
      stderr.write(`error: ${message}\n`);
    }
    if (
      error instanceof UsageError ||
      (error instanceof DeskApiError && error.status === 422)
    ) {
      stderr.write(usage);
      return 2;
    }
    return 1;
  }
}

async function runSpace(
  statePath: string,
  args: string[],
  stdout: Writer,
  options: RunOptions,
): Promise<number> {
  const action = args[0];
  if (!action) {
    throw new UsageError("space action is required");
  }
  const matcherSet = action === "matchers" && args[1] === "set";
  const argumentOffset = matcherSet ? 2 : 1;
  const parsed = parseArguments(args.slice(argumentOffset), new Set(["json"]));
  const allowed = matcherSet || action === "add"
    ? new Set(["name", "repository", "namespace", "workspace", "tag", "json"])
    : action === "rename"
    ? new Set(["name", "json"])
    : new Set(["json"]);
  rejectUnknownOptions(parsed, allowed);

  const client = await (options.connectDaemon ?? connectToDaemon)(statePath);
  if (client) {
    await client.requireCapabilities("spaces-v1", "scoped-content-v1");
  }
  const catalog = client
    ? undefined
    : await Catalog.open(statePath);
  try {
    let result: Space | Space[] | { id: string };
    if (action === "list") {
      if (parsed.positionals.length > 0) {
        throw new UsageError("space list accepts options only");
      }
      result = client ? await client.listSpaces() : catalog!.listSpaces();
    } else {
      const id = parsed.positionals[0];
      if (!id || parsed.positionals.length > 1) {
        throw new UsageError(`space ${matcherSet ? "matchers set" : action} requires one id`);
      }
      if (action === "show") {
        result = client
          ? await client.getSpace(id)
          : requiredSpace(catalog!, id);
      } else if (action === "add") {
        const matchers = await matcherInputs(parsed, client, catalog);
        const input = { id, name: requiredOption(parsed, "name"), matchers };
        result = client
          ? await client.createSpace(input)
          : catalog!.createSpace(input);
      } else if (action === "rename") {
        const name = requiredOption(parsed, "name");
        result = client
          ? await client.renameSpace(id, name)
          : catalog!.renameSpace(id, name);
      } else if (matcherSet) {
        const matchers = await matcherInputs(parsed, client, catalog);
        result = client
          ? await client.replaceSpaceMatchers(id, matchers)
          : catalog!.replaceSpaceMatchers(id, { matchers });
      } else if (action === "delete") {
        result = client
          ? await client.deleteSpace(id)
          : catalog!.deleteSpace(id);
      } else {
        throw new UsageError(
          "space action must be add, list, show, rename, matchers set, or delete",
        );
      }
    }
    writeManagementResult(stdout, result, hasFlag(parsed, "json"));
    return 0;
  } finally {
    catalog?.close();
  }
}

async function runRepository(
  statePath: string,
  args: string[],
  stdout: Writer,
  options: RunOptions,
): Promise<number> {
  if (args[0] !== "list") {
    throw new UsageError("repository action must be list");
  }
  const parsed = parseArguments(args.slice(1), new Set(["json"]));
  rejectUnknownOptions(parsed, new Set(["json"]));
  if (parsed.positionals.length > 0) {
    throw new UsageError("repository list accepts options only");
  }
  const client = await (options.connectDaemon ?? connectToDaemon)(statePath);
  if (client) {
    await client.requireCapabilities("spaces-v1");
    writeManagementResult(stdout, await client.listRepositories(), hasFlag(parsed, "json"));
    return 0;
  }
  const catalog = await Catalog.open(statePath);
  try {
    writeManagementResult(stdout, catalog.listRepositories(), hasFlag(parsed, "json"));
    return 0;
  } finally {
    catalog.close();
  }
}

async function runScopedList(
  statePath: string,
  args: string[],
  stdout: Writer,
  options: RunOptions,
): Promise<number> {
  const parsed = parseArguments(args);
  rejectUnknownOptions(parsed, new Set(["workspace", "task", "space"]));
  if (parsed.positionals.length > 0) {
    throw new UsageError("list accepts options only");
  }
  const spaceId = requiredOption(parsed, "space");
  const workspace = firstOption(parsed, "workspace");
  const task = firstOption(parsed, "task");
  const client = await (options.connectDaemon ?? connectToDaemon)(statePath);
  if (client) {
    await client.requireCapabilities("spaces-v1", "scoped-content-v1");
    const documents = (await client.listDocuments({ spaceId })).filter(
      (document) => (!workspace || document.workspaceId === workspace) &&
        (!task || document.taskId === task),
    );
    for (const document of documents) {
      stdout.write([
        document.id,
        document.workspaceId,
        document.taskId ?? "-",
        document.kind,
        document.attention,
        document.title,
        document.route,
      ].join("\t") + "\n");
    }
    return 0;
  }
  const catalog = await Catalog.open(statePath);
  try {
    return runList(catalog, args, stdout);
  } finally {
    catalog.close();
  }
}

async function matcherInputs(
  parsed: ParsedArguments,
  client: DeskApiClient | undefined,
  catalog: Catalog | undefined,
): Promise<SpaceMatcher[]> {
  const inventory = client
    ? await client.listRepositories()
    : catalog!.listRepositories();
  const result: SpaceMatcher[] = [];
  for (const candidate of parsed.options.get("repository") ?? []) {
    const named = inventory.filter(({ name }) => name === candidate);
    if (named.length > 1) {
      throw new UsageError(
        `repository name ${candidate} is ambiguous; use one of: ${named.map(({ key }) => key).join(", ")}`,
      );
    }
    result.push({ kind: "repository", value: named[0]?.key ?? candidate });
  }
  for (const value of parsed.options.get("namespace") ?? []) {
    result.push({ kind: "repository-namespace", value });
  }
  for (const workspaceId of parsed.options.get("workspace") ?? []) {
    const repositories = inventory.filter(({ workspaceIds }) =>
      workspaceIds.includes(workspaceId)
    );
    if (repositories.length !== 1) {
      throw new UsageError(`unknown or ambiguous workspace ${workspaceId}`);
    }
    result.push({ kind: "repository", value: repositories[0]!.key });
  }
  for (const value of parsed.options.get("tag") ?? []) {
    result.push({ kind: "tag", value });
  }
  if (result.length === 0) {
    throw new UsageError(
      "provide one or more --repository, --namespace, --workspace, or --tag patterns; ask the user which patterns belong to this Space",
    );
  }
  return result;
}

function requiredSpace(catalog: Catalog, id: string): Space {
  const space = catalog.getSpace(id);
  if (!space) {
    throw new Error(`unknown space ${id}`);
  }
  return space;
}

function writeManagementResult(
  stdout: Writer,
  result: Space | Space[] | RepositoryInventoryItem[] | { id: string },
  json: boolean,
): void {
  if (json) {
    stdout.write(`${JSON.stringify({ schemaVersion: 1, data: result })}\n`);
    return;
  }
  const values = Array.isArray(result) ? result : [result];
  for (const value of values) {
    if ("matchers" in value) {
      stdout.write(`${value.id}\t${value.name}\t${value.matchers.map(({ kind, value: matcher }) => `${kind}:${matcher}`).join(",")}\n`);
    } else if ("key" in value) {
      stdout.write(`${value.key}\t${value.name}\t${value.workspaceIds.join(",")}\n`);
    } else {
      stdout.write(`${value.id}\n`);
    }
  }
}

async function runValidate(
  args: string[],
  stdout: Writer,
): Promise<number> {
  const parsed = parseArguments(args, new Set(["json"]));
  rejectUnknownOptions(parsed, new Set(["json"]));
  const path = parsed.positionals[0];
  if (!path) {
    throw new UsageError("validation path is required");
  }
  if (parsed.positionals.length > 1) {
    throw new UsageError("validate accepts one document path");
  }
  const markdown = await readValidationTarget(path);
  const validation = await validateMermaidMarkdown(markdown);
  if (hasFlag(parsed, "json")) {
    stdout.write(`${JSON.stringify({ schemaVersion: 1, validation })}\n`);
  } else if (validation.valid) {
    stdout.write(
      `valid: ${validation.diagramCount} Mermaid diagram${
        validation.diagramCount === 1 ? "" : "s"
      }\n`,
    );
  } else {
    stdout.write(`${new MermaidValidationError(validation).message}\n`);
  }
  return validation.valid ? 0 : 1;
}

async function readValidationTarget(path: string): Promise<string> {
  const requestedPath = resolve(path);
  if (extname(requestedPath).toLowerCase() !== ".md") {
    throw new Error("only Markdown files can be validated");
  }
  const requestedInfo = await lstat(requestedPath);
  if (requestedInfo.isSymbolicLink()) {
    throw new Error("validation path must not be a symlink");
  }
  // The explicit CLI path is the authorization boundary for this read. Resolve
  // it before opening and refuse link traversal at the final component.
  const canonicalPath = await realpath(requestedPath);
  const handle = await open(
    canonicalPath,
    fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0),
  );
  try {
    const info = await handle.stat();
    if (!info.isFile()) {
      throw new Error("validation target must be a regular file");
    }
    if (info.size > MAX_VALIDATION_BYTES) {
      throw new Error(`document exceeds ${MAX_VALIDATION_BYTES} bytes`);
    }
    const content = await handle.readFile();
    if (content.length > MAX_VALIDATION_BYTES) {
      throw new Error(`document exceeds ${MAX_VALIDATION_BYTES} bytes`);
    }
    return content.toString("utf8");
  } finally {
    await handle.close();
  }
}

function validationReportFromError(
  error: unknown,
): MermaidValidationReport | undefined {
  if (error instanceof MermaidValidationError) {
    return error.report;
  }
  if (error instanceof DeskApiError) {
    return error.validation;
  }
  return undefined;
}

async function runWeb(
  catalog: Catalog,
  statePath: string,
  configuration: WebConfiguration,
  stdout: Writer,
  options: RunOptions,
): Promise<number> {
  const token = await readOrCreateAuthToken(statePath);
  const startServer = options.startServer ?? startDeskServer;
  let publicUrl = configuration.publicUrl;
  let server: RunningDeskServer;
  try {
    server = await startServer({
      catalog,
      host: "127.0.0.1",
      port: configuration.port,
      token,
      ...(publicUrl ? { publicUrl } : {}),
    });
  } catch (error) {
    if (!shouldTryFallback(error, configuration)) {
      throw error;
    }
    server = await startServer({
      catalog,
      host: "127.0.0.1",
      port: FALLBACK_DESK_PORT,
      token,
      publicUrl: DEFAULT_DESK_ORIGIN,
    });
    let proxied: boolean;
    try {
      proxied = await (
        options.ensureTraefikRoute ?? ensureDefaultTraefikRoute
      )();
    } catch (routeError) {
      await server.close();
      throw routeError;
    }
    if (proxied) {
      publicUrl = DEFAULT_DESK_ORIGIN;
    } else {
      await server.close();
      publicUrl = directPublicUrl(FALLBACK_DESK_PORT);
      server = await startServer({
        catalog,
        host: "127.0.0.1",
        port: FALLBACK_DESK_PORT,
        token,
        publicUrl,
      });
    }
  }
  const descriptor = descriptorForServer(server);
  const descriptorPath = daemonDescriptorPath(statePath);
  try {
    await writeDaemonDescriptor(descriptorPath, descriptor);
    stdout.write(`mdmaid.desk web: ${server.webUrl}\n`);
    if (publicUrl?.startsWith("https://")) {
      stdout.write(`proxy target: ${server.url}\n`);
    }
    stdout.write("Press Ctrl-C to stop the local service.\n");
    await (options.waitForShutdown ?? waitForShutdown)(server);
  } finally {
    try {
      await removeDaemonDescriptor(descriptorPath, descriptor);
    } finally {
      await server.close();
    }
  }
  return 0;
}

function parseWebConfiguration(args: string[]): WebConfiguration {
  const parsed = parseArguments(args);
  if (parsed.positionals.length > 0) {
    throw new UsageError("web accepts options only");
  }
  rejectUnknownOptions(parsed, new Set(["port", "public-url"]));
  const configuredPublicUrl = parsePublicUrl(
    firstOption(parsed, "public-url"),
  );
  const configuredPort = firstOption(parsed, "port");
  const port = parsePort(
    configuredPort ??
      inferDirectHttpPort(configuredPublicUrl) ??
      String(DEFAULT_DESK_PORT),
  );
  const publicUrl =
    configuredPublicUrl ??
    (port === 0 ? undefined : directPublicUrl(port));
  if (publicUrl !== undefined) {
    validateDirectHttpPort(publicUrl, port);
  }
  return {
    explicitPort: configuredPort !== undefined,
    explicitPublicUrl: configuredPublicUrl !== undefined,
    port,
    publicUrl,
  };
}

async function runPreview(
  statePath: string, args: string[], stdout: Writer, options: RunOptions,
): Promise<number> {
  const parsed = parseArguments(args);
  rejectUnknownOptions(parsed, new Set(["document"]));
  const documentId = requiredOption(parsed, "document");
  if (parsed.positionals.length || !/^doc-[a-f0-9]{20}$/.test(documentId)) {
    throw new UsageError("preview requires --document <document-id>");
  }
  const connection = await (options.connectDaemonInfo ?? connectToDaemonInfo)(statePath);
  if (!connection) throw new Error("Start the shared mdmaid-desk daemon before opening an editor preview");
  await connection.client.requireCapabilities("live-buffer-previews-v1");
  await pipePreview(connection.url, connection.descriptor.token, documentId, options.input ?? process.stdin,
    (preview) => stdout.write(JSON.stringify({ schemaVersion: 1, preview }) + "\n"), options.signal);
  return 0;
}

async function runTerminal(
  statePath: string,
  args: string[],
  options: RunOptions,
): Promise<number> {
  const parsed = parseArguments(args);
  rejectUnknownOptions(parsed, new Set(["document", "preview"]));
  if (parsed.positionals.length) throw new UsageError("tui accepts options only");
  const documentId = firstOption(parsed, "document");
  const previewId = firstOption(parsed, "preview");
  if (documentId && !/^doc-[a-f0-9]{20}$/.test(documentId)) throw new UsageError("Invalid document ID");
  if (previewId && (!documentId || !/^preview-[a-f0-9]{32}$/.test(previewId))) {
    throw new UsageError("--preview requires --document and a valid preview ID");
  }
  const io: TuiIo = { ...(documentId ? { documentId } : {}), ...(previewId ? { previewId } : {}) };
  const reconnect = () => (options.connectDaemon ?? connectToDaemon)(statePath);
  const running = await reconnect();
  if (running) {
    await (options.runTui ?? runTerminalWorkspace)(running, { ...io, reconnect });
    return 0;
  }
  const catalog = await Catalog.open(statePath);
  const startServer = options.startServer ?? startDeskServer;
  try {
    const server = await startServer({ catalog, host: "127.0.0.1", port: 0 });
    try {
      const client = new DeskApiClient(server.url, server.token);
      if (!process.env.SSH_CONNECTION && !process.env.SSH_TTY && !process.env.SSH_CLIENT &&
          (process.platform === "darwin" || (process.platform === "linux" && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY)))) {
        io.openExplorerFile = async (root, path) => {
          const name = await localExplorerPath(catalog, root, path);
          await new Promise<void>((done, fail) => {
            execFile(process.platform === "darwin" ? "/usr/bin/open" : "xdg-open", [name],
              {timeout: 15000}, error => error ? fail(error) : done());
          });
        };
      }
      await (options.runTui ?? runTerminalWorkspace)(client, io);
    } finally {
      await server.close();
    }
  } finally {
    catalog.close();
  }
  return 0;
}

async function runDaemon(
  statePath: string,
  args: string[],
  stdout: Writer,
  options: RunOptions,
): Promise<number> {
  const action = args[0];
  if (!action) {
    throw new UsageError(
      "daemon action must be start, status, stop, install, or uninstall",
    );
  }
  const parsed = parseArguments(args.slice(1));
  if (parsed.positionals.length > 0) {
    throw new UsageError(`${action} accepts options only`);
  }

  if (action === "start") {
    rejectUnknownOptions(parsed, new Set(["port"]));
    const selected = firstOption(parsed, "port");
    const port = selected === undefined ? undefined : parsePort(selected);
    const connection = await (
      options.startDaemon ?? startBackgroundDaemon
    )(statePath, port);
    stdout.write(
      `daemon started (pid ${connection.descriptor.pid}, port ${connection.descriptor.port})\n`,
    );
    stdout.write(`mdmaid.desk web: ${daemonWebUrl(connection)}\n`);
    return 0;
  }

  if (action === "status") {
    rejectUnknownOptions(parsed, new Set());
    const connection = await (
      options.connectDaemonInfo ?? connectToDaemonInfo
    )(statePath);
    if (!connection) {
      stdout.write("daemon stopped\n");
      return 1;
    }
    stdout.write(
      `daemon running (pid ${connection.descriptor.pid}, port ${connection.descriptor.port})\n`,
    );
    stdout.write(`mdmaid.desk web: ${daemonWebUrl(connection)}\n`);
    return 0;
  }

  if (action === "stop") {
    rejectUnknownOptions(parsed, new Set());
    const stopped = await (
      options.stopDaemon ?? stopBackgroundDaemon
    )(statePath);
    stdout.write(stopped ? "daemon stopped\n" : "daemon already stopped\n");
    return 0;
  }

  if (action === "install") {
    rejectUnknownOptions(parsed, new Set(["port"]));
    const selected = firstOption(parsed, "port");
    const port = selected === undefined ? undefined : parsePort(selected);
    await (options.installUserService ?? installLoginService)(statePath, port);
    stdout.write("user service installed and started\n");
    return 0;
  }

  if (action === "uninstall") {
    rejectUnknownOptions(parsed, new Set());
    await (options.uninstallUserService ?? uninstallLoginService)(statePath);
    stdout.write("user service uninstalled\n");
    return 0;
  }

  throw new UsageError(
    "daemon action must be start, status, stop, install, or uninstall",
  );
}

function daemonWebUrl(connection: DaemonConnection): string {
  const publicUrl =
    connection.descriptor.publicUrl ??
    directPublicUrl(connection.descriptor.port);
  return `${publicUrl}/?token=${encodeURIComponent(connection.descriptor.token)}`;
}

function shouldTryFallback(
  error: unknown,
  configuration: WebConfiguration,
): boolean {
  return (
    !configuration.explicitPort &&
    !configuration.explicitPublicUrl &&
    error instanceof Error &&
    "code" in error &&
    (error.code === "EADDRINUSE" || error.code === "EACCES")
  );
}

function directPublicUrl(port: number): string {
  return port === DEFAULT_DESK_PORT
    ? DEFAULT_DESK_ORIGIN
    : `http://mdmaid.desk.localhost:${port}`;
}

function parsePort(value: string): number {
  if (!/^\d+$/.test(value)) {
    throw new UsageError("port must be an integer between 0 and 65535");
  }
  const port = Number(value);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65_535) {
    throw new UsageError("port must be an integer between 0 and 65535");
  }
  return port;
}

function parsePublicUrl(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  try {
    return normalizePublicUrl(value);
  } catch (error) {
    throw new UsageError(
      error instanceof Error ? error.message : "invalid public URL",
    );
  }
}

function inferDirectHttpPort(publicUrl: string | undefined): string | undefined {
  if (!publicUrl?.startsWith("http://")) {
    return undefined;
  }
  return new URL(publicUrl).port || "80";
}

function validateDirectHttpPort(publicUrl: string, port: number): void {
  if (!publicUrl.startsWith("http://")) {
    return;
  }
  const publicPort = Number(new URL(publicUrl).port || "80");
  if (publicPort !== port) {
    throw new UsageError("HTTP public URL port must match server port");
  }
}

function waitForShutdown(_server: RunningDeskServer): Promise<void> {
  return new Promise((resolveShutdown) => {
    const finish = (): void => {
      process.off("SIGINT", finish);
      process.off("SIGTERM", finish);
      resolveShutdown();
    };
    process.once("SIGINT", finish);
    process.once("SIGTERM", finish);
  });
}

function runWorkspaceList(
  catalog: Catalog,
  args: string[],
  stdout: Writer,
): number {
  const action = args[0];
  if (action === "list") {
    for (const workspace of catalog.listWorkspaces()) {
      stdout.write(`${workspace.id}\t${workspace.name}\t${workspace.root}\n`);
    }
    return 0;
  }
  throw new UsageError("workspace action must be add, reconcile, or list");
}

async function runWorkspaceAdd(
  statePath: string,
  args: string[],
  stdout: Writer,
  options: RunOptions,
): Promise<number> {
  const parsed = parseArguments(args);
  const root = parsed.positionals[0];
  if (!root) {
    throw new UsageError("workspace root is required");
  }
  if (parsed.positionals.length > 1) {
    throw new UsageError("workspace add accepts one root");
  }
  const id = requiredOption(parsed, "id");
  const name = firstOption(parsed, "name") ?? id;
  const artifactRoots = parsed.options.get("artifact-root") ?? [root];
  const repository = firstOption(parsed, "repository");
  const repositoryName = firstOption(parsed, "repository-name");
  rejectUnknownOptions(
    parsed,
    new Set([
      "id",
      "name",
      "artifact-root",
      "repository",
      "repository-name",
    ]),
  );

  const input: AddWorkspaceInput = {
    id,
    name,
    root,
    artifactRoots,
    ...(repository === undefined ? {} : { repository }),
    ...(repositoryName === undefined ? {} : { repositoryName }),
  };
  const client = await (options.connectDaemon ?? connectToDaemon)(statePath);
  if (client) {
    await client.addWorkspace(input);
  } else {
    const catalog = await Catalog.open(statePath);
    try {
      await catalog.addWorkspace(input);
    } finally {
      catalog.close();
    }
  }
  stdout.write(`workspace ${id} added: ${root}\n`);
  return 0;
}

async function runWorkspaceReconcile(
  statePath: string,
  args: string[],
  stdout: Writer,
  options: RunOptions,
): Promise<number> {
  const parsed = parseArguments(
    args,
    new Set(["discard-archived-conflicts", "apply", "json"]),
  );
  const sourceWorkspaceId = parsed.positionals[0];
  if (!sourceWorkspaceId) {
    throw new UsageError("source workspace id is required");
  }
  if (parsed.positionals.length > 1) {
    throw new UsageError("workspace reconcile accepts one source workspace id");
  }
  rejectUnknownOptions(
    parsed,
    new Set(["into", "discard-archived-conflicts", "apply", "json"]),
  );
  const input = {
    targetWorkspaceId: requiredOption(parsed, "into"),
    discardArchivedConflicts: hasFlag(parsed, "discard-archived-conflicts"),
    apply: hasFlag(parsed, "apply"),
  };
  const client = await (options.connectDaemon ?? connectToDaemon)(statePath);
  const reconciliation = client
    ? await (async () => {
        await client.requireCapabilities("workspace-reconciliation-v1");
        return client.reconcileWorkspace(sourceWorkspaceId, input);
      })()
    : await (async () => {
        const catalog = await Catalog.open(statePath);
        try {
          return catalog.reconcileWorkspace({ sourceWorkspaceId, ...input });
        } finally {
          catalog.close();
        }
      })();
  if (hasFlag(parsed, "json")) {
    stdout.write(`${JSON.stringify({ schemaVersion: 1, data: reconciliation })}\n`);
  } else {
    stdout.write(
      `${reconciliation.applied ? "reconciled" : "dry run"}: ` +
        `${reconciliation.sourceWorkspaceId} -> ${reconciliation.targetWorkspaceId}; ` +
        `${reconciliation.movedDocumentIds.length} moved, ` +
        `${reconciliation.discardedDocumentIds.length} discarded, ` +
        `${reconciliation.blockingConflicts.length} blocked\n`,
    );
    if (!reconciliation.applied) {
      stdout.write("Run again with --apply to commit this reconciliation.\n");
    }
  }
  return reconciliation.blockingConflicts.length === 0 ? 0 : 1;
}

async function runRegister(
  statePath: string,
  args: string[],
  stdout: Writer,
  options: RunOptions,
): Promise<number> {
  const parsed = parseArguments(args, new Set(["live", "wait", "json"]));
  const path = parsed.positionals[0];
  if (!path) {
    throw new UsageError("document path is required");
  }
  if (parsed.positionals.length > 1) {
    throw new UsageError("register accepts one document path");
  }
  rejectUnknownOptions(
    parsed,
    new Set([
      "workspace",
      "task",
      "feature-name",
      "producer",
      "kind",
      "title",
      "attention",
      "tag",
      "expect",
      "request-message",
      "live",
      "wait",
      "json",
    ]),
  );

  const kind = (firstOption(parsed, "kind") ?? "other") as DocumentKind;
  if (!DOCUMENT_KINDS.has(kind)) {
    throw new UsageError(`unknown document kind ${kind}`);
  }
  const attention = (firstOption(parsed, "attention") ??
    "none") as Attention;
  if (!ATTENTION_STATES.has(attention)) {
    throw new UsageError(`unknown attention state ${attention}`);
  }

  const taskId = firstOption(parsed, "task");
  const featureName = firstOption(parsed, "feature-name");
  const producer = firstOption(parsed, "producer");
  const tags = parsed.options.get("tag");
  const review = parseReviewPublicationOptions(parsed);
  // `register` is always a live reference. The flag is accepted so callers can
  // state and discover that intent without changing the API payload.
  const input: RegisterDocumentInput = {
    workspaceId: requiredOption(parsed, "workspace"),
    ...(taskId ? { taskId } : {}),
    ...(featureName ? { featureName } : {}),
    ...(producer ? { producer } : {}),
    kind,
    title: firstOption(parsed, "title") ?? basename(path, ".md"),
    path: resolve(path),
    attention,
    ...(tags === undefined ? {} : { tags }),
  };
  const client = await (options.connectDaemon ?? connectToDaemon)(statePath);
  let document: {
    id: string;
    revision: number;
    route?: string;
    projectId?: string;
    projectName?: string;
  };
  let reviewRequest: ReviewRequest | undefined;
  if (client) {
    document = await client.registerDocument(input);
    if (review.expect !== undefined) {
      reviewRequest = await client.createReviewRequest({
        documentId: document.id,
        documentRevision: document.revision,
        kind: review.expect,
        requestMessage: review.requestMessage,
      });
    }
  } else {
    const catalog = await Catalog.open(statePath);
    try {
      document = await catalog.registerDocument(input);
      if (review.expect !== undefined) {
        reviewRequest = await catalog.createReviewRequest({
          documentId: document.id,
          documentRevision: document.revision,
          kind: review.expect,
          requestMessage: review.requestMessage,
        });
      }
    } finally {
      catalog.close();
    }
  }
  if (review.wait && reviewRequest) {
    reviewRequest = await waitForReviewRequest(
      statePath,
      reviewRequest.id,
      options,
    );
  }
  writePublicationResult(
    stdout,
    "registered",
    path,
    document,
    reviewRequest,
    review.json,
  );
  return 0;
}

async function runImport(
  statePath: string,
  args: string[],
  stdout: Writer,
  options: RunOptions,
): Promise<number> {
  const { input, review } = parseImport(args);
  const client = await (options.connectDaemon ?? connectToDaemon)(statePath);
  let document: {
    id: string;
    revision: number;
    route?: string;
    projectId?: string;
    projectName?: string;
  };
  let reviewRequest: ReviewRequest | undefined;
  if (client) {
    document = await client.importDocument(input);
    if (review.expect !== undefined) {
      reviewRequest = await client.createReviewRequest({
        documentId: document.id,
        documentRevision: document.revision,
        kind: review.expect,
        requestMessage: review.requestMessage,
      });
    }
  } else {
    const catalog = await Catalog.open(statePath);
    try {
      document = await catalog.importDocument(input);
      if (review.expect !== undefined) {
        reviewRequest = await catalog.createReviewRequest({
          documentId: document.id,
          documentRevision: document.revision,
          kind: review.expect,
          requestMessage: review.requestMessage,
        });
      }
    } finally {
      catalog.close();
    }
  }
  if (review.wait && reviewRequest) {
    reviewRequest = await waitForReviewRequest(
      statePath,
      reviewRequest.id,
      options,
    );
  }
  writePublicationResult(
    stdout,
    "imported",
    input.path,
    document,
    reviewRequest,
    review.json,
  );
  return 0;
}

function parseImport(args: string[]): {
  input: ImportDocumentInput;
  review: ReviewPublicationOptions;
} {
  const parsed = parseArguments(args, new Set(["wait", "json"]));
  const path = parsed.positionals[0];
  if (!path) {
    throw new UsageError("document path is required");
  }
  if (parsed.positionals.length > 1) {
    throw new UsageError("import accepts one document path");
  }
  rejectUnknownOptions(
    parsed,
    new Set([
      "workspace",
      "task",
      "feature-name",
      "producer",
      "kind",
      "title",
      "attention",
      "tag",
      "expect",
      "request-message",
      "wait",
      "json",
    ]),
  );
  const kind = (firstOption(parsed, "kind") ?? "other") as DocumentKind;
  if (!DOCUMENT_KINDS.has(kind)) {
    throw new UsageError(`unknown document kind ${kind}`);
  }
  const attention = (firstOption(parsed, "attention") ?? "none") as Attention;
  if (!ATTENTION_STATES.has(attention)) {
    throw new UsageError(`unknown attention state ${attention}`);
  }
  const taskId = firstOption(parsed, "task");
  const featureName = firstOption(parsed, "feature-name");
  const producer = firstOption(parsed, "producer");
  const tags = parsed.options.get("tag");
  const input: ImportDocumentInput = {
    workspaceId: requiredOption(parsed, "workspace"),
    ...(taskId ? { taskId } : {}),
    ...(featureName ? { featureName } : {}),
    ...(producer ? { producer } : {}),
    kind,
    title: firstOption(parsed, "title") ?? basename(path, ".md"),
    path: resolve(path),
    attention,
    ...(tags === undefined ? {} : { tags }),
  };
  return { input, review: parseReviewPublicationOptions(parsed) };
}

interface ReviewPublicationOptions {
  expect?: ReviewKind;
  requestMessage: string;
  wait: boolean;
  json: boolean;
}

function parseReviewPublicationOptions(
  parsed: ParsedArguments,
): ReviewPublicationOptions {
  const rawExpectation = firstOption(parsed, "expect");
  const requestMessage = firstOption(parsed, "request-message");
  const wait = hasFlag(parsed, "wait");
  if (rawExpectation === undefined) {
    if (requestMessage !== undefined) {
      throw new UsageError("--request-message requires --expect");
    }
    if (wait) {
      throw new UsageError("--wait requires --expect");
    }
    return { requestMessage: "", wait: false, json: hasFlag(parsed, "json") };
  }
  if (!REVIEW_KINDS.has(rawExpectation as ReviewKind)) {
    throw new UsageError(`unknown review expectation ${rawExpectation}`);
  }
  return {
    expect: rawExpectation as ReviewKind,
    requestMessage: requestMessage ?? "",
    wait,
    json: hasFlag(parsed, "json"),
  };
}

function writePublicationResult(
  stdout: Writer,
  action: "registered" | "imported",
  path: string,
  document: {
    id: string;
    revision: number;
    route?: string;
    projectId?: string;
    projectName?: string;
  },
  reviewRequest: ReviewRequest | undefined,
  json: boolean,
): void {
  if (json) {
    stdout.write(
      `${JSON.stringify({
        schemaVersion: 1,
        document: {
          id: document.id,
          revision: document.revision,
          route: document.route ?? `/d/${document.id}`,
          ...(document.projectId === undefined
            ? {}
            : {
                project: {
                  id: document.projectId,
                  name: document.projectName,
                  route: `/p/${document.projectId}`,
                },
              }),
        },
        ...(reviewRequest === undefined ? {} : { reviewRequest }),
      })}\n`,
    );
    return;
  }
  stdout.write(`${action} ${document.id}: ${path}\n`);
  if (document.projectName) {
    stdout.write(`project ${document.projectName}\n`);
  }
  if (reviewRequest) {
    stdout.write(
      `review ${reviewRequest.id}: ${reviewRequest.status}${
        reviewRequest.response?.message
          ? ` — ${reviewRequest.response.message}`
          : ""
      }\n`,
    );
  }
}

async function runReview(
  statePath: string,
  args: string[],
  stdout: Writer,
  options: RunOptions,
): Promise<number> {
  const action = args[0];
  if (!action) {
    throw new UsageError("review action is required");
  }
  const parsed = parseArguments(args.slice(1), new Set(["json"]));
  const id = parsed.positionals[0];
  if (!id) {
    throw new UsageError(
      action === "create" ? "document id is required" : "review id is required",
    );
  }
  if (parsed.positionals.length > 1) {
    throw new UsageError(`review ${action} accepts one id`);
  }

  let request: ReviewRequest;
  if (action === "create") {
    rejectUnknownOptions(
      parsed,
      new Set(["revision", "kind", "message", "json"]),
    );
    const kind = (firstOption(parsed, "kind") ?? "plan-decision") as ReviewKind;
    if (!REVIEW_KINDS.has(kind)) {
      throw new UsageError(`unknown review kind ${kind}`);
    }
    const revision = optionalPositiveInteger(parsed, "revision");
    const input = {
      documentId: id,
      ...(revision === undefined ? {} : { documentRevision: revision }),
      kind,
      requestMessage: firstOption(parsed, "message") ?? "",
    };
    const client = await (options.connectDaemon ?? connectToDaemon)(statePath);
    if (client) {
      request = await client.createReviewRequest(input);
    } else {
      const catalog = await Catalog.open(statePath);
      try {
        request = await catalog.createReviewRequest(input);
      } finally {
        catalog.close();
      }
    }
  } else if (action === "show") {
    rejectUnknownOptions(parsed, new Set(["json"]));
    request = await loadReviewRequest(statePath, id, options);
  } else if (action === "wait") {
    rejectUnknownOptions(parsed, new Set(["json"]));
    request = await waitForReviewRequest(statePath, id, options);
  } else if (action === "respond") {
    rejectUnknownOptions(parsed, new Set(["outcome", "message", "json"]));
    const outcome = requiredOption(parsed, "outcome") as ReviewOutcome;
    if (!REVIEW_OUTCOMES.has(outcome)) {
      throw new UsageError(`unknown review outcome ${outcome}`);
    }
    const input = {
      outcome,
      message: firstOption(parsed, "message") ?? "",
    };
    const client = await (options.connectDaemon ?? connectToDaemon)(statePath);
    if (client) {
      request = await client.respondToReviewRequest(id, input);
    } else {
      const catalog = await Catalog.open(statePath);
      try {
        request = await catalog.respondToReviewRequest(id, input);
      } finally {
        catalog.close();
      }
    }
  } else {
    throw new UsageError(
      "review action must be create, show, wait, or respond",
    );
  }
  writeReviewResult(stdout, request, hasFlag(parsed, "json"));
  return 0;
}

async function runComments(
  statePath: string,
  args: string[],
  stdout: Writer,
  options: RunOptions,
): Promise<number> {
  const parsed = parseArguments(args, new Set(["json"]));
  rejectUnknownOptions(parsed, new Set(["space", "json"]));
  const reference = parsed.positionals[0];
  if (!reference || parsed.positionals.length !== 1) {
    throw new UsageError("comments requires one document URL or ID");
  }
  let documentId = reference;
  let spaceId = firstOption(parsed, "space");
  if (!/^doc-[a-f0-9]{20}$/.test(reference)) {
    // A shared URL identifies a local document. Never connect or send credentials to its host.
    const url = URL.parse(reference);
    const id = url?.pathname.match(/^\/d\/(doc-[a-f0-9]{20})$/)?.[1];
    if (!url || !id || !["http:", "https:"].includes(url.protocol) ||
        url.username || url.password || url.searchParams.getAll("space").length > 1 ||
        [...url.searchParams.keys()].some(key => !["space", "view", "actions"].includes(key))) {
      throw new UsageError("expected a credential-free document URL or document ID");
    }
    documentId = id;
    const urlSpace = url.searchParams.get("space");
    if (urlSpace !== null && spaceId !== undefined && spaceId !== urlSpace) {
      throw new UsageError("--space conflicts with the document URL");
    }
    spaceId = urlSpace ?? spaceId;
  }
  if (spaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(spaceId)) {
    throw new UsageError("invalid Space id");
  }
  const scope = spaceId === undefined ? {} : { spaceId };
  const client = await (options.connectDaemon ?? connectToDaemon)(statePath);
  if (client) await client.requireCapabilities("document-comments-v1");
  const catalog = client ? undefined : await Catalog.open(statePath);
  try {
    const result = client
      ? await client.getComments(documentId, scope)
      : catalog!.getComments(documentId, scope);
    if (hasFlag(parsed, "json")) {
      stdout.write(`${JSON.stringify({ schemaVersion: 1, ...result })}\n`);
    } else {
      stdout.write(`${documentId}@${result.documentRevision} · ${result.comments.length} comments\n`);
      for (const { intent, anchor, message } of result.comments) {
        const location = anchor.kind === "markdown-v1"
          ? `line ${anchor.start.line} “${anchor.exact}”`
          : anchor.kind === "diff-file-v1" ? anchor.path
          : `${anchor.path} (${anchor.side}) ${anchor.line}${anchor.endLine ? "-" + anchor.endLine : ""}`;
        stdout.write(sanitizeTerminalText(`${intent} · ${location} — ${message}`) + "\n");
      }
    }
    return 0;
  } finally {
    catalog?.close();
  }
}

async function runFeedback(
  statePath: string,
  args: string[],
  stdout: Writer,
  options: RunOptions,
): Promise<number> {
  const action = args[0];
  if (action !== "show" && action !== "list") {
    throw new UsageError("feedback action must be show or list");
  }
  const parsed = parseArguments(args.slice(1), new Set(["json"]));
  const scope = firstOption(parsed, "space") === undefined
    ? {}
    : { spaceId: firstOption(parsed, "space")! };
  const client = await (options.connectDaemon ?? connectToDaemon)(statePath);
  if (client) await client.requireCapabilities("document-feedback-v1");
  const catalog = client ? undefined : await Catalog.open(statePath);
  try {
    if (action === "show") {
      rejectUnknownOptions(parsed, new Set(["space", "json"]));
      const id = parsed.positionals[0];
      if (!id || parsed.positionals.length !== 1) {
        throw new UsageError("feedback show requires one feedback id");
      }
      const feedback = client
        ? await client.getFeedback(id, scope)
        : catalog!.getFeedback(id, scope);
      if (!feedback) throw new Error(`unknown feedback ${id}`);
      writeFeedbackResult(stdout, feedback, hasFlag(parsed, "json"));
      return 0;
    }

    rejectUnknownOptions(
      parsed,
      new Set(["document", "revision", "cursor", "limit", "space", "json"]),
    );
    if (parsed.positionals.length > 0) {
      throw new UsageError("feedback list accepts options only");
    }
    const documentId = requiredOption(parsed, "document");
    const documentRevision = optionalPositiveInteger(parsed, "revision");
    const limit = optionalPositiveInteger(parsed, "limit");
    if (limit !== undefined && limit > 100) {
      throw new UsageError("--limit must be at most 100");
    }
    const cursor = firstOption(parsed, "cursor");
    const page = client
      ? await client.listFeedback({
          documentId,
          ...(documentRevision === undefined ? {} : { documentRevision }),
          ...(cursor === undefined ? {} : { cursor }),
          ...(limit === undefined ? {} : { limit }),
        }, scope)
      : catalog!.listFeedback({
          documentId,
          ...(documentRevision === undefined ? {} : { documentRevision }),
          ...(cursor === undefined ? {} : { cursor }),
          ...(limit === undefined ? {} : { limit }),
        }, scope);
    writeFeedbackPage(stdout, page, hasFlag(parsed, "json"));
    return 0;
  } finally {
    catalog?.close();
  }
}

function writeFeedbackResult(
  stdout: Writer,
  feedback: FeedbackSubmission,
  json: boolean,
): void {
  if (json) {
    stdout.write(`${JSON.stringify({ schemaVersion: 1, feedback })}\n`);
    return;
  }
  stdout.write(
    `${feedback.id}\t${feedback.documentId}@${feedback.documentRevision}\t${feedback.route}\n`,
  );
}

function writeFeedbackPage(
  stdout: Writer,
  page: FeedbackPage,
  json: boolean,
): void {
  if (json) {
    stdout.write(`${JSON.stringify({ schemaVersion: 1, page })}\n`);
    return;
  }
  for (const feedback of page.items) {
    writeFeedbackResult(stdout, feedback, false);
  }
  if (page.nextCursor !== undefined) {
    stdout.write(`next\t${page.nextCursor}\n`);
  }
}

function writeReviewResult(
  stdout: Writer,
  request: ReviewRequest,
  json: boolean,
): void {
  if (json) {
    stdout.write(
      `${JSON.stringify({ schemaVersion: 1, reviewRequest: request })}\n`,
    );
    return;
  }
  stdout.write(
    `review ${request.id}: ${request.status}${
      request.response?.message ? ` — ${request.response.message}` : ""
    }\n`,
  );
}

async function loadReviewRequest(
  statePath: string,
  id: string,
  options: RunOptions,
): Promise<ReviewRequest> {
  const client = await (options.connectDaemon ?? connectToDaemon)(statePath);
  if (client) {
    return await client.getReviewRequest(id);
  }
  const catalog = await Catalog.open(statePath);
  try {
    const request = catalog.getReviewRequest(id);
    if (!request) {
      throw new Error(`unknown review request ${id}`);
    }
    return request;
  } finally {
    catalog.close();
  }
}

async function waitForReviewRequest(
  statePath: string,
  id: string,
  options: RunOptions,
): Promise<ReviewRequest> {
  const interval = options.reviewPollIntervalMs ?? 1_000;
  const resumeWithUpdatedCli = async (): Promise<ReviewRequest> =>
    await (options.resumeReviewWait ?? ((reviewId, signal) =>
      resumeReviewWaitWithUpdatedCli(
        reviewId,
        signal,
        options.updatedCliEntryPath,
      )))(id, options.signal);
  while (true) {
    throwIfAborted(options.signal);
    if (installedPackageVersionChanged(options)) {
      return await resumeWithUpdatedCli();
    }
    const client = await (options.connectDaemon ?? connectToDaemon)(statePath);
    if (client) {
      try {
        return await waitForReviewEvent(
          client,
          id,
          options.signal,
          interval,
          () => installedPackageVersionChanged(options),
        );
      } catch (error) {
        if (error instanceof InstalledPackageVersionChanged) {
          return await resumeWithUpdatedCli();
        }
        if (options.signal?.aborted) {
          throw new Error("review wait cancelled");
        }
        if (error instanceof DeskApiError && error.status < 500) {
          throw error;
        }
        if (
          error instanceof Error &&
          error.message.startsWith("unknown review")
        ) {
          throw error;
        }
      }
    } else {
      const catalog = await Catalog.open(statePath);
      let request: ReviewRequest | undefined;
      try {
        request = catalog.getReviewRequest(id);
      } finally {
        catalog.close();
      }
      if (!request) {
        throw new Error(`unknown review request ${id}`);
      }
      if (request.status !== "pending") {
        return request;
      }
    }
    await abortableDelay(interval, options.signal);
  }
}

async function waitForReviewEvent(
  client: DeskApiClient,
  id: string,
  signal?: AbortSignal,
  updateCheckIntervalMs = 1_000,
  packageVersionChanged: () => boolean = () => false,
): Promise<ReviewRequest> {
  const current = await client.getReviewRequest(id);
  if (current.status !== "pending") {
    return current;
  }
  const controller = new AbortController();
  return await new Promise<ReviewRequest>((resolvePromise, reject) => {
    let settled = false;
    let checking = false;
    const updateTimer = setInterval(() => {
      if (packageVersionChanged()) {
        finish(() => reject(new InstalledPackageVersionChanged()));
      }
    }, updateCheckIntervalMs);
    const finish = (operation: () => void): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearInterval(updateTimer);
      controller.abort();
      signal?.removeEventListener("abort", onAbort);
      operation();
    };
    const onAbort = (): void => {
      finish(() => reject(new Error("review wait cancelled")));
    };
    const check = (): void => {
      if (settled || checking) {
        return;
      }
      checking = true;
      void client
        .getReviewRequest(id)
        .then((request) => {
          if (request.status !== "pending") {
            finish(() => resolvePromise(request));
          }
        })
        .catch((error: unknown) => finish(() => reject(error)))
        .finally(() => {
          checking = false;
        });
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    void client
      .subscribeCatalog(
        check,
        { signal: controller.signal, onReady: check },
      )
      .then(() => {
        if (!settled) {
          finish(() => reject(new Error("daemon event stream ended")));
        }
      })
      .catch((error: unknown) => finish(() => reject(error)));
  });
}

function installedPackageVersionChanged(options: RunOptions): boolean {
  try {
    const runningVersion = options.runningPackageVersion ??
      RUNNING_PACKAGE_VERSION;
    const installedVersion = (
      options.readInstalledPackageVersion ?? readPackageVersion
    )();
    return installedVersion !== runningVersion;
  } catch {
    // Package replacement is not necessarily atomic. Keep the existing wait
    // alive until the new installation exposes valid package metadata.
    return false;
  }
}

function resumeReviewWaitWithUpdatedCli(
  id: string,
  signal?: AbortSignal,
  updatedCliEntryPath?: string,
): Promise<ReviewRequest> {
  const entryPath = updatedCliEntryPath ?? process.argv[1];
  if (!entryPath) {
    throw new Error("cannot locate the CLI entrypoint for waiter update");
  }
  return new Promise<ReviewRequest>((resolvePromise, reject) => {
    execFile(
      process.execPath,
      [entryPath, "review", "wait", id, "--json"],
      {
        encoding: "utf8",
        env: process.env,
        maxBuffer: MAX_UPDATED_WAITER_OUTPUT_BYTES,
        signal,
      },
      (error, stdout, stderr) => {
        if (error) {
          if (signal?.aborted) {
            reject(new Error("review wait cancelled"));
            return;
          }
          const detail = stderr.trim();
          reject(
            new Error(
              detail === ""
                ? `updated review waiter failed: ${error.message}`
                : `updated review waiter failed: ${detail}`,
            ),
          );
          return;
        }
        try {
          resolvePromise(parseUpdatedReviewWaitOutput(stdout, id));
        } catch (parseError) {
          reject(parseError);
        }
      },
    );
  });
}

function parseUpdatedReviewWaitOutput(
  output: string,
  expectedId: string,
): ReviewRequest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    throw new Error("updated review waiter returned invalid JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("updated review waiter returned an invalid response");
  }
  const envelope = parsed as Record<string, unknown>;
  const request = envelope.reviewRequest;
  if (
    typeof envelope.schemaVersion !== "number" ||
    !Number.isSafeInteger(envelope.schemaVersion) ||
    envelope.schemaVersion < 1 ||
    typeof request !== "object" ||
    request === null ||
    Array.isArray(request)
  ) {
    throw new Error("updated review waiter returned an invalid response");
  }
  if (
    !isPublicReviewRequest(request) ||
    request.id !== expectedId ||
    request.status === "pending"
  ) {
    throw new Error("updated review waiter returned an invalid review request");
  }
  return structuredClone(request);
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new Error("review wait cancelled");
  }
}

async function abortableDelay(
  milliseconds: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  throwIfAborted(signal);
  await new Promise<void>((resolvePromise, reject) => {
    const finish = (): void => {
      signal?.removeEventListener("abort", onAbort);
      resolvePromise();
    };
    const timer = setTimeout(finish, milliseconds);
    const onAbort = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("review wait cancelled"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function optionalPositiveInteger(
  parsed: ParsedArguments,
  name: string,
): number | undefined {
  const raw = firstOption(parsed, name);
  if (raw === undefined) {
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new UsageError(`--${name} must be a positive integer`);
  }
  return value;
}

function runList(
  catalog: Catalog,
  args: string[],
  stdout: Writer,
): number {
  const parsed = parseArguments(args);
  if (parsed.positionals.length > 0) {
    throw new UsageError("list accepts options only");
  }
  rejectUnknownOptions(parsed, new Set(["workspace", "task", "space"]));
  const workspace = firstOption(parsed, "workspace");
  const task = firstOption(parsed, "task");
  const space = firstOption(parsed, "space");

  const documents = catalog.listDocuments(
    {},
    space === undefined ? {} : { spaceId: space },
  ).filter((document) => {
    if (workspace && document.workspaceId !== workspace) {
      return false;
    }
    if (task && document.taskId !== task) {
      return false;
    }
    return true;
  });
  for (const document of documents) {
    stdout.write(
      [
        document.id,
        document.workspaceId,
        document.taskId ?? "-",
        document.kind,
        document.attention,
        document.title,
        document.path,
      ].join("\t") + "\n",
    );
  }
  return 0;
}

interface ParsedArguments {
  positionals: string[];
  options: Map<string, string[]>;
}

function parseArguments(
  args: string[],
  booleanOptions: ReadonlySet<string> = new Set(),
): ParsedArguments {
  const parsed: ParsedArguments = {
    positionals: [],
    options: new Map(),
  };
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];
    if (value === undefined) {
      continue;
    }
    if (!value.startsWith("--")) {
      parsed.positionals.push(value);
      continue;
    }
    const name = value.slice(2);
    if (booleanOptions.has(name)) {
      const values = parsed.options.get(name) ?? [];
      values.push("true");
      parsed.options.set(name, values);
      continue;
    }
    const optionValue = args[index + 1];
    if (!name || optionValue === undefined || optionValue.startsWith("--")) {
      throw new UsageError(`option --${name || "unknown"} requires a value`);
    }
    const values = parsed.options.get(name) ?? [];
    values.push(optionValue);
    parsed.options.set(name, values);
    index += 1;
  }
  return parsed;
}

function hasFlag(parsed: ParsedArguments, name: string): boolean {
  return parsed.options.has(name);
}

function firstOption(
  parsed: ParsedArguments,
  name: string,
): string | undefined {
  return parsed.options.get(name)?.[0];
}

function requiredOption(parsed: ParsedArguments, name: string): string {
  const value = firstOption(parsed, name);
  if (!value) {
    throw new UsageError(`--${name} is required`);
  }
  return value;
}

function rejectUnknownOptions(
  parsed: ParsedArguments,
  allowed: Set<string>,
): void {
  for (const [name, values] of parsed.options) {
    if (!allowed.has(name)) {
      throw new UsageError(`unknown option --${name}`);
    }
    if (
      !["artifact-root", "tag", "repository", "namespace", "workspace"]
        .includes(name) &&
      values.length > 1
    ) {
      throw new UsageError(`option --${name} may be used only once`);
    }
  }
}

function defaultStatePath(): string {
  const stateHome =
    process.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state");
  return resolve(stateHome, "mdmaid.desk", "catalog.sqlite3");
}

const entryPath = process.argv[1];
if (entryPath && isEntrypoint(import.meta.url, entryPath)) {
  process.exitCode = await run(
    process.argv.slice(2),
    process.stdout,
    process.stderr,
  );
}

export function isEntrypoint(moduleUrl: string, entryPath: string): boolean {
  try {
    return (
      realpathSync(fileURLToPath(moduleUrl)) === realpathSync(resolve(entryPath))
    );
  } catch {
    return moduleUrl === pathToFileURL(resolve(entryPath)).href;
  }
}
