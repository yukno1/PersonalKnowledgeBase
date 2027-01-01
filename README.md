# Minerva — RAG 与知识库学习工作台

从零手写的 RAG（检索增强生成）学习项目。目标是**理解每一步的原理**，而不是用框架快速拼成品。核心链路全部手写，刻意避开 LangChain.js 之类封装。

> 当前进度：RAG 核心链路 + Web UI 全部完成并跑通。桌面端已接入 Electron（开发运行版）：Electron 主进程启动现有 Bun 后端并打开桌面窗口，RAG 核心与 UI 组件零改动（见文末）。已新增 **ONNX 本地语义嵌入**（默认 provider），并接入 **LlamaIndex 作为默认 RAG 编排引擎**（可通过 `engine` 切回手写主线）。

## 快速开始

```bash
bun install
bun run build           # 构建前端 UI 到 dist/
bun run server          # 启动服务：http://localhost:3000 （浏览器打开即用）

bun run electron:dev    # 或：构建并启动 Electron 桌面窗口（需本机已安装 Bun）
bun run electron        # 已有 dist/ 时直接启动桌面窗口
bun run compile         # 打包桌面应用到 release/Minerva.app（内置后端与模型）

bun run demo            # 或：命令行走手写主线跑通全链路（embedding 沿用当前配置）
bun run demo <url>      # 可选：抓取一个静态网页（服务端渲染）
bun test                # 109 个单元测试（含 2 个有模型才跑的真实推理回归）
bun run typecheck       # TypeScript 类型检查
```

Web UI 含五个页面：问答（现代聊天式界面：会话历史、流式回答、思维链与工具调用轨迹、引用溯源）、知识库（层级侧边栏「知识库 → 笔记本 → 文档」，左上角左右箭头按层级后退/前进，支持知识库与笔记本的增删改）、抓取、评估面板、设置（切换 engine/provider/store）。知识库页、抓取页、问答页各自独立选择知识库，选择结果持久保存在浏览器 `localStorage`。

前置条件：embedding 只支持 **本地 ONNX 模型**（`onnx`，默认）或 **API**（`cloud` / `ollama`），没有免模型的哈希向量入口。应用/UI 默认 `engine=llamaindex` + `onnx` 本地语义模型（需手动放模型，见下节）；生成默认 `extractive`（无需 key），存储默认 `orama`。配置全局共享于所有知识库。`demo` 固定用 `engine=handwritten` 演示手写主线，embedding 沿用当前配置，与 `server` 共享默认知识库目录 `data/kbs/默认知识库/`（索引与 Markdown 默认路径均由 `kb.ts` 的 `DEFAULT_KB_PATHS` 派生）。

> 注意：请先 `bun run build` 再 `bun run server`；切换 embedding provider / 维度后须重建所有知识库索引。

桌面应用打包（`bun run compile`）：只产出 `release/Minerva.app`（Windows/Linux 为目录形式），复用本机已装 Electron，内置单文件后端与静态资源、ORT WASM 到 `Resources/backend`，`main.cjs` 在打包态直接 spawn 该后端。项目 `data/models/` 下的本地模型会一并打包；直接打开 `release/Minerva.app` 运行，运行时资源与内置模型同步到应用 userData，用户自定义模型仍放 `<userData>/data/models/`。仅支持当前平台与 WASM 后端，`node-cpu` 与图片模型原生依赖不随编译产物分发。

## 链路总览

```
采集 → [引擎: llamaindex（默认）/ handwritten] → 混合检索 → 生成 → 评估
fetch    Document/NodeParser/Embedding/Index      RRF       LLM    命中率
                     ↓
         VectorStore（唯一可插拔点）
         ├─ Orama（当前）
         └─ SQLite（未来手写）
```

## 学习路线（按源码顺序读）

