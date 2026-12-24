# RAG 与知识库学习项目 —— 实施方案

> **实施状态（更新）**：阶段 2/3/5 已完成并跑通（RAG 核心 + 评估 + 27 个测试）。阶段 4（UI）已完成，交付为 **Web 应用**（Bun.serve HTTP API + React/Tailwind）。**阶段 1（桌面壳）已接入 Electron 开发运行版**：`src/electron/main.cjs` 启动 Bun 后端子进程并打开桌面窗口，RAG 核心与 UI 组件零改动，保留 `bun:sqlite` 学习路径；`bun run electron:dev` 启动。原 Electrobun 方案因本机 Windows 环境网络与安全中心拦截暂缓，未来可换回。本次不含 electron-builder 安装包。
>
> **UI 改造（最近）**：保留 Electron 原生标题栏（含最小化/最大化/关闭按钮），仅去掉 File/Edit/View/Window 默认菜单栏；侧边栏支持按钮折叠/展开；「设置」入口移到底部状态栏左侧；状态栏显示后端连接状态与文档/片段/维度统计（复用 `/api/stats`）。窗口拖动与按钮由系统标题栏提供，无需 preload/IPC。
>
> **ONNX 嵌入（最近）**：新增第四种 embedding provider `onnx`（transformers.js + WASM，模型 `Xenova/bge-small-zh-v1.5` / 512 维 / q8），并设为应用默认；模型由用户手动放到 `data/models/`、不联网不打包、缺失时懒加载报错并提示路径。用户放入本地模型后已实测真实推理通过（输出 `[2,512]`、L2 范数≈1、语义相似度有效）；代码兼容 `onnx/model_quantized.onnx` 与扁平 `model_qint8.onnx` 两种布局，并修正 v3 的 `device:"auto"` 与小写 `cls` 参数。测试增至 36 个（新增 `onnx.test.ts` 契约测试 + 1 个有模型才跑的真实推理回归）。
>
> **LlamaIndex 引擎（最新）**：应用默认 `engine=llamaindex`（`llamaindex@0.12.1` 精确锁版），用三个薄适配层（`src/bun/rag/llamaindex/`）把 LlamaIndex `Document`/`NodeParser`/`BaseEmbedding`/`VectorStoreIndex` 接到项目 `VectorStore` 与本地 ONNX；手写 RRF、prompt、LLM、评估与 UI 契约不变。`config.engine=handwritten` 保留原手写主线与全部既有测试作为回退，切换引擎无需重建索引；测试增至 43 个（新增 `llamaindex.test.ts` 适配层单测 + 1 个真实 ONNX 集成回归）。详见 `README.md`「LlamaIndex 编排」一节。
>
> **移除无模型入口（最新）**：彻底删除 `local` 哈希向量 provider（`embed/local.ts`、types 联合、Settings 选项与配置校验），embedding 只保留 `onnx` 本地模型与 `cloud`/`ollama` API；整页移除对比实验（`compare.ts`、`Compare.tsx`、`/api/compare`、共享类型与前端入口）。`demo` 不再强制 `local`，改为仅固定 `engine=handwritten`、embedding 沿用当前配置，与 `server` 共用同一向量空间，避免维度互相覆盖。LLM 侧 `extractive` 抽取式回答保留。

## Context

用户想从零搭建一个**学习 RAG 与知识库的项目**，目标是理解 RAG 每一步的原理，而不是快速拼出一个成品。工作区 `e:\Workspace\dailyapp` 目前完全为空，没有现有代码或依赖可复用，因此所有代码从零编写。

核心诉求：网络信息抓取 → 存入知识库 → 接入大模型问答 → （后期）自定义工作流。

经过多轮澄清，关键决策已全部确认（见下）。方案的指导原则是**"原理优先"**：核心链路（分块、向量化调用、检索融合、Prompt 组装、评估）全部手写，刻意避开 LangChain.js 等封装框架；只把 Orama 当作可阅读源码的检索执行引擎，而非黑盒。

用户新增要求：**未来基于 `bun:sqlite` 自己实现一个简易向量数据库作为学习**，因此存储层必须抽象成可切换接口——当前用 Orama 跑通主链路，未来手写实现作为进阶学习任务，两者通过同一接口热插拔，不改上游代码。

## 已确认的关键决策

