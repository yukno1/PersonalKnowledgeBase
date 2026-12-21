# RAG 与知识库学习项目

从零手写的 RAG（检索增强生成）学习项目。目标是**理解每一步的原理**，而不是用框架快速拼成品。核心链路全部手写，刻意避开 LangChain.js 之类封装。

> 当前进度：RAG 核心链路 + Web UI 全部完成并跑通。桌面端已接入 Electron（开发运行版）：Electron 主进程启动现有 Bun 后端并打开桌面窗口，RAG 核心与 UI 组件零改动（见文末）。已新增 **ONNX 本地语义嵌入**（默认 provider）+ **检索对比实验页**。

## 快速开始

```bash
bun install
bun run build           # 构建前端 UI 到 dist/
bun run server          # 启动服务：http://localhost:3000 （浏览器打开即用）

bun run electron:dev    # 或：构建并启动 Electron 桌面窗口（需本机已安装 Bun）
bun run electron        # 已有 dist/ 时直接启动桌面窗口

bun run demo            # 或：命令行跑通全链路（固定用 local，无需模型/网络/API key）
bun run demo <url>      # 可选：抓取一个静态网页（服务端渲染）
bun test                # 36 个单元测试（含 1 个有模型才跑的真实推理回归）
bun run typecheck       # TypeScript 类型检查
```

Web UI 含六个页面：抓取入库、知识库浏览、问答（带引用来源）、评估面板、**对比实验**（local vs onnx 召回差异）、设置（切换 provider/store）。

开箱即用说明：`demo` 固定用 `local` 哈希向量（无需任何模型/网络/key），是学原理的入口；**应用/UI 默认 embedding 是 `onnx` 本地语义模型**（需手动放模型，见下节），生成默认 `extractive`（无需 key），存储默认 `orama`。想零配置先跑通，用 `bun run demo`。

> 注意：请先 `bun run build` 再 `bun run server`；`demo` 与 `server` 共用 `data/kb.orama` 索引。

## 链路总览

```
采集 → 分块 → 向量化 → 入库 → 混合检索 → 生成 → 评估
fetch   chunk   embed    store   RRF       LLM    命中率
                                  ↑
                          VectorStore（唯一可插拔点）
                          ├─ Orama（当前）
                          └─ SQLite（未来手写）
```

## 学习路线（按源码顺序读）

1. `src/bun/rag/types.ts` — 先看懂所有数据结构，尤其 `VectorStore` 接口。
2. `src/bun/rag/ingest/fetcher.ts` / `extract.ts` — 抓取与正文提取（fetch + cheerio，含 robots 与限速）。
3. `src/bun/rag/chunk/chunker.ts` — 三种分块策略：固定 / 按段落 / 重叠窗口。
4. `src/bun/rag/embed/local.ts` — **重点**：哈希向量化，理解"文本 → 向量"和最朴素的语义相似度。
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
| `EMBEDDING_PROVIDER` | `onnx`（默认）/ `local` / `cloud` / `ollama` |
| `EMBEDDING_DIMENSION` | 向量维度，切换模型后需与索引一致 |
| `EMBEDDING_API_KEY` / `EMBEDDING_BASE_URL` / `EMBEDDING_MODEL` | 云端 embedding |
| `LLM_PROVIDER` | `extractive` / `cloud` / `ollama` |
| `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL` | 云端 / 本地 LLM |
| `STORE` | `orama` / `sqlite` |

**切换 embedding 模型/维度后必须重建索引**：`pipeline.rebuild()` 或直接删除 `data/kb.orama`。

## ONNX 本地语义嵌入（默认 provider）

应用默认用 `@huggingface/transformers` 在 Bun 进程内跑 **bge-small-zh-v1.5**（中文语义向量，512 维，q8 量化约 24MB），真实替代 `local` 的哈希假向量。核心实现见 `src/bun/rag/embed/onnx.ts`。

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
- **WASM 注入**：transformers.js 在 Bun 下默认加载 native `onnxruntime-node`（有 segfault 记录），代码先把 `onnxruntime-web`（WASM）注入 `globalThis[Symbol.for("onnxruntime")]` 绕开它——保持零 native 依赖。v3.8.1 的 global ORT 分支不会填充 `supportedDevices`，因此传 `device:"auto"` 让 ORT Web 自己回落到 wasm（显式传 `"wasm"` 反而会报 Unsupported device）。
- **离线**：`env.allowRemoteModels = false`，只读本地目录。
- **CLS pooling + L2 归一化**：bge 取 `[CLS]` 位作整句向量；v3 的参数名是小写 `cls`，归一化后余弦相似度退化为点积。
- **512 维**：与 `local` 的 384 维不兼容；切换后须重建索引（删 `data/kb.orama` 重新抓取）。