1. `src/bun/rag/types.ts` — 先看懂所有数据结构，尤其 `VectorStore` 接口。
2. `src/bun/rag/ingest/fetcher.ts` / `extract.ts` — 抓取与正文提取（fetch + cheerio，含 robots 与限速）。
3. `src/bun/rag/chunk/chunker.ts` — 三种分块策略：固定 / 按段落 / 重叠窗口。
4. `src/bun/rag/embed/onnx.ts` — **重点**：本地 ONNX 语义向量化（WASM 注入、离线加载、CLS pooling + L2 归一化），理解"文本 → 向量"和语义相似度。
5. `src/bun/rag/store/orama-store.ts` — 存储实现：向量检索 + BM25 全文检索 + 持久化。
6. `src/bun/rag/retrieve/hybrid.ts` — **重点**：手写余弦相似度 + RRF 融合公式。
7. `src/bun/rag/generate/prompt.ts` — 上下文组装、引用编号、防幻觉约束。
8. `src/bun/rag/generate/llm.ts` — 抽取式 / 云端 / Ollama 三种生成方式。
9. `src/bun/rag/evaluate/evaluate.ts` — 命中率、引用溯源、grounded 判定。
10. `src/bun/rag/pipeline.ts` — 把以上串成组合式 step，暴露 `ingestUrl()` / `ask()`。
11. `src/bun/demo.ts` — 端到端演示。

## 配置

复制 `data/config.example.json` 为 `data/config.json` 后修改（该文件已 gitignore）。也可用环境变量覆盖：

| 环境变量 | 说明 |
|---|---|
| `EMBEDDING_PROVIDER` | `onnx`（默认，本地模型）/ `cloud` / `ollama`（API） |
| `EMBEDDING_ONNX_BACKEND` | `wasm`（默认，稳定）/ `node-cpu`（原生 CPU EP，需重启服务并重建索引） |
| `EMBEDDING_DIMENSION` | 向量维度，切换模型后需与索引一致 |
| `EMBEDDING_API_KEY` / `EMBEDDING_BASE_URL` / `EMBEDDING_MODEL` | 云端 embedding |
| `LLM_PROVIDER` | `extractive` / `cloud` / `ollama` |
| `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL` | 云端 / 本地 LLM |
| `STORE` | `orama` / `sqlite` |
| `ENGINE` | `llamaindex`（默认）/ `handwritten`（原理学习回退入口） |

**切换 `ENGINE` 不需要重建索引**：两条引擎共用每个知识库各自的向量索引与手写 RRF 混合检索；只有切换 embedding provider / 维度时才需要重建。

**切换 embedding 模型/维度或 ONNX 后端后必须重建所有知识库索引**：在对应知识库点「清空索引」（`pipeline.rebuild()`）或删除 `data/kbs/<名称>/kb.orama` 后重新入库。

## 多知识库

每个知识库对应 `data/kbs/<知识库名称>/` 的一个文件夹，名称即文件夹名（允许中文，禁止 Windows 非法字符、系统保留名与大小写不敏感重名）；服务端扫描目录发现知识库，首次启动且目录为空时自动创建「默认知识库」。库内结构完整镜像原有单库布局：

```
data/kbs/<知识库名称>/
├── kb.orama             # 该库独立 Orama 索引（相当于一个集合）
└── docs/
    ├── 资料/*.md        # 置顶显示，网页抓取落盘（地球图标）
    ├── 默认笔记本/*.md  # 本地新建笔记（旧知识库沿用「笔记」目录）
    └── <笔记本>/*.md    # 自定义笔记本（docs/ 下的任意合法子文件夹）
```

- **隔离**：服务端按库惰性缓存 `{ pipeline, docs }`，统一通过 URL 编码的 `?kb=` 定位（省略时回退排序首库，兼容旧客户端）；重命名/删除与配置重建经 `src/bun/kb-gate.ts` 独占门控排空在途请求。索引、统计、片段浏览、文档同步与清空索引天然按库隔离，`VectorStore` 契约与 RRF 算法保持不变。
- **管理**：知识库页提供新建、切换、重命名（移动文件夹并同步更新各页面记住的选中项）、删除（二次确认，连该库文件夹整体删除）；每个知识库内可新建/重命名/删除笔记本（`/api/notebooks`，仅允许删除空笔记本，重命名会整目录移动其中 Markdown），新建笔记落入当前选中的笔记本。
- **层级导航**：侧边栏根层显示知识库列表，进入知识库显示笔记本，进入笔记本显示该笔记本下的文档；左上角左右箭头在访问过的层级间后退/前进。
- **页面选择**：知识库页（概览与文档共用）、抓取页、问答页各自独立选库；评估页标注最近一次问答所属的知识库。

### SQLite 元数据目录缓存（`data/kbs/app.sqlite`）

