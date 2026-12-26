import { describe, expect, test } from "bun:test";
import {
  applyHeading,
  firstNonEmptyLineEnd,
  lineHeadingLevel,
  selectionFormat,
  selectionHeadingLevel,
  toggleEmphasis,
  toggleHeading,
} from "./formatting";

describe("Markdown 标题工具栏（纯函数）", () => {
  test("普通行点 H2 变为二级标题，再点恢复普通行，光标跟随内容", () => {
    const added = toggleHeading("hello", 2, 2, 2);
    expect(added).toEqual({ content: "## hello", start: 5, end: 5 });
    const removed = toggleHeading(added.content, added.start, added.end, 2);
    expect(removed).toEqual({ content: "hello", start: 2, end: 2 });
  });

  test("不同级别互相替换而不是叠加 #", () => {
    expect(toggleHeading("# 标题", 0, 0, 3)).toEqual({
      content: "### 标题",
      start: 2,
      end: 2,
    });
    expect(toggleHeading("### 标题", 0, 0, 1)).toEqual({
      content: "# 标题",
      start: 0,
      end: 0,
    });
  });

  test("applyHeading 以 0 清除任意级别标题", () => {
    expect(applyHeading("### 小标题", 0, 0, 0)).toEqual({
      content: "小标题",
      start: 0,
      end: 0,
    });
  });

  test("多行选区：全是目标级别才整体取消，否则整体设为目标级别", () => {
    const source = "第一行\n第二行\n第三行";
    const added = toggleHeading(source, 0, source.length, 2);
    expect(added.content).toBe("## 第一行\n## 第二行\n## 第三行");
    expect(added.end).toBe(added.content.length);

    const removed = toggleHeading(added.content, 3, 16, 2);
    expect(removed.content).toBe(source);
  });

  test("保留行首缩进与 CRLF 行尾", () => {
    const crlf = "  hello\r\nworld";
    expect(toggleHeading(crlf, 4, 4, 2)).toEqual({
      content: "  ## hello\r\nworld",
      start: 7,
      end: 7,
    });
    expect(toggleHeading("  ## hello\r\nworld", 7, 7, 2)).toEqual({
      content: crlf,
      start: 4,
      end: 4,
    });
  });

  test("无空格的 #tag 不算标题，空行也可切换", () => {
    expect(lineHeadingLevel("#tag")).toBe(0);
    expect(selectionHeadingLevel("#tag", 0, 0)).toBe(0);
    expect(toggleHeading("#tag", 0, 0, 2)).toEqual({
      content: "## #tag",
      start: 3,
      end: 3,
    });
    expect(toggleHeading("", 0, 0, 2)).toEqual({
      content: "## ",
      start: 3,
      end: 3,
    });
    expect(toggleHeading("## ", 3, 3, 2)).toEqual({
      content: "",
      start: 0,
      end: 0,
    });
  });

  test("选区级别识别用于按钮高亮", () => {
    const doc = "a\n## b\n### c";
    expect(selectionHeadingLevel(doc, 5, 5)).toBe(2);
    expect(selectionHeadingLevel(doc, 9, 9)).toBe(3);
    expect(selectionHeadingLevel(doc, 0, doc.length)).toBe(0);
    expect(selectionHeadingLevel("#### 四级", 0, 0)).toBe(0);
  });
});

describe("Markdown 加粗/斜体工具栏（纯函数）", () => {
  test("选中文字包裹加粗，再点取消", () => {
    const wrapped = toggleEmphasis("你好世界", 0, 4, "bold");
    expect(wrapped).toEqual({ content: "**你好世界**", start: 2, end: 6 });
    expect(toggleEmphasis(wrapped.content, wrapped.start, wrapped.end, "bold")).toEqual({
      content: "你好世界",
      start: 0,
      end: 4,
    });
  });

  test("选中文字包裹斜体，再点取消", () => {
    const wrapped = toggleEmphasis("你好世界", 0, 4, "italic");
    expect(wrapped).toEqual({ content: "*你好世界*", start: 1, end: 5 });
    expect(
      toggleEmphasis(wrapped.content, wrapped.start, wrapped.end, "italic"),
    ).toEqual({ content: "你好世界", start: 0, end: 4 });
  });

  test("选区已含标记或外侧标记交叠时也可取消", () => {
    expect(toggleEmphasis("**加粗**", 0, 6, "bold")).toEqual({
      content: "加粗",
      start: 0,
      end: 2,
    });
    expect(toggleEmphasis("a *斜体* b", 3, 5, "italic")).toEqual({
      content: "a 斜体 b",
      start: 2,
      end: 4,
    });
  });

  test("空选区插入成对标记并把光标放在中间，再点可移除", () => {
    const inserted = toggleEmphasis("abc", 1, 1, "bold");
    expect(inserted).toEqual({ content: "a****bc", start: 3, end: 3 });
    expect(toggleEmphasis(inserted.content, 3, 3, "bold")).toEqual({
      content: "abc",
      start: 1,
      end: 1,
    });
    expect(toggleEmphasis("abc", 1, 1, "italic")).toEqual({
      content: "a**bc",
      start: 2,
      end: 2,
    });
  });

  test("斜体不会误拆加粗的双星边界", () => {
    expect(selectionFormat("**你好**", 2, 4)).toEqual({
      heading: 0,
      bold: true,
      italic: false,
    });
    expect(toggleEmphasis("**你好**", 2, 4, "italic")).toEqual({
      content: "***你好***",
      start: 3,
      end: 5,
    });
  });

  test("selectionFormat 同时反映标题与强调状态", () => {
    const doc = "## **加粗**\n*斜体*";
    expect(selectionFormat(doc, 5, 7)).toEqual({
      heading: 2,
      bold: true,
      italic: false,
    });
    expect(selectionFormat(doc, 11, 13)).toEqual({
      heading: 0,
      bold: false,
      italic: true,
    });
  });
});

describe("标题回车跳转正文（纯函数）", () => {
  test("跳过开头空行，落在第一个非空行末尾", () => {
    expect(firstNonEmptyLineEnd("\n\n  \n第一段\n第二段")).toBe(8);
    expect(firstNonEmptyLineEnd("第一段\n第二段")).toBe(3);
  });

  test("兼容 CRLF，不把 \\r 计入行尾", () => {
    expect(firstNonEmptyLineEnd("\r\n  \r\n第一段\r\n第二段")).toBe(9);
  });

  test("正文全为空时落在内容末尾", () => {
    expect(firstNonEmptyLineEnd("")).toBe(0);
    expect(firstNonEmptyLineEnd("\n  \n")).toBe(4);
  });
});
