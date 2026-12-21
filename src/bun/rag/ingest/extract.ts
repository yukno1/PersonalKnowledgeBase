/**
 * 正文提取：用 cheerio 去掉导航/脚本/广告，尽量留下正文。
 * 这是"信息抓取→知识库"里决定入库质量的一步：垃圾越多，检索越差。
 */
import * as cheerio from "cheerio";
import type { Document } from "../types";
import { makeDocumentStub } from "./fetcher";

export interface ExtractResult {
  title: string;
  content: string;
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

/** 从 HTML 提取标题与正文文本 */
export function extractContent(html: string, url: string): ExtractResult {
  const $ = cheerio.load(html);

  // 标题优先级：og:title > <title> > 第一个 h1
  const ogTitle = $('meta[property="og:title"]').attr("content")?.trim();
  const title = ogTitle || $("title").first().text().trim() || $("h1").first().text().trim() || url;

  // 先移除噪声节点
  $("script, style, noscript, nav, header, footer, aside, form, iframe, svg, button").remove();
  $("[class*=advert], [class*=sidebar], [class*=comment], [id*=advert]").remove();

  // 选择正文容器：命中第一个有足够文本的选择器
  let root: ReturnType<typeof $> = $("body");
  for (const selector of CONTENT_SELECTORS) {
    const candidate = $(selector).first();
    if (candidate.length && candidate.text().trim().length >= 200) {
      root = candidate;
      break;
    }
  }

  // 块级标签之间补换行，保留段落结构（对按段落分块有用）
  root.find("p, div, h1, h2, h3, h4, li, br, pre, blockquote").each((_, el) => {
    $(el).append("\n");
  });

  const content = root
    .text()
    .replace(/\t/g, " ")
    .replace(/[ ]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n") // 保留段落分隔（最多两个换行）
    .trim();

  return { title, content };
}

/** 一步到位：HTML → Document */
export function htmlToDocument(html: string, url: string): Document {
  const { title, content } = extractContent(html, url);
  return makeDocumentStub(url, title, content);
}