| 决策点 | 选择 | 理由 |
|---|---|---|
| 学习定位 | 原理优先，手写核心环节；默认 LlamaIndex 编排，`handwritten` 可回退 | 理解 RAG 本质；手写 RRF/prompt/评估与 `bun:sqlite` 学习目标完整保留 |
| 技术栈 | TypeScript + Bun | 用户指定 |
| 桌面壳 | Electrobun（Bun 主进程 + 系统 WebView） | 标准 Electron 运行时是 Node.js，与 TS+Bun 冲突；Electrobun 真正 TS+Bun 全栈，包体 ~30MB，官方有 React+Tailwind 模板 |
| UI | React + TailwindCSS | 生态成熟，官方模板支持 |
| 模型接入 | 云端 API + 本地 Ollama 可切换 | 统一 provider 接口抽象 |
| 向量库 | Orama（当前实现） | 纯 TS 源码可读、无 native 绑定/Docker/Bun 扩展加载坑，桌面打包最省事；学习项目语料量小完全够用 |
| **存储层接口** | **VectorStore 抽象 + 可切换** | **当前 Orama 实现、未来手写 `bun:sqlite` 实现，同一接口热插拔，见"存储层抽象设计"** |
| 抓取范围 | 静态网页（fetch + cheerio） | 简单快，覆盖大多数博客/文档站 |
| 评估机制 | 内置轻量评估 | 召回片段、引用溯源、命中率 |
| 工作流 | 第二阶段再做 | 先跑通主链路，pipeline 预留组合式扩展点 |

## 架构总览

```
采集 → 引擎编排 → 入库 → 检索 → 生成 → 评估
 fetch   llamaindex(默认)  VectorStore hybrid   LLM   命中率
+cheerio / handwritten     (接口)   RRF     prompt  溯源
                             ├─ Orama（当前）
                             └─ SQLite（未来手写）
```

主进程（Bun）跑 RAG 核心，渲染进程（React）通过 HTTP API 调用；数据流单向，便于逐环节学习与调试。存储层是**唯一可插拔点**：引擎与上游 pipeline 只依赖 `VectorStore` 接口，切换实现不改任何上层代码；`engine` 开关可在 LlamaIndex 与手写编排间切换而不重建索引。

## 项目结构

```
dailyapp/
├── package.json, bun.lock, tsconfig.json
├── electrobun.config.ts              # Electrobun 配置
├── README.md
├── data/                             # 本地数据（gitignore）
│   ├── kb.orama                       # Orama 持久化索引
│   ├── kb.sqlite                      # 手写 SQLite 实现（未来）
│   └── config.json                    # provider/model/维度/store 配置（API key 不硬编码）
└── src/
    ├── bun/                           # 主进程（Bun 运行时）
    │   ├── index.ts                   # 应用入口，创建窗口
    │   ├── rpc.ts                     # RPC handler，暴露 RAG 能力给 UI
    │   └── rag/                       # RAG 核心（全部手写）
    │       ├── types.ts               # 共享类型（含 VectorStore 接口）
    │       ├── ingest/fetcher.ts      # fetch + 超时 + 重试 + robots/限速
    │       ├── ingest/extract.ts      # cheerio 正文提取 + 清洗
    │       ├── chunk/chunker.ts       # 固定长度 / 按段落 / 重叠窗口
    │       ├── embed/provider.ts      # EmbeddingProvider 接口
    │       ├── embed/cloud.ts         # 云端 embedding（OpenAI 兼容格式）
    │       ├── embed/ollama.ts        # 本地 Ollama embedding
    │       ├── store/
    │       │   ├── provider.ts        # VectorStore 接口 + 工厂（按 config 选实现）
    │       │   ├── orama-store.ts     # 当前实现：Orama 索引 + 持久化
    │       │   └── sqlite-store.ts    # 未来手写：bun:sqlite + FTS5 + 余弦
    │       ├── retrieve/hybrid.ts     # 向量 + BM25 融合（手写 RRF，共享）
    │       ├── generate/llm.ts        # LLM provider（云端/Ollama 统一接口）
    │       ├── generate/prompt.ts     # Prompt 模板 + 上下文组装
    │       ├── evaluate/evaluate.ts   # 命中率、引用溯源、召回记录
    │       └── pipeline.ts            # 主链路编排（组合式 step）
    ├── mainview/                      # React 渲染进程
    │   ├── index.html, main.tsx, App.tsx
    │   ├── rpc.ts                     # 前端 RPC client
    │   └── components/
    │       ├── UrlIngest.tsx          # URL 抓取入库
    │       ├── KnowledgeBase.tsx      # 知识库浏览/统计
    │       ├── Chat.tsx               # 问答界面 + 引用来源
    │       ├── EvalPanel.tsx          # 评估结果
    │       └── Settings.tsx           # 切换 provider / store（切换 store 后提示重建索引）
    └── shared/types.ts                # 主进程/渲染进程共享协议
```

## 存储层抽象设计（新增要求的核心）