浏览器刷新或 API 读取不再重复扫描目录、逐个解析 Markdown 文件头、全量遍历 Orama chunks：`src/bun/rag/catalog.ts` 用 `bun:sqlite` 把知识库注册表、文档元数据（含 `syncedHash` 与正文 FNV-1a `contentHash`）、已入库文档 ID 与索引统计缓存到 `data/kbs/app.sqlite`。`synced` 状态由 SQL 根据缓存哈希与 `indexed_docs` 实时计算。

- **事实来源仍是磁盘**：`data/kbs/<名称>/` 目录、`docs/<笔记本>/*.md` 与 `kb.orama` 不变；SQLite 只是缓存，不另存文档正文（读取详情时只读对应的单个 md）。
- **一致性**：服务端启动时 `catalog.sync()` 与磁盘对账一次；应用内所有知识库/文档/索引写入同步写穿 SQLite；每次请求前 `catalog.checkStale()` 只做少量目录 `stat`，发现外部改动才增量重扫受影响的知识库，并标记索引缓存待刷新。
- **与向量库的区别**：这里的 SQLite 是应用元数据目录缓存，与 `config.store` 的 `VectorStore` 实现（Orama / 未来手写的 `sqlite-store.ts`）正交，互不影响。

## ONNX 本地语义嵌入（默认 provider）

应用默认用 `@huggingface/transformers` 在 Bun 进程内跑 **bge-small-zh-v1.5**（中文语义向量，512 维，q8 量化约 24MB）。核心实现见 `src/bun/rag/embed/onnx.ts`。

**模型需你手动放置**（代码不联网、不自动下载）：

```
data/models/Xenova/bge-small-zh-v1.5/
├── config.json
├── tokenizer.json
├── tokenizer_config.json
├── model_qint8.onnx              # 布局 A：部分镜像/转换脚本的扁平 q8 文件（已实测）
└── onnx/
    └── model_quantized.onnx      # 布局 B：transformers.js 标准 q8 文件（二选一即可）
```

代码自动识别上面两种布局：扁平文件用 `dtype:"fp32"` + 显式文件名避免被拼成 `model_qint8_quantized.onnx`（文件本身仍是 q8 权重，ORT 正常执行）；标准布局用 `dtype:"q8"` + `subfolder:"onnx"`。

国内可从镜像手动下载：`https://hf-mirror.com/Xenova/bge-small-zh-v1.5/tree/main` 与 `.../onnx/`。`data/models/` 已 gitignore，模型不入库、不打包。

几个设计点（原理优先）：
- **懒加载**：不在启动时加载模型，首次向量化（入库/问答/对比）才初始化；模型缺失时给出带路径的清晰错误，不降级、不崩溃，其余功能照常。
- **WASM 注入（默认）**：transformers.js 在 Bun 下默认加载 native `onnxruntime-node`（有 segfault 记录），代码先把 `onnxruntime-web`（WASM）注入 `globalThis[Symbol.for("onnxruntime")]` 绕开它——保持零 native 依赖。v3.8.1 的 global ORT 分支不会填充 `supportedDevices`，因此传 `device:"auto"` 让 ORT Web 自己回落到 wasm（显式传 `"wasm"` 反而会报 Unsupported device）。
- **可选原生 CPU 后端**：设 `embedding.onnxBackend: "node-cpu"`（或 `EMBEDDING_ONNX_BACKEND=node-cpu`）在启动期跳过 WASM 注入，让 transformers.js 用 `onnxruntime-node` 的 CPU EP。本机 macOS arm64 / Bun 1.4.5 实测 bge-small-zh-v1.5 qint8 模型，batch=1 p50 从 78.3ms 降到 9.1ms（约 8.6 倍），batch=32 从 2586.6ms 降到 237.6ms；CoreML EP 在动态形状下编译后推理崩溃、静态形状只下沉 25/386 节点且更慢，故不采用。注意：`onnxruntime-node` 在 Bun 下无官方支持且存在偶发退出期 native panic；后端与 WASM 的输出余弦约 0.997~0.999，且 transformers.js 在模块加载时定死后端，因此**切换后端必须重启服务并重建所有知识库索引**。`scripts/bench-onnx-ep.ts` 可复跑该对照基准。
- **离线**：`env.allowRemoteModels = false`，只读本地目录。
- **CLS pooling + L2 归一化**：bge 取 `[CLS]` 位作整句向量；v3 的参数名是小写 `cls`，归一化后余弦相似度退化为点积。
- **512 维**：切换模型或维度后须重建所有知识库索引（删 `data/kbs/<名称>/kb.orama` 重新抓取）。

