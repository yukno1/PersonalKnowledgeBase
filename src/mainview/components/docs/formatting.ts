/** 工具栏支持的标题级别；0 表示普通行 */
export type HeadingLevel = 0 | 1 | 2 | 3;
export type ToggleHeadingLevel = Exclude<HeadingLevel, 0>;

/** 强调标记：加粗 `**` / 斜体 `*` */
export type EmphasisKind = "bold" | "italic";
export type ActiveFormat = {
  heading: HeadingLevel;
  bold: boolean;
  italic: boolean;
};

export type MarkdownSelectionEdit = {
  content: string;
  start: number;
  end: number;
};

const EMPHASIS_DELIMITER: Record<EmphasisKind, string> = {
  bold: "**",
  italic: "*",
};

/** Markdown ATX 标题前缀：缩进 + 1~6 个 # + 至少一个空白；`#tag` 不算标题 */
const HEADING_PREFIX = /^([ \t]*)(#{1,6})([ \t]+)/;
const INDENT = /^[ \t]*/;

/** 行首 Markdown 标题级别；0 表示普通行（`#tag` 无空格不算标题） */
export function lineHeadingLevel(line: string): number {
  return HEADING_PREFIX.exec(line)?.[2]?.length ?? 0;
}

type LineInfo = {
  /** 行首偏移（不含换行符） */
  start: number;
  /** 行尾偏移（不含换行符与 \r） */
  end: number;
  text: string;
  cr: boolean;
  indent: string;
  level: number;
  /** 去掉缩进与标题前缀后的正文 */
  body: string;
};

/** 按 \n 拆行并保留行尾 \r，同时解析标题前缀与缩进 */
function parseLines(content: string): LineInfo[] {
  const lines: LineInfo[] = [];
  let offset = 0;
  const parts = content.split("\n");
  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i] ?? "";
    const cr = raw.endsWith("\r");
    const text = cr ? raw.slice(0, -1) : raw;
    const match = HEADING_PREFIX.exec(text);
    const indent = match?.[1] ?? INDENT.exec(text)?.[0] ?? "";
    const level = match?.[2] ? match[2].length : 0;
    const body = match
      ? text.slice(match[0].length)
      : text.slice(indent.length);
    lines.push({
      start: offset,
      end: offset + text.length,
      text,
      cr,
      indent,
      level,
      body,
    });
    offset += raw.length + 1;
  }
  return lines;
}

function clampSelection(content: string, start: number, end: number) {
  const from = Math.max(0, Math.min(start, content.length));
  return {
    start: from,
    end: Math.max(from, Math.min(end, content.length)),
  };
}

function affectedLines(lines: LineInfo[], start: number, end: number) {
  return lines.filter((line) => start <= line.end && end >= line.start);
}

/** 当前选区所在行的标题级别；多行不一致或超过 3 级时返回 0 */
export function selectionHeadingLevel(
  content: string,
  start: number,
  end: number,
): HeadingLevel {
  const range = clampSelection(content, start, end);
  const lines = affectedLines(parseLines(content), range.start, range.end);
  const first = lines[0];
  if (!first) return 0;
  const level = first.level;
  if (
    (level === 1 || level === 2 || level === 3) &&
    lines.every((line) => line.level === level)
  ) {
    return level;
  }
  return 0;
}

/** 把选区覆盖的行设为指定标题级别（0 为普通行），并同步调整选区偏移 */
export function applyHeading(
  content: string,
  start: number,
  end: number,
  level: HeadingLevel,
): MarkdownSelectionEdit {
  const range = clampSelection(content, start, end);
  const lines = parseLines(content);
  const deltas = new Map<number, number>();
  const transformed = [...lines];

  for (const [index, line] of lines.entries()) {
    if (!(range.start <= line.end && range.end >= line.start)) continue;
    // 先剥离已有标题前缀，避免 H1 -> H3 时叠加多个 #
    const nextText =
      level === 0
        ? `${line.indent}${line.body}`
        : `${line.indent}${"#".repeat(level)} ${line.body}`;
    deltas.set(index, nextText.length - line.text.length);
    transformed[index] = { ...line, level, text: nextText };
  }

  const nextContent = transformed
    .map(
      (line, index) =>
        line.text +
        (line.cr ? "\r" : "") +
        (index < transformed.length - 1 ? "\n" : ""),
    )
    .join("");

  // 每行前缀的长度变化只影响该行及其后偏移
  const mapOffset = (pos: number) => {
    let delta = 0;
    for (const [index, line] of lines.entries()) {
      if (line.start <= pos) delta += deltas.get(index) ?? 0;
    }
    return Math.max(0, Math.min(pos + delta, nextContent.length));
  };

  return {
    content: nextContent,
    start: mapOffset(range.start),
    end: mapOffset(range.end),
  };
}

