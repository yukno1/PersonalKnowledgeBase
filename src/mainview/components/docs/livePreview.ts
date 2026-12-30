import type { ReactNode } from "react";

export type PreviewStyle = {
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  link?: boolean;
  heading?: 1 | 2 | 3 | 4 | 5 | 6;
};

export type PreviewToken = {
  text: string;
  style: PreviewStyle;
  /** Markdown 语法字符（#、*、` 等）：保留占位以对齐光标，仅视觉弱化 */
  syntax?: boolean;
};

const HEADING = /^(\s{0,3})(#{1,6})(\s+)(.*)$/;
const FENCE = /^(\s{0,3})(`{3,}|~{3,})(.*)$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^(\s{0,3})(>+\s?)(.*)$/;
const LIST = /^(\s*)([-*+]|\d+[.)])(\s+)(.*)$/;
const INLINE_SOURCE =
  "(`+)([\\s\\S]+?)\\1|\\*\\*([\\s\\S]+?)\\*\\*|__([\\s\\S]+?)__|\\*([^*\\n]+?)\\*|_([^_\\n]+?)_|\\[([^\\]\\n]+)\\]\\(([^)\\n]+)\\)";

function plain(text: string): PreviewToken {
  return { text, style: {} };
}

function syntax(text: string, style: PreviewStyle = {}): PreviewToken {
  return { text, style, syntax: true };
}

/** 解析行内标记；递归处理加粗/斜体嵌套，但保留所有原始字符以便与 textarea 对齐 */
function parseInline(input: string, base: PreviewStyle): PreviewToken[] {
  const tokens: PreviewToken[] = [];
  // 每次调用独立编译，避免递归解析时共享 lastIndex 互相干扰
  const re = new RegExp(INLINE_SOURCE, "g");
  let cursor = 0;
  let match = re.exec(input);

  while (match !== null) {
    if (match.index > cursor) {
      tokens.push({ text: input.slice(cursor, match.index), style: base });
    }

    if (match[1] !== undefined) {
      // 反引号代码
      tokens.push(syntax(match[1], base));
      tokens.push({ text: match[2] ?? "", style: { ...base, code: true } });
      tokens.push(syntax(match[1], base));
    } else if (match[3] !== undefined || match[4] !== undefined) {
      const marker = match[3] !== undefined ? "**" : "__";
      const inner = match[3] ?? match[4] ?? "";
      tokens.push(syntax(marker, base));
      tokens.push(...parseInline(inner, { ...base, bold: true }));
      tokens.push(syntax(marker, base));
    } else if (match[5] !== undefined || match[6] !== undefined) {
      const marker = match[5] !== undefined ? "*" : "_";
      const inner = match[5] ?? match[6] ?? "";
      tokens.push(syntax(marker, base));
      tokens.push(...parseInline(inner, { ...base, italic: true }));
      tokens.push(syntax(marker, base));
    } else {
      // 链接 [文本](地址)
      tokens.push(syntax("[", base));
      tokens.push(...parseInline(match[7] ?? "", { ...base, link: true }));
      tokens.push(syntax(`](${match[8] ?? ""})`, { ...base, link: true }));
    }

    cursor = re.lastIndex;
    match = re.exec(input);
  }

  if (cursor < input.length) {
    tokens.push({ text: input.slice(cursor), style: base });
  }
  return tokens;
}

/** 把单行 Markdown 拆成带样式标记的 token；拼接后的文本恒等于输入 */
export function previewLine(line: string, inCodeBlock = false): PreviewToken[] {
  // 代码块内内容按纯文本处理，避免 *、` 等被当成行内标记
  if (inCodeBlock) return [plain(line)];

  // 围栏标记作为整体语法 token，避免行内代码正则把 ``` 误拆成 ` + `代码`
  const fence = FENCE.exec(line);
  if (fence) {
    return [
      plain(fence[1] ?? ""),
      syntax(fence[2] ?? ""),
      plain(fence[3] ?? ""),
    ];
  }

  const heading = HEADING.exec(line);
  if (heading) {
    const level = heading[2]?.length as 1 | 2 | 3 | 4 | 5 | 6;
    const style: PreviewStyle = { heading: level };
    return [
      plain(heading[1] ?? ""),
      // 标记后的空格属于标题语法，非活动行需连空格一起隐藏
      syntax((heading[2] ?? "") + (heading[3] ?? ""), style),
      ...parseInline(heading[4] ?? "", style),
    ];
  }

  if (RULE.test(line)) {
    return [syntax(line)];
  }

  const quote = QUOTE.exec(line);
  if (quote) {
    return [
      plain(quote[1] ?? ""),
      syntax(quote[2] ?? ""),
      ...parseInline(quote[3] ?? "", {}),
    ];
  }

  const list = LIST.exec(line);
  if (list) {
    return [
      plain(list[1] ?? ""),
      // 列表标记后的空格同样属于语法，隐藏时一并处理
      syntax((list[2] ?? "") + (list[3] ?? "")),
      ...parseInline(list[4] ?? "", {}),
    ];
  }

  return parseInline(line, {});
}