`src/bun/rag/types.ts` 定义统一接口，`retrieve/hybrid.ts` 的手写 RRF 是唯一消费者——两个实现只需提供"原始召回"，融合逻辑完全共享：

```ts
interface VectorStore {
  upsert(chunks: StoredChunk[]): Promise<void>;              // 入库（含 embedding）
  vectorSearch(queryEmbedding: number[], k: number): Promise<SearchHit[]>;  // 向量召回
  fullTextSearch(query: string, k: number): Promise<SearchHit[]>;           // BM25 召回
  deleteByDocument(documentId: string): Promise<void>;
  clear(): Promise<void>;                                    // 重建索引用
  stats(): Promise<{ documents: number; chunks: number; dimension: number }>;
  close(): Promise<void>;
}
```

- `src/bun/rag/store/provider.ts` 提供 `createStore(config)` 工厂，按 `config.json` 的 `store: "orama" | "sqlite"` 选择实现；上游 pipeline 只拿到接口类型。
- **Orama 当前实现**：`vectorSearch` 用 Orama 向量检索，`fullTextSearch` 用其 BM25；持久化到 `data/kb.orama`。
- **SQLite 手写实现（后续任务）**：用 `bun:sqlite` 建表（chunks 表 + FTS5 虚表）；`bun:sqlite` 已确认内置 FTS5（BM25），BLOB 以 `Uint8Array` 读出存 `Float32Array` 向量；`vectorSearch` 手写余弦相似度暴力扫描（这也正是学习向量检索原理的核心）；持久化到 `data/kb.sqlite`。已确认 `bun:sqlite` 无需 native 扩展即可完成这两件事（sqlite-vec 扩展在 Bun 上有兼容坑，本实现刻意不用）。
- **切换存储**：`config.json` 的 `store` 字段切换；因两实现数据格式不同，切换后需重建索引，`Settings.tsx` 给出明确提示与一键重建入口。

## 实施步骤

### 阶段 1：脚手架 + 桌面壳
1. `bun init` 初始化项目，安装 Electrobun、React、TailwindCSS、cheerio、Orama。
2. 按 Electrobun 官方模板建 `electrobun.config.ts`、`src/bun/index.ts`、`src/mainview/`，跑通 "hello world" 桌面窗口。
3. 建立主进程 ↔ 渲染进程的 RPC 通道（Typed RPC），定义 `src/shared/types.ts` 协议。

### 阶段 2：RAG 核心链路（手写，最重要）
4. `src/bun/rag/types.ts`：定义 Document、Chunk、StoredChunk、SearchHit、RetrievedResult、AnswerWithSources 及 **VectorStore 接口**。
5. 抓取：`fetcher.ts`（fetch + 超时 + 重试 + 礼貌抓取限速 + User-Agent）→ `extract.ts`（cheerio 去脚本/导航，提取正文并清洗）。
6. 分块：`chunker.ts` 实现三种可切换策略（固定长度、按段落语义、重叠窗口），打印每块内容便于学习。
7. Embedding：`provider.ts` 定义统一接口（`embed(texts): Promise<number[][]>` + `dimension`），`cloud.ts` 用 OpenAI 兼容 `/embeddings` 接口（可对接 DeepSeek/通义/OpenAI），`ollama.ts` 用本地 `/api/embeddings`。
8. **存储层**：先写 `store/provider.ts` 的 VectorStore 接口与工厂，再写 `store/orama-store.ts`（当前实现）；`sqlite-store.ts` 本阶段只建文件骨架并抛"未实现"，确保接口契约稳定、UI/切换逻辑可提前验证。
9. 检索：`retrieve/hybrid.ts` 手写混合检索——调用 store 的 `vectorSearch` + `fullTextSearch` 取各自 top-k，用**手写 RRF（Reciprocal Rank Fusion）**融合，返回带分数的候选；学习注释写清每步。
10. 生成：`llm.ts` 统一 LLM 接口（云端/Ollama 可切换，流式输出），`prompt.ts` 手写上下文组装（引用编号 + 指令模板 + 防幻觉约束）。
11. 编排：`pipeline.ts` 把上述环节串成**组合式 step**（每步是 `input → output` 的纯函数/类），暴露 `ingestUrl()` 和 `ask()` 两个高层 API。组合式设计同时为工作流和 store 切换预留扩展点。

### 阶段 3：评估模块
12. `evaluate/evaluate.ts`：记录每次问答召回的文档片段、答案中引用的来源编号、命中率统计（检索结果是否包含人工标注的相关文档），在 UI 面板可视化。

