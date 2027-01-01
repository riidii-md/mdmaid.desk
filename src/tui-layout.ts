import { Chalk, type ChalkInstance } from "chalk";
import sliceAnsi from "slice-ansi";
import stringWidth from "string-width";
import { isTerminalBlocks, type TerminalBlock } from "./api-types.js";
import type { WebSyntaxKind } from "./web-client.js";
import { sanitizeTerminalText } from "./terminal-text.js";

interface ReaderLine {
  styled: string;
  plain: string;
  blockWidth: number;
  wide: boolean;
}

export interface ReaderLayout {
  lines: ReaderLine[];
  maxWidth: number;
  maxWideWidth: number;
}

export interface TuiBorders {
  bottomLeft: string;
  bottomRight: string;
  horizontal: string;
  middleLeft: string;
  middleRight: string;
  topLeft: string;
  topRight: string;
  vertical: string;
}

export interface TuiTheme {
  accent: ChalkInstance;
  addition: ChalkInstance;
  additionLine: ChalkInstance;
  brand: ChalkInstance;
  color: boolean;
  done: ChalkInstance;
  ink: ChalkInstance;
  line: ChalkInstance;
  muted: ChalkInstance;
  deletion: ChalkInstance;
  deletionLine: ChalkInstance;
  reading: ChalkInstance;
  syntax: Record<WebSyntaxKind, ChalkInstance>;
  styles: ChalkInstance;
}

export function createBorders(unicode: boolean): TuiBorders {
  return unicode
    ? {
        bottomLeft: "└",
        bottomRight: "┘",
        horizontal: "─",
        middleLeft: "├",
        middleRight: "┤",
        topLeft: "┌",
        topRight: "┐",
        vertical: "│",
      }
    : {
        bottomLeft: "+",
        bottomRight: "+",
        horizontal: "-",
        middleLeft: "+",
        middleRight: "+",
        topLeft: "+",
        topRight: "+",
        vertical: "|",
      };
}

export function createTuiTheme(color: boolean): TuiTheme {
  const styles = new Chalk({ level: color ? 3 : 0 });
  return {
    accent: styles.rgb(255, 119, 88),
    addition: styles.rgb(105, 198, 154),
    additionLine: styles.rgb(246, 241, 229).bgRgb(30, 82, 57),
    brand: styles.rgb(255, 119, 88).bold,
    color,
    done: styles.rgb(105, 198, 154),
    ink: styles,
    line: styles.rgb(143, 181, 175),
    muted: styles.rgb(170, 166, 154),
    deletion: styles.rgb(255, 111, 111),
    deletionLine: styles.rgb(246, 241, 229).bgRgb(92, 38, 42),
    reading: styles.rgb(124, 160, 255),
    syntax: {
      plain: styles,
      comment: styles.rgb(166, 180, 156).italic,
      function: styles.rgb(125, 211, 232),
      keyword: styles.rgb(227, 166, 239).bold,
      literal: styles.rgb(255, 159, 198).bold,
      number: styles.rgb(255, 178, 133),
      operator: styles.rgb(209, 213, 219),
      property: styles.rgb(145, 201, 255),
      string: styles.rgb(255, 209, 138),
      type: styles.rgb(142, 203, 255),
    },
    styles,
  };
}

export function renderShortcutBar(
  shortcuts: readonly (readonly [string, string])[],
  theme: TuiTheme,
): string {
  return shortcuts
    .map(
      ([key, action]) =>
        `${theme.accent(theme.styles.bold(key))} ${theme.muted(action)}`,
    )
    .join(theme.muted("   "));
}

export function prepareReaderLayout(
  content: string,
  blocks?: TerminalBlock[],
): ReaderLayout {
  const sections =
    isTerminalBlocks(blocks) &&
    blocks.map((block) => block.content).join("\n\n") === content
      ? blocks
      : [{ kind: "wide" as const, content }];
  const lines: ReaderLine[] = [];
  let maxWidth = 0;
  let maxWideWidth = 0;
  for (const section of sections) {
    if (lines.length > 0)
      lines.push({ styled: "", plain: "", blockWidth: 0, wide: false });
    const safe = sanitizeTerminalText(section.content, { preserveSgr: true });
    const rows = safe
      .split("\n")
      .map((styled) => ({ styled, plain: sanitizeTerminalText(styled) }));
    const blockWidth = rows.reduce(
      (maximum, row) => Math.max(maximum, stringWidth(row.plain)),
      0,
    );
    maxWidth = Math.max(maxWidth, blockWidth);
    if (section.kind === "wide")
      maxWideWidth = Math.max(maxWideWidth, blockWidth);
    for (const row of rows)
      lines.push({ ...row, blockWidth, wide: section.kind === "wide" });
  }
  if (lines.length === 0)
    lines.push({ styled: "", plain: "", blockWidth: 0, wide: false });
  return { lines, maxWidth, maxWideWidth };
}