## 意图路由本地模型（laya-onnx）

问答在检索前由本地 ONNX 决策模型 `onnx-community/laya-onnx` 判断是否需要检索知识库（`src/bun/rag/router-laya.ts`），不再占用生成 LLM。模型需手动放置：

```
data/models/onnx-community/laya-onnx/
├── config.json
├── tokenizer.json
├── tokenizer_config.json
└── onnx/
    ├── model_fp16.onnx          # 计算图
    └── model_fp16.onnx_data     # 外部权重（缺失会导致加载失败）
```

可从 `https://hf-mirror.com/onnx-community/laya-ONNX` 手动下载。路由使用独立的多线程 onnxruntime-web WASM 实例（不占用嵌入的单线程实例），并显式挂载外部权重、精简提示词以缩短序列；模型缺失或推理失败时按关键词规则兜底（非问候类默认走检索），不中断问答。

## LlamaIndex 编排（默认引擎）

应用默认 `config.engine = "llamaindex"`，用 `llamaindex@0.12.1`（精确锁版本）驱动入库与索引生命周期；`handwritten` 保留原来的 `pipeline.ts` 作为原理学习与回退入口，36 个既有测试全部保持通过。

三个薄适配层位于 `src/bun/rag/llamaindex/`，由 `src/bun/rag/engine.ts` 按 `config.engine` 分派：

- `embedding.ts`：`OnnxEmbeddingAdapter extends BaseEmbedding`，懒委托 `createEmbeddingProvider(config)`（保持 ONNX 的 WASM 注入顺序与离线约束），批量覆写 `getTextEmbeddings`。
- `node-parser.ts`：`HandwrittenChunkNodeParser extends NodeParser`，复用 `chunkDocument()`，因此 `config.chunk` 在两条引擎下语义一致、片段 ID 仍是 `${documentId}:${index}`。
- `vector-store.ts`：`LlamaIndexVectorStoreBridge extends BaseVectorStore`，把 `BaseNode` 与 `VectorStoreQueryResult` 双向映射到项目 `VectorStore`，`storesText=true`，Orama 仍是单份事实来源。

设计边界：
- **不用 LlamaIndex 的 WebReader**：抓取仍走 `fetchHtml` 的 SSRF/robots/限速校验，再转成 `llamaindex.Document`。
- **不用 `QueryEngine` / `ResponseSynthesizer` 生成**：保留 `prompt.ts` 的 `[编号]` 引用与 `evaluate.ts` 的 `grounded` 评估；`ask()` 用 LlamaIndex `getQueryEmbedding` 取问题向量后交给手写 RRF（`retrieve/hybrid.ts`），因此 `EvalPanel` 的双路排名零改动。
- **版本风险**：LlamaIndex.TS 的 `@llamaindex/core`、`@llamaindex/huggingface` 已标记 deprecated，故锁定 `0.12.1` 精确版本、不装官方 `@llamaindex/huggingface`；安装时可用 `--ignore-scripts` 跳过未使用的 `tree-sitter` 原生构建（仅 `CodeSplitter` 需要）。
- **全局 Settings 注意**：`CoreSettings.embedModel` 由顶层 `Settings.embedModel` 写入并在子包间共享；`indices` 子包持有私有 `Settings.nodeParser`，所以入库显式调用 `nodeParser.getNodesFromDocuments()` 再 `index.insertNodes()`，不依赖 `VectorStoreIndex.fromDocuments()` 的私有默认 parser。

## 可切换存储层（新增要求的核心）

上游 pipeline 只依赖 `VectorStore` 接口。切换实现只改 `config.store`，不改任何上层代码。

- 当前实现：`store/orama-store.ts`。
- 未来实现：`store/sqlite-store.ts`（骨架已就位，方法抛"未实现"）。

### 进阶学习任务：手写 `bun:sqlite` 简易向量库

填充 `store/sqlite-store.ts`，路线已验证可行：

1. 用 `bun:sqlite` 建 `chunks` 表 + FTS5 虚表（内置 BM25，无需外部扩展）。
2. 向量以 `Float32Array` 的 BLOB 存取，读出为 `Uint8Array` 再转回 `Float32Array`。
3. `vectorSearch` 手写余弦相似度暴力扫描（抄 `retrieve/hybrid.ts` 的 `cosineSimilarity`），学习向量检索本质。
4. `fullTextSearch` 用 FTS5 的 `bm25()` 排序。
5. 通过 `config.store = "sqlite"` 切换，复用 `__tests__/store-contract.test.ts` 的契约测试验证与 Orama 行为一致。