### 阶段 4：UI 界面
13. 实现五个组件：`UrlIngest`（输入 URL 抓取入库，显示进度）、`KnowledgeBase`（文档/分块统计与浏览）、`Chat`（问答 + 流式答案 + 可点击引用来源）、`EvalPanel`（评估指标）、`Settings`（切换 embedding/LLM provider 与 store，提示重建索引）。

### 阶段 5：测试与文档
14. 用 Bun 内置测试写单元测试：分块策略边界、RRF 融合计算、prompt 组装、混合检索排序。
15. 端到端验证（见下），修正问题。
16. 写 README：环境搭建、配置 provider/store、运行、学习路线图（各环节源码导读，含"手写 SQLite 向量库"章节）。

### 后续学习任务（本次不实现，重点强调）
17. **手写 `bun:sqlite` 简易向量数据库**：填充 `store/sqlite-store.ts`——建 chunks 表 + FTS5 虚表、向量以 `Float32Array` BLOB 存取、`vectorSearch` 手写余弦相似度暴力扫描、`fullTextSearch` 用 FTS5 BM25；通过 config 切到 `sqlite`，复用同一套接口一致性测试验证与 Orama 行为一致。这是用户新增的核心学习目标。
18. 配置化工作流：YAML/JSON 定义 DAG，节点复用 pipeline 的 step（抓取/分块/入库/检索/生成），可选可视化编排界面。本次只在代码结构上预留扩展点。

## 关键设计细节

- **Embedding 维度切换**：云端 embedding 常见 1536 维，Ollama（nomic-embed-text）768 维。切换 provider 会导致维度不匹配，需重建索引。`config.json` 记录当前维度，切换时提示用户重建。
- **API key 安全**：不硬编码，从 `config.json`（gitignore）或环境变量读取。
- **接口一致性测试**：为 VectorStore 写一组"契约测试"（同一份测试用例跑 Orama 与 SQLite 两个实现），验证 upsert/两种 search/delete/clear/stats 行为一致——这是保证可切换的关键，也是对比两种检索实现学习效果最好的方式。
- **原理学习辅助**：`chunker.ts`、`hybrid.ts` 和 `sqlite-store.ts` 写详细注释解释每一步；手写余弦相似度函数与 Orama 向量检索结果对照，帮助理解向量检索本质。
- **礼貌抓取**：遵守 robots.txt、设置合理 User-Agent、请求间加限速，避免对目标站点造成压力；README 说明抓取的法律与伦理边界。

## 验证方案

**单元测试**（`bun test`）：
- 分块：空文本、超短文本、重叠窗口边界、按段落切分正确性。
- RRF：给定两组排序，验证融合分数与最终排序正确。
- Prompt：上下文编号、来源标注、截断逻辑。
- VectorStore 契约测试：同一组用例跑 Orama 实现；SQLite 实现完成后复用同组用例。
- 手写余弦相似度：与已知向量夹角/Orama 结果对照，验证数值正确。

**端到端验证**（桌面应用手动跑通）：
1. `bun run electron:dev` 启动 Electron 桌面应用（构建前端 + 拉起 Bun 后端 + 打开窗口）。
2. 在 `UrlIngest` 输入一个静态技术博客 URL → 抓取成功、分块数正确、入库完成。
3. 在 `Chat` 问一个与抓取内容相关的问题 → 得到流式答案 + 引用来源。
4. 点击引用来源 → 能跳转到原文片段。
5. 在 `EvalPanel` 查看召回片段、命中率、溯源信息。
6. 切换云端/Ollama provider → 验证两种模式都能问答（维度切换时验证重建索引提示）。
7. 在 `Settings` 切换 store → 验证重建索引提示；后续 SQLite 实现完成后，切到 `sqlite` 重复步骤 2-5，确认问答行为一致。
8. 验证 Electron 生命周期：关闭窗口后 3000 端口释放、已有服务时复用不重复 spawn；本期不做安装包。

## 风险与权衡

- **桌面端暂用 Electron**：仅做开发运行（需本机预装 Bun 承载后端），未引入 electron-builder 打包；Electron 二进制体积较大，国内首次安装可用 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 加速。
- **接口抽象的额外成本**：VectorStore 接口需要前期设计得足够稳定，否则后续切换会返工；通过"先定接口 + 契约测试"把风险前移。
- **手写 SQLite 向量库性能有限**：暴力余弦 + 小语料是学习场景可接受的取舍；若未来数据量大再评估迁移（不在本项目范围）。
- **Orama 无 ACID / 小语料**：学习项目语料量小可接受；若未来数据量大再评估迁移。
- **手写代码量更大**：这是"原理优先"的必然代价，换来的是对每一步的深入理解。
- **抓取合规性**：需遵守目标站点 robots.txt 与限速，仅用于学习。
