/**
 * 端到端演示：用一个内置样本文档跑通 RAG 全链路（无需网络 / API key）。
 *
 *   bun run demo             # 用内置样本文档演示
 *   bun run demo <url>       # 抓取真实网页演示（静态页面）
 *
 * 观察控制台输出，逐环节理解：抓取 → 分块 → 向量化 → 入库 → 混合检索 → 生成 → 评估。
 */
import { loadConfig } from "./rag/config";
import { htmlToDocument } from "./rag/ingest/extract";
import { createKnowledgeBaseManager, DEFAULT_KB_PATHS } from "./rag/kb";
import { createPipeline } from "./rag/pipeline";

const SAMPLE_HTML = `
<html><head><title>RAG 学习指南</title></head><body>
<article>
<h1>什么是 RAG</h1>
<p>RAG 是检索增强生成的缩写。它先从知识库中检索相关文档，再把文档作为上下文交给大语言模型生成答案。这样模型不必把所有知识都记在参数里，也能回答专业领域的问题。</p>
<p>RAG 的核心优势是知识可更新、答案可溯源。当你更新知识库里的文档，模型立刻能基于新知识回答，无需重新训练。</p>
<h2>向量检索</h2>
<p>向量检索把文本转成高维向量，用余弦相似度衡量语义相近程度。相比关键词匹配，它能找到用不同词语表达的相同含义，比如"苹果手机"和"iPhone"。</p>
<h2>BM25 全文检索</h2>
<p>BM25 是经典的关键词检索算法，它统计词频和逆文档频率来给文档打分。BM25 擅长精确匹配专有名词、型号、代码标识符等。</p>
<h2>混合检索与 RRF</h2>
<p>混合检索结合向量检索和全文检索的优点。RRF 是一种融合方法，它不看两种检索的原始分数，而是根据每个文档在各自结果列表里的排名来合并，公式为 1 除以排名加常数。</p>
</article></body></html>
`;

async function main() {
  const config = loadConfig();
  // demo 走手写主线演示各环节，但 embedding 沿用当前配置（默认 onnx 本地模型，或在配置里改用 cloud/ollama API）。
  config.engine = "handwritten";
  console.log("=== 配置（demo 走 handwritten 演示原理，embedding 沿用当前配置）===");
  console.log(`engine=${config.engine} embedding=${config.embedding.provider} 维度=${config.embedding.dimension} store=${config.store} llm=${config.llm.provider}`);

  // demo 与 server 共用默认知识库目录（索引与 Markdown 均在 data/kbs/<默认知识库>/ 下）
  createKnowledgeBaseManager().ensureDefault();
  const pipeline = createPipeline(config, {
    docsDir: DEFAULT_KB_PATHS.docsDir,
    indexFile: DEFAULT_KB_PATHS.indexFile,
  });

  // 1) 入库：内置样例 or 抓取 URL
  const urlArg = process.argv[2];
  if (urlArg) {
    await pipeline.ingestUrl(urlArg);
  } else {
    const doc = htmlToDocument(SAMPLE_HTML, "https://example.com/rag-guide");
    console.log(`\n=== 样本文档：${doc.title}（正文 ${doc.content.length} 字）===`);
    await pipeline.ingestDocument(doc);
  }

  const stats = await pipeline.stats();
  console.log(`\n=== 知识库统计：${stats.documents} 篇文档 / ${stats.chunks} 个片段 / ${stats.dimension} 维 ===`);

  // 2) 问答：演示流式输出
  const questions = [
    "RAG 相比只用一个大模型有什么优势？",
    "RRF 融合检索是怎么计算排名的？",
  ];
  for (const q of questions) {
    console.log(`\n=== 问题：${q} ===`);
    console.log("回答（流式）：");
    const result = await pipeline.ask(q, (token) => process.stdout.write(token));
    console.log("\n--- 引用来源 ---");
    result.sources.forEach((s) => console.log(`  [${s.index}] ${s.title} — ${s.url}`));
    console.log("--- 评估 ---");
    console.log(`  命中率=${result.evaluation?.hitRate} 引用=${result.evaluation?.citedSources.join(",") || "无"} grounded=${result.evaluation?.grounded}`);
  }

  await pipeline.close();
  console.log("\n=== 演示完成 ===");
}

main().catch((err) => {
  console.error("演示失败：", err);
  process.exit(1);
});