> 刻意不用 sqlite-vec 扩展：它在 Bun 上有已知兼容坑，手写暴力检索反而更能学到原理。小语料下性能完全够用。

## 测试

`src/bun/rag/__tests__/` 下 12 个测试文件：

- `catalog.test.ts` — SQLite 元数据目录缓存：启动对账、重开免 sync、写穿与外部 mtime 增量检测。
- `cosine.test.ts` — 手写余弦相似度数值正确性。
- `docs.test.ts` — Markdown 文档目录读写、安全文件名与 `syncedHash` 同步标记。
- `chunker.test.ts` — 三种分块策略边界。
- `hybrid.test.ts` — RRF 融合计算与排序（用内存假 store）。
- `prompt.test.ts` — 上下文编号、引用抽取、空结果。
- `store-contract.test.ts` — **VectorStore 契约测试**，同一组用例跑任意实现（SQLite 实现后复用）。
- `security.test.ts` — SSRF 防护与评估诚实性回归。
- `onnx.test.ts` — **ONNX provider 契约**（mock 模型验证懒加载单例/CLS+normalize/维度条数校验/缺失报错）+ 1 个真实推理回归（检测到本地模型才跑，验证 512 维与 L2 归一化）。
- `llamaindex.test.ts` — 三适配层映射、引擎分派与 `ENGINE` 校验 + 1 个真实集成回归（检测到本地模型才跑，验证稳定 chunk ID、RRF 双路排名与 grounded 评估）。
- `kb.test.ts` — 知识库名称校验、目录创建/列表/重命名/删除、路径越界防护与两库存储隔离。
- `trace.test.ts` — 执行轨迹 running/done/error 合并与混合检索工具事件。

另有 `src/bun/kb-gate.test.ts`（服务端并发门控的共享/独占排序与故障注入自查）、`trace.test.ts`（执行轨迹收集与检索工具事件）、`src/mainview/components/docs/state.test.ts`（文档页交互状态机）与 `src/mainview/components/chat/state.test.ts`（聊天会话交互状态）。

## 聊天式问答、流式输出与执行轨迹

问答页采用常见 AI 聊天界面布局：左侧会话栏（新建/搜索/按时间分组/删除，记录保存在浏览器 `localStorage` 的 `minerva.chatSessions`），中间欢迎页 + 居中大输入框与快捷提问，对话中消息气泡右对齐、助手回答左对齐并固定底部输入框。

- **流式接口**：`POST /api/ask/stream?kb=<名称>` 返回 SSE，事件依次为 `step`（执行轨迹）、`token`（答案增量）、`answer`（完整 `AnswerWithSources`），失败发 `error`。原 `POST /api/ask` 保留不变，同样附带 `trace` 字段。流式请求自行持有 `kb-gate` 共享租约直到 SSE 流结束，避免知识库重命名/删除打断在途回答。
- **执行轨迹契约**：`src/bun/rag/types.ts` 的 `TraceStep` / `AnswerWithSources.trace`。两条引擎（`pipeline.ts` 与 `llamaindex/pipeline.ts`）和 `retrieve/hybrid.ts` 通过 `trace.ts` 的收集器上报真实步骤：问题向量化、`vectorSearch`、`fullTextSearch`、RRF 融合、上下文组装、LLM 生成、引用与 grounded 评估；同一步先发 `running` 再发 `done/error`，前端按 `id` 合并。
- **思维链 vs 工具调用**：答案上方的「思考过程」面板提供「思维链」（完整 RAG 执行顺序）与「工具调用」（仅带 `tool` 的工具名、参数、命中数与耗时）两个视角。这里展示的是可验证的链路事实，**不伪造模型内部推理 token**；回答中的 `[编号]` 可点击定位到下方对应来源卡片。

## Web UI 与桌面壳（Electron）

桌面方案固定为 **Electron（开发运行版）**：`src/electron/main.cjs` 是 Electron 主进程，启动时先探测 `http://127.0.0.1:3000` 是否已有服务；没有就用 `spawn` 拉起 `src/bun/server.ts`（Bun 子进程），就绪后打开 `BrowserWindow` 加载该地址；关闭窗口时自动 kill 子进程释放端口。