**对比实验页**：侧边栏「对比实验」输入问题，对同一批已入库片段分别用 local/onnx 在内存重算向量、各取 top-10，并排展示召回差异（紫色标记两路都命中的片段）。这是纯只读实验，不动生产索引；实现见 `src/bun/rag/compare.ts`。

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

`__tests__/` 下 7 个测试文件：

- `cosine.test.ts` — 手写余弦相似度数值正确性。
- `chunker.test.ts` — 三种分块策略边界。
- `hybrid.test.ts` — RRF 融合计算与排序（用内存假 store）。
- `prompt.test.ts` — 上下文编号、引用抽取、空结果。
- `store-contract.test.ts` — **VectorStore 契约测试**，同一组用例跑任意实现（SQLite 实现后复用）。
- `security.test.ts` — SSRF 防护与评估诚实性回归。
- `onnx.test.ts` — **ONNX provider 契约**（mock 模型验证懒加载单例/CLS+normalize/维度条数校验/缺失报错）+ 1 个真实推理回归（检测到本地模型才跑，验证 512 维与 L2 归一化）。

## Web UI 与桌面壳（Electron）

**当前桌面方案：Electron（开发运行版）**。原计划用 Electrobun 2.x（Bun 主进程 + 系统 WebView），实测在 Windows 上遇到两处环境阻塞：

1. Hutch 安装器的 tar 路径 bug（已修复：让系统 `tar.exe` 优先于 Git Bash 的 GNU tar）。
2. bun 工具链下载失败（`HttpConnectionClosing`）+ 安全中心拦截安装进程（不可绕过）。

因此桌面端**暂时改用 Electron**：`src/electron/main.cjs` 是 Electron 主进程，启动时先探测 `http://127.0.0.1:3000` 是否已有服务；没有就用 `spawn` 拉起 `src/bun/server.ts`（Bun 子进程），就绪后打开 `BrowserWindow` 加载该地址；关闭窗口时自动 kill 子进程释放端口。

**为什么后端仍用 Bun 子进程**：`bun:sqlite` 是 Bun 专有 API，是你未来手写简易向量库的核心学习目标；若把后端迁到 Node 运行时则无法使用。此方案下 RAG 核心与前端组件**零改动**，桌面与浏览器共用同一套 HTTP API 和 UI，行为完全一致，将来环境允许时也可随时换回 Electrobun。

> 前提：本机需安装 Bun（backend 由它承载），且首次 `bun add -d electron` 需下载 Electron 二进制（国内可用 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 加速）。
> 本次仅做开发运行，未引入 electron-builder 打包；如需交付安装包再单独配置。

**桌面窗口 UI**：保留原生标题栏（含最小化 / 最大化 / 关闭按钮），仅去掉 File/Edit/View/Window 默认菜单栏（`Menu.setApplicationMenu(null)`），减少一条无用的深色菜单条。底部状态栏左侧是「设置」入口，右侧显示后端连接状态与文档/片段/维度统计；侧边栏顶部的 `« / »` 按钮可折叠/展开（宽 224px ↔ 图标窄条 64px）。窗口拖动、按钮均由系统标题栏提供，无需 preload/IPC。

**与桌面壳解耦的设计**：所有前后端通信都集中在 `src/mainview/api.ts`（同源相对路径 `fetch`）。桌面只是加载同一个 URL，所以五个组件一行都不用改。

## 项目结构补充

```
src/electron/main.cjs          # Electron 主进程（spawn Bun 后端 + 原生标题栏 + 生命周期）
src/bun/server.ts              # HTTP API + 静态托管（Web UI 与桌面共用后端）
src/mainview/
├── api.ts                     # 前后端通信（同源相对路径 fetch）
├── App.tsx / main.tsx / style.css
└── components/                # UrlIngest / KnowledgeBase / Chat / EvalPanel / Settings
src/shared/types.ts            # 前后端共享协议
index.html / vite.config.ts    # 前端入口与构建配置
```