/** 点击 H1/H2/H3：所有选中行已是该级别则恢复普通行，否则统一设为该级别 */
export function toggleHeading(
  content: string,
  start: number,
  end: number,
  level: ToggleHeadingLevel,
): MarkdownSelectionEdit {
  const range = clampSelection(content, start, end);
  const lines = affectedLines(parseLines(content), range.start, range.end);
  const alreadyAll =
    lines.length > 0 && lines.every((line) => line.level === level);
  return applyHeading(content, range.start, range.end, alreadyAll ? 0 : level);
}

/** 正文第一个非空行的行尾偏移（不含换行符与 \r）；全为空则返回末尾 */
export function firstNonEmptyLineEnd(content: string): number {
  const first = parseLines(content).find((line) => line.text.trim() !== "");
  return first ? first.end : content.length;
}

/** 选中文本外侧是否紧邻成对标记；isolated 用于单星斜体排除与双星加粗交叠 */
function hasOuterDelimiter(
  content: string,
  start: number,
  end: number,
  delim: string,
  isolated: boolean,
): boolean {
  const left = start - delim.length;
  if (left < 0) return false;
  if (content.slice(left, start) !== delim) return false;
  if (content.slice(end, end + delim.length) !== delim) return false;
  return !isolated || (content[left - 1] !== "*" && content[end + delim.length] !== "*");
}

/** 选区本身是否包含成对标记 */
function hasInnerDelimiter(
  content: string,
  start: number,
  end: number,
  delim: string,
  isolated: boolean,
): boolean {
  if (end - start < delim.length * 2) return false;
  if (content.slice(start, start + delim.length) !== delim) return false;
  if (content.slice(end - delim.length, end) !== delim) return false;
  return (
    !isolated ||
    (content[start + delim.length] !== "*" &&
      content[end - delim.length - 1] !== "*")
  );
}

/** 工具栏按钮高亮状态：当前选区的标题级别与加粗/斜体是否生效 */
export function selectionFormat(
  content: string,
  start: number,
  end: number,
): ActiveFormat {
  const range = clampSelection(content, start, end);
  return {
    heading: selectionHeadingLevel(content, range.start, range.end),
    bold:
      hasOuterDelimiter(content, range.start, range.end, "**", false) ||
      hasInnerDelimiter(content, range.start, range.end, "**", false),
    italic:
      hasOuterDelimiter(content, range.start, range.end, "*", true) ||
      hasInnerDelimiter(content, range.start, range.end, "*", true),
  };
}

/** 选中文字包裹/取消包裹加粗或斜体标记；空选区则插入成对标记并把光标放到中间 */
export function toggleEmphasis(
  content: string,
  start: number,
  end: number,
  kind: EmphasisKind,
): MarkdownSelectionEdit {
  const range = clampSelection(content, start, end);
  const delim = EMPHASIS_DELIMITER[kind];
  const isolated = kind === "italic";

  if (range.start === range.end) {
    if (hasOuterDelimiter(content, range.start, range.end, delim, isolated)) {
      const left = range.start - delim.length;
      return {
        content: content.slice(0, left) + content.slice(range.end + delim.length),
        start: left,
        end: left,
      };
    }
    const caret = range.start + delim.length;
    return {
      content:
        content.slice(0, range.start) + delim + delim + content.slice(range.end),
      start: caret,
      end: caret,
    };
  }

  if (hasInnerDelimiter(content, range.start, range.end, delim, isolated)) {
    return {
      content:
        content.slice(0, range.start) +
        content.slice(range.start + delim.length, range.end - delim.length) +
        content.slice(range.end),
      start: range.start,
      end: range.end - delim.length * 2,
    };
  }
  if (hasOuterDelimiter(content, range.start, range.end, delim, isolated)) {
    const left = range.start - delim.length;
    return {
      content:
        content.slice(0, left) +
        content.slice(range.start, range.end) +
        content.slice(range.end + delim.length),
      start: left,
      end: range.end - delim.length,
    };
  }
  return {
    content:
      content.slice(0, range.start) +
      delim +
      content.slice(range.start, range.end) +
      delim +
      content.slice(range.end),
    start: range.start + delim.length,
    end: range.end + delim.length,
  };
}
