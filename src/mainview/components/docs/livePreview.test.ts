import { expect, test } from "bun:test";
import {
  activeLineRange,
  type PreviewToken,
  previewLine,
  previewLineMeta,
  previewLines,
  previewLinesMeta,
} from "./livePreview";

function textOf(tokens: PreviewToken[]): string {
  return tokens.map((t) => t.text).join("");
}

test("解析后拼接的文本与原行完全一致", () => {
  const samples = [
    "# sdfsdf",
    "## 二级标题 **加粗**",
    "**sdfsd**",
    "*斜体* 与 `代码` 与 [链接](https://example.com)",
    "> 引用 **加粗**",
    "- 列表项",
    "1. 有序列表",
    "---",
    "   # 缩进标题",
    "**未闭合",
  ];
  for (const line of samples) {
    expect(textOf(previewLine(line))).toBe(line);
  }
});

test("标题级别与语法标记分离，标记后的空格算语法", () => {
  const tokens = previewLine("## 二级标题");
  expect(tokens).toEqual([
    { text: "", style: {} },
    { text: "## ", style: { heading: 2 }, syntax: true },
    { text: "二级标题", style: { heading: 2 } },
  ]);
  expect(previewLine("##   二级标题")[1]).toEqual({
    text: "##   ",
    style: { heading: 2 },
    syntax: true,
  });
});

test("加粗与斜体标记弱化、内容带样式，支持嵌套", () => {
  const bold = previewLine("**sdfsd**");
  expect(bold).toEqual([
    { text: "**", style: {}, syntax: true },
    { text: "sdfsd", style: { bold: true } },
    { text: "**", style: {}, syntax: true },
  ]);

  const nested = previewLine("**粗 *斜* 粗**");
  expect(nested[1]).toEqual({ text: "粗 ", style: { bold: true } });
  expect(nested[2]).toEqual({ text: "*", style: { bold: true }, syntax: true });
  expect(nested[3]).toEqual({
    text: "斜",
    style: { bold: true, italic: true },
  });
});

test("行内代码、链接、引用与列表标记", () => {
  expect(previewLine("`code`")[1]).toEqual({
    text: "code",
    style: { code: true },
  });
  expect(previewLine("[标题](https://a.b)")[1]).toEqual({
    text: "标题",
    style: { link: true },
  });
  expect(previewLine("> 引用")[1]).toEqual({
    text: "> ",
    style: {},
    syntax: true,
  });
  expect(previewLine("- 项目")[1]).toEqual({
    text: "- ",
    style: {},
    syntax: true,
  });
  expect(previewLine("---")[0]).toEqual({
    text: "---",
    style: {},
    syntax: true,
  });
});

test("行级块类型与块级正则一致", () => {
  expect(previewLineMeta("# 标题")).toEqual({ heading: 1 });
  expect(previewLineMeta("### 小标题")).toEqual({ heading: 3 });
  expect(previewLineMeta("---")).toEqual({ rule: true });
  expect(previewLineMeta("> 引用")).toEqual({ quote: true });
  expect(previewLineMeta("- 列表")).toEqual({ list: "unordered" });
  expect(previewLineMeta("1. 有序")).toEqual({ list: "ordered" });
  expect(previewLineMeta("普通正文")).toEqual({});
});

test("围栏标记作为整体语法，代码块内不解析行内标记", () => {
  expect(previewLine("```java")).toEqual([
    { text: "", style: {} },
    { text: "```", style: {}, syntax: true },
    { text: "java", style: {} },
  ]);
  expect(previewLine("**粗体** 与 `代码`", true)).toEqual([
    { text: "**粗体** 与 `代码`", style: {} },
  ]);
  const lines = previewLines("```java\n**粗体**\n```");
  expect(lines.map(textOf)).toEqual(["```java", "**粗体**", "```"]);
  expect(lines[1]).toEqual([{ text: "**粗体**", style: {} }]);
});

test("跨行跟踪围栏代码块的语言与行号", () => {
  const doc = "# 标题\n```java\npackage abc;\n\npublic class Hello {}\n```\n正文";
  expect(previewLinesMeta(doc)).toEqual([
    { heading: 1 },
    { codeBlock: { role: "open", lang: "java", no: 0 } },
    { codeBlock: { role: "body", lang: "java", no: 1 } },
    { codeBlock: { role: "body", lang: "java", no: 2 } },
    { codeBlock: { role: "body", lang: "java", no: 3 } },
    { codeBlock: { role: "close", lang: "java", no: 0 } },
    {},
  ]);
  expect(previewLinesMeta("~~~\ncode\n~~~")).toEqual([
    { codeBlock: { role: "open", lang: "", no: 0 } },
    { codeBlock: { role: "body", lang: "", no: 1 } },
    { codeBlock: { role: "close", lang: "", no: 0 } },
  ]);
});

test("按行拆分保留空行与末尾换行", () => {
  const lines = previewLines("# 标题\n\n正文\n");
  expect(lines).toHaveLength(4);
  expect(lines.map((tokens) => textOf(tokens))).toEqual([
    "# 标题",
    "",
    "正文",
    "",
  ]);
});

test("活动行范围随光标与跨行选区变化", () => {
  const doc = "# 标题\n\n**加粗**\n正文";
  expect(activeLineRange(doc, 0, 0)).toEqual([0, 1]);
  expect(activeLineRange(doc, 3, 3)).toEqual([0, 1]);
  expect(activeLineRange(doc, 8, 8)).toEqual([2, 3]);
  expect(activeLineRange(doc, 2, 12)).toEqual([0, 3]);
  expect(activeLineRange(doc, 2, 13)).toEqual([0, 3]);
  expect(activeLineRange(doc, 2, 15)).toEqual([0, 4]);
});