/** 行级块类型，供编辑态镜像层套用与阅读视图一致的块样式 */
export type PreviewLineMeta = {
  heading?: 1 | 2 | 3 | 4 | 5 | 6;
  rule?: boolean;
  quote?: boolean;
  list?: "unordered" | "ordered";
  /** 围栏代码块中的行角色、语言与代码行号 */
  codeBlock?: {
    role: "open" | "body" | "close";
    lang: string;
    no: number;
  };
};

function singleLineMeta(line: string): PreviewLineMeta {
  const fence = FENCE.exec(line);
  if (fence) {
    return {
      codeBlock: {
        role: "open",
        lang: (fence[3] ?? "").trim().split(/\s+/)[0] ?? "",
        no: 0,
      },
    };
  }
  const heading = HEADING.exec(line);
  if (heading) {
    return { heading: heading[2]?.length as 1 | 2 | 3 | 4 | 5 | 6 };
  }
  if (RULE.test(line)) return { rule: true };
  if (QUOTE.test(line)) return { quote: true };
  const list = LIST.exec(line);
  if (list) {
    return { list: /^\d+[.)]$/.test(list[2] ?? "") ? "ordered" : "unordered" };
  }
  return {};
}

/** 解析单行块类型，与 previewLine 使用相同的块级正则 */
export function previewLineMeta(line: string): PreviewLineMeta {
  return singleLineMeta(line);
}

/** 按完整正文解析块类型，跟踪跨行围栏代码块并给出代码行号 */
export function previewLinesMeta(content: string): PreviewLineMeta[] {
  let fenceChar = "";
  let fenceLen = 0;
  let lang = "";
  let codeNo = 0;
  return content.split("\n").map((line) => {
    const fence = FENCE.exec(line);
    const marker = fence?.[2] ?? "";
    if (fenceChar) {
      const closing =
        fence !== null &&
        marker[0] === fenceChar &&
        marker.length >= fenceLen &&
        (fence[3] ?? "").trim() === "";
      if (closing) {
        fenceChar = "";
        return { codeBlock: { role: "close", lang, no: 0 } };
      }
      codeNo += 1;
      return { codeBlock: { role: "body", lang, no: codeNo } };
    }
    // 反引号围栏信息串不能包含反引号（CommonMark）
    if (fence && !(marker[0] === "`" && (fence[3] ?? "").includes("`"))) {
      fenceChar = marker[0] ?? "";
      fenceLen = marker.length;
      lang = (fence[3] ?? "").trim().split(/\s+/)[0] ?? "";
      codeNo = 0;
      return { codeBlock: { role: "open", lang, no: 0 } };
    }
    return singleLineMeta(line);
  });
}

/** 将正文按行解析为格式预览 token；保留空行与末尾换行对应的行 */
export function previewLines(content: string): PreviewToken[][] {
  const metas = previewLinesMeta(content);
  return content.split("\n").map((line, i) =>
    previewLine(line, metas[i]?.codeBlock?.role === "body"),
  );
}

/** 光标或选区覆盖的行区间 [startLine, endLine)，用于仅在活动行显示 Markdown 语法标记 */
export function activeLineRange(
  content: string,
  start: number,
  end: number,
): [number, number] {
  const from = Math.max(0, Math.min(start, content.length));
  const to = Math.max(from, Math.min(end, content.length));
  const first = content.slice(0, from).split("\n").length - 1;
  let last = content.slice(0, to).split("\n").length - 1;
  if (to > from && last > first && content[to - 1] === "\n") {
    last -= 1;
  }
  return [first, last + 1];
}

/** 供 React 渲染使用的忽略项占位（空行也需占据与 textarea 一致的行高） */
export const EMPTY_LINE_NODE: ReactNode = "\u200b";
