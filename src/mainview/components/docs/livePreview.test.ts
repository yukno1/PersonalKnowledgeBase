import { expect, test } from "bun:test";
import {
  activeLineRange,
  type PreviewToken,
  previewLine,
  previewLines,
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

test("标题级别与语法标记分离", () => {
  const tokens = previewLine("## 二级标题");
  expect(tokens).toEqual([
    { text: "", style: {} },
    { text: "##", style: { heading: 2 }, syntax: true },
    { text: " ", style: {} },
    { text: "二级标题", style: { heading: 2 } },
  ]);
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
    text: "-",
    style: {},
    syntax: true,
  });
  expect(previewLine("---")[0]).toEqual({
    text: "---",
    style: {},
    syntax: true,
  });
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
