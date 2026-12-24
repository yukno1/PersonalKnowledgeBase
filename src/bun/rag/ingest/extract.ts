/**
 * 正文提取：用 cheerio 去掉导航/脚本/广告，尽量留下正文。
 * 这是"信息抓取→知识库"里决定入库质量的一步：垃圾越多，检索越差。
 *
 * 同时提供 HTML → Markdown 转换：RAG 仍用清洗后的纯文本分块，
 * Markdown 版本落盘到 data/docs/ 供阅读与编辑。
 */
import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import TurndownService from "turndown";
import type { Document } from "../types";
import { makeDocumentStub } from "./fetcher";

export interface ExtractResult {
  title: string;
  content: string;
}

export interface ExtractWithMarkdownResult extends ExtractResult {
  markdown: string;
}

/** 权重选择器：优先取这些容器里的正文，命中即停 */
const CONTENT_SELECTORS = [
  "article",
  "main",
  '[role="main"]',
  ".post-content",
  ".article-content",
  ".markdown-body",
  ".content",
  "#content",
];

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
});

type RootSelection = ReturnType<CheerioAPI>;

/** 加载 HTML、去噪并选出正文容器：纯文本与 Markdown 共用同一套清洗规则 */
function loadContentRoot(html: string, url: string): { $: CheerioAPI; title: string; root: RootSelection } {
  const $ = cheerio.load(html);

  // 标题优先级：og:title > <title> > 第一个 h1
  const ogTitle = $('meta[property="og:title"]').attr("content")?.trim();
  const title = ogTitle || $("title").first().text().trim() || $("h1").first().text().trim() || url;

  // 先移除噪声节点
  $("script, style, noscript, nav, header, footer, aside, form, iframe, svg, button").remove();
  $("[class*=advert], [class*=sidebar], [class*=comment], [id*=advert]").remove();

  // 选择正文容器：命中第一个有足够文本的选择器
  let root: RootSelection = $("body");
  for (const selector of CONTENT_SELECTORS) {
    const candidate = $(selector).first();
    if (candidate.length && candidate.text().trim().length >= 200) {
      root = candidate;
      break;
    }
  }

  return { $, title, root };
}

/** 块级标签之间补换行，保留段落结构（对按段落分块有用） */
function toPlainText($: CheerioAPI, root: RootSelection): string {
  root.find("p, div, h1, h2, h3, h4, li, br, pre, blockquote").each((_, el) => {
    $(el).append("\n");
  });

  return root
    .text()
    .replace(/\t/g, " ")
    .replace(/[ ]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n") // 保留段落分隔（最多两个换行）
    .trim();
}

/** 从 HTML 提取标题与正文纯文本 */
export function extractContent(html: string, url: string): ExtractResult {
  const { $, title, root } = loadContentRoot(html, url);
  return { title, content: toPlainText($, root) };
}

/** 一次提取同时得到纯文本（入库）与 Markdown（落盘） */
export function extractWithMarkdown(html: string, url: string): ExtractWithMarkdownResult {
  const { $, title, root } = loadContentRoot(html, url);
  const content = toPlainText($, root);

  const heading = title.replace(/\s+/g, " ").trim();
  const rawMd = turndown
    .turndown($.html(root))
    .replace(/\r\n/g, "\n")
    .replace(/^([-*+])\s{2,}/gm, "$1 ") // turndown 默认列表项后补 3 空格，规整为 1 空格
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  // 若正文里已有同标题的一级标题，避免重复
  const body = rawMd.startsWith(`# ${heading}\n`)
    ? rawMd.slice(`# ${heading}\n`.length).trim()
    : rawMd;
  const markdown = `${heading ? `# ${heading}\n\n` : ""}${body}\n`.trimEnd() + "\n";

  return { title, content, markdown };
}

/** 一步到位：HTML → Document */
export function htmlToDocument(html: string, url: string): Document {
  const { title, content } = extractContent(html, url);
  return makeDocumentStub(url, title, content);
}