**为什么后端仍用 Bun 子进程**：`bun:sqlite` 是 Bun 专有 API，是你未来手写简易向量库的核心学习目标；若把后端迁到 Node 运行时则无法使用。此方案下 RAG 核心与前端组件**零改动**，桌面与浏览器共用同一套 HTTP API 和 UI，行为完全一致。

> 前提：本机需安装 Bun（backend 由它承载），且首次 `bun add -d electron` 需下载 Electron 二进制（国内可用 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 加速）。
> 本次仅做开发运行，未引入 electron-builder 打包；如需交付安装包再单独配置。

**桌面窗口 UI**：保留原生标题栏（含最小化 / 最大化 / 关闭按钮），仅去掉 File/Edit/View/Window 默认菜单栏（`Menu.setApplicationMenu(null)`），减少一条无用的深色菜单条。底部状态栏左侧是「设置」入口，右侧显示后端连接状态与文档/片段/维度统计；侧边栏顶部的 `« / »` 按钮可折叠/展开（宽 224px ↔ 图标窄条 64px）。窗口拖动、按钮均由系统标题栏提供，无需 preload/IPC。

**与桌面壳解耦的设计**：所有前后端通信都集中在 `src/mainview/api.ts`（同源相对路径 `fetch`）。桌面只是加载同一个 URL，所以五个页面一行都不用改。

### 深色抬头与左上角倒角（视觉约定）

深色抬头、窄侧栏与浅色主内容之间不做硬切，而是让主内容左上角露出 14px 倒角（`rounded-tl-xl`）。这一效果依赖三处保持一致：

- `src/mainview/style.css`：`:root` 定义 `--chrome-bg: #202020`；`.chrome-dark`（抬头与侧栏）用 `--background: var(--chrome-bg)` 局部覆盖 shadcn token；`.app-shell` 用同一变量作为应用外壳底色。
- `src/mainview/App.tsx`：根容器为 `app-shell h-screen flex flex-col`，右侧主内容容器为 `rounded-tl-xl overflow-hidden bg-background`（`bg-background` 为浅色），倒角处透出深色外壳。
- `src/electron/main.cjs`：Windows/Linux 的 `titleBarOverlay` 使用 `color: "#202020"`、`symbolColor: "#e5e7eb"`、`height: 30`。高度比 32px 深色抬头略矮，避免 Windows 原生覆盖层底边在右侧窗口按钮下方多出 1px 黑边；macOS 使用 `titleBarOverlay: true`，仅开启 Window Controls Overlay 安全区变量，红黄绿按钮仍由系统绘制。
- `src/mainview/style.css`：`.app-shell > .chrome-titlebar` 用 `padding-left: max(0.75rem, env(titlebar-area-x, 0px))` 避开 macOS 左上角红黄绿按钮（约 78px），并设置 `app-region: drag` 使深色抬头可拖动窗口；网页端回退为 12px 内边距且不受影响。

**回归注意**：不要把根容器 `.app-shell` 改成 `bg-background`（浅色），否则浅色主内容与背景同色，左上角倒角会「消失」；也不要把 Windows 的 `titleBarOverlay.height` 调回 32，否则右上角会复现黑边；macOS 不要去掉 `titleBarOverlay`，否则 `env(titlebar-area-x)` 失效、抬头文字会与红黄绿按钮重叠。

## 项目结构补充

```
src/electron/main.cjs          # Electron 主进程（spawn Bun 后端 + 原生标题栏 + 生命周期）
src/bun/server.ts              # HTTP API + 静态托管（Web UI 与桌面共用后端）
src/bun/rag/engine.ts          # engine 分派：llamaindex / handwritten
src/bun/rag/kb.ts              # 多知识库目录发现、名称校验与生命周期
src/bun/rag/catalog.ts         # SQLite 元数据目录缓存（data/kbs/app.sqlite）
src/bun/rag/llamaindex/        # embedding / node-parser / vector-store 适配层 + pipeline
src/mainview/
├── api.ts                     # 前后端通信（同源相对路径 fetch）
├── App.tsx / main.tsx / style.css
└── components/                # UrlIngest / KnowledgeBase / Chat / EvalPanel / Settings / kb / docs
src/shared/types.ts            # 前后端共享协议
index.html / vite.config.ts    # 前端入口与构建配置
```

