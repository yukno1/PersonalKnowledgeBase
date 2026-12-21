/**
 * 分块（Chunking）—— RAG 里最朴素但极其关键的一步。
 *
 * 为什么分块？
 *  - 向量模型有输入长度上限；
 *  - 检索粒度太大 → 噪声多、引不准；太小 → 语义被切断。
 * 这里刻意实现三种策略，方便你对比它们对后续检索质量的影响。
 */
import type { Chunk, Document } from "../types";

export type ChunkStrategy = "paragraph" | "fixed" | "overlap";

export interface ChunkOptions {
  strategy: ChunkStrategy;
  size: number;      // 目标块大小（字符数）
  overlap: number;   // 重叠窗口（仅 overlap 策略）
}

/** 生成稳定的 chunk id：文档 id + 序号 */
function chunkId(documentId: string, index: number): string {
  return `${documentId}:${index}`;
}

/** 把一段文本包装成 Chunk，自动继承文档的溯源信息 */
function toChunk(doc: Document, index: number, text: string): Chunk {
  return {
    id: chunkId(doc.id, index),
    documentId: doc.id,
    index,
    text: text.trim(),
    url: doc.url,
    title: doc.title,
  };
}

/**
 * 策略一：按段落切分。
 * 思路：先按空行切成段落，再把过长的段落按句子/长度二次切分，
 * 过短的相邻段落合并，尽量保持语义完整。
 */
function chunkByParagraph(doc: Document, size: number): Chunk[] {
  const paragraphs = doc.content
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const result: Chunk[] = [];
  let buffer = "";
  const flush = () => {
    if (buffer.trim()) {
      result.push(toChunk(doc, result.length, buffer));
      buffer = "";
    }
  };

  for (const para of paragraphs) {
    // 单段就超限：按长度硬切（退化为 fixed）
    if (para.length > size) {
      flush();
      for (let i = 0; i < para.length; i += size) {
        result.push(toChunk(doc, result.length, para.slice(i, i + size)));
      }
      continue;
    }
    // 合并相邻短段，直到接近目标大小
    if (buffer.length + para.length + 1 > size) flush();
    buffer += (buffer ? "\n" : "") + para;
  }
  flush();
  return result;
}

/**
 * 策略二：固定长度切分。
 * 最简单直观：每 size 个字符切一块，不管语义。
 */
function chunkFixed(doc: Document, size: number): Chunk[] {
  const text = doc.content;
  const result: Chunk[] = [];
  for (let i = 0; i < text.length; i += size) {
    result.push(toChunk(doc, result.length, text.slice(i, i + size)));
  }
  return result;
}

/**
 * 策略三：重叠窗口（sliding window）。
 * 每块 size 个字符，向前推进 (size - overlap) 个字符，
 * 相邻块重叠 overlap，避免答案恰好被切断在边界上。
 */
function chunkOverlap(doc: Document, size: number, overlap: number): Chunk[] {
  const text = doc.content;
  if (text.length <= size) return [toChunk(doc, 0, text)];
  const step = Math.max(1, size - overlap);
  const result: Chunk[] = [];
  for (let i = 0; i < text.length; i += step) {
    result.push(toChunk(doc, result.length, text.slice(i, i + size)));
    if (i + size >= text.length) break; // 已覆盖到结尾
  }
  return result;
}

/** 主入口：按策略分块，并打印结果便于学习观察 */
export function chunkDocument(doc: Document, options: ChunkOptions): Chunk[] {
  // 防御：size<=0 会让 i += size 死循环；保证任何调用方都安全
  const size = Math.max(1, Math.floor(options.size) || 1);
  const overlap = Math.min(size - 1, Math.max(0, options.overlap || 0));
  const { strategy } = options;
  let chunks: Chunk[];
  switch (strategy) {
    case "fixed":
      chunks = chunkFixed(doc, size);
      break;
    case "overlap":
      chunks = chunkOverlap(doc, size, overlap);
      break;
    case "paragraph":
    default:
      chunks = chunkByParagraph(doc, size);
      break;
  }

  console.log(`[chunker] 策略=${strategy} 文档=${doc.title} → ${chunks.length} 块`);
  chunks.forEach((c) => {
    const preview = c.text.slice(0, 60).replace(/\s+/g, " ");
    console.log(`  #${c.index} (${c.text.length}字) ${preview}${c.text.length > 60 ? "…" : ""}`);
  });
  return chunks;
}