export function boxLine(
  value: string,
  width: number,
  borders: TuiBorders,
  theme: TuiTheme,
): string {
  return `${theme.line(borders.vertical)}${fitLine(value, width)}${theme.line(borders.vertical)}`;
}

export function fitLine(value: string, width: number): string {
  const fitted = truncate(value, width);
  return `${fitted}${" ".repeat(Math.max(0, width - stringWidth(fitted)))}`;
}

const terminalGraphemes = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});

/** Clip sanitized reader text by terminal cells, retaining SGR and whole graphemes. */
function sliceReaderLine(value: string, start: number, width: number): string {
  let column = 0;
  let output = "";
  let styled = false;
  const end = start + width;
  for (const part of value.split(/(\u001b\[[0-9;]*m)/)) {
    if (column >= end) break;
    if (part.startsWith("\u001b[")) {
      output += part;
      styled = true;
      continue;
    }
    for (const { segment } of terminalGraphemes.segment(part)) {
      if (column >= end) break;
      const next = column + stringWidth(segment);
      if (next > start) {
        output +=
          column < start || next > end
            ? " ".repeat(
                Math.max(0, Math.min(next, end) - Math.max(column, start)),
              )
            : segment;
      }
      column = next;
    }
  }
  return styled ? `${output}\u001b[0m` : output;
}

export function spread(left: string, right: string, width: number): string {
  if (width <= 0) {
    return "";
  }
  const safeRight = truncate(right, Math.max(0, Math.floor(width / 2)));
  const leftWidth = Math.max(0, width - stringWidth(safeRight) - 1);
  const safeLeft = truncate(left, leftWidth);
  const gap = Math.max(
    1,
    width - stringWidth(safeLeft) - stringWidth(safeRight),
  );
  return truncate(`${safeLeft}${" ".repeat(gap)}${safeRight}`, width);
}

export function truncate(value: string, width: number): string {
  if (width <= 0) {
    return "";
  }
  const safe = sanitizeTerminalText(value, { preserveSgr: true }).replace(
    /[\r\n]/g,
    " ",
  );
  if (stringWidth(safe) <= width) {
    return safe;
  }
  if (width === 1) {
    return "…";
  }
  return `${sliceAnsi(safe, 0, width - 1)}…`;
}

export function readerCell(
  line: ReaderLine,
  width: number,
  horizontalScroll: number,
  wide: boolean,
  theme: TuiTheme,
  borders: TuiBorders,
): string {
  const viewportWidth = Math.max(1, width - 2);
  const text = theme.color ? line.styled : line.plain;
  if (!(line.wide || wide) || line.blockWidth <= width) {
    return fitLine(text, width);
  }
  const offset = Math.max(
    0,
    Math.min(horizontalScroll, line.blockWidth - viewportWidth),
  );
  const left = offset > 0 ? (borders.vertical === "│" ? "‹" : "<") : " ";
  const right =
    offset + viewportWidth < line.blockWidth
      ? borders.vertical === "│"
        ? "›"
        : ">"
      : " ";
  return `${theme.accent(left)}${fitLine(sliceReaderLine(text, offset, viewportWidth), viewportWidth)}${theme.accent(right)}`;
}

export function workspaceFrame(
  title: string,
  body: string[],
  footer: string,
  innerWidth: number,
  bodyHeight: number,
  theme: TuiTheme,
  borders: TuiBorders,
): string {
  const top = theme.line(
    `${borders.topLeft}${borders.horizontal.repeat(innerWidth)}${borders.topRight}`,
  );
  const bottom = theme.line(
    `${borders.bottomLeft}${borders.horizontal.repeat(innerWidth)}${borders.bottomRight}`,
  );
  const divider = theme.line(
    `${borders.middleLeft}${borders.horizontal.repeat(innerWidth)}${borders.middleRight}`,
  );
  const lines = [top, boxLine(title, innerWidth, borders, theme), divider];
  for (let index = 0; index < bodyHeight; index += 1) {
    lines.push(boxLine(body[index] ?? "", innerWidth, borders, theme));
  }
  lines.push(divider, boxLine(footer, innerWidth, borders, theme), bottom);
  return lines.join("\n");
}
