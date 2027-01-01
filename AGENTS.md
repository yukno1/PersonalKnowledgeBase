# AGENTS.md — dailyapp（RAG 与知识库学习工作台）

面向在本仓库工作的 AI 编码代理。目标与约束以 `README.md`、`PLAN.md` 为背景，本文件只记录落地约定与不可破坏的不变量。

## 项目定位

从零手写 RAG 核心链路的**学习项目**：原理优先，分块、余弦相似度、RRF 融合、Prompt 组装、评估均手写；刻意不引入 LangChain.js 等封装框架。默认编排引擎为 `llamaindex@0.12.1`（精确锁版，通过 `src/bun/rag/llamaindex/` 三个薄适配层接入），`handwritten` 保留为原理学习与回退入口。存储层是唯一可插拔点：`VectorStore` 接口（`src/bun/rag/types.ts`），当前 Orama，未来手写 `bun:sqlite`。

## 技术栈与运行时

- Bun（后端与测试运行时，**必需**：`bun:sqlite`、`import.meta.dir`、`Bun.serve` 均为 Bun 专有）；TypeScript 7、React 19、Vite 8 + TailwindCSS 4、shadcn/ui（`radix-ui` + `lucide-react`）、Biome。
- Electron 45 开发运行版：`src/electron/main.cjs` 为 CommonJS（`.cjs`），启动前探测 `127.0.0.1:3000`，无服务则 spawn Bun 后端子进程，退出时用 `taskkill /T /F` 清理；无 electron-builder 打包。
- Windows 下 Electron 直接定位 `bun.exe`（避免 `bun.cmd` 经 `cmd.exe`/shell 触发 EACCES），不要改回 `shell: true`。
- 桌面壳只使用 Electron，不引入其他桌面运行时或工具链。

## 常用命令

```bash
bun install
bun run build          # 前端构建到 dist/；server 直接托管 dist/
bun run server         # 或 bun run dev，http://127.0.0.1:3000
bun run electron:dev   # 先 build 再启动 Electron 桌面窗口
bun test               # bun:test，测试位于 src/bun/rag/__tests__/ 与 components/docs/state.test.ts
bun run typecheck      # tsc --noEmit
```

修改前端后需重新 `bun run build` 才能在 server / Electron 中看到效果；Vite dev server 的 `/api` 代理指向 `localhost:3000`。

## 代码结构与职责

- `src/bun/server.ts`：`Bun.serve` HTTP API + `dist/` 静态托管（SPA fallback）。UI 与桌面端共用同一套 API，前后端通信全部收拢在 `src/mainview/api.ts`（同源相对路径 `fetch`），组件内不直接拼后端 URL。
- `src/bun/rag/`：RAG 核心。`config.ts`（全局默认值 + `data/config.json` + env 覆盖）、`paths.ts`（`projectPath()` 基于 `PROJECT_ROOT`，不依赖 cwd）、`kb.ts`（知识库目录发现与命名/路径安全）、`docs.ts`（Markdown 文档存储）、`catalog.ts`（`bun:sqlite` 元数据目录缓存，读路径不扫描目录/md 头/Orama chunks；磁盘与 `kb.orama` 仍是事实来源，写路径必须同步写穿）、`engine.ts`（引擎分派）、`pipeline.ts` / `llamaindex/pipeline.ts`、`types.ts`（契约中心）。
- `src/mainview/`：React UI。五个页面由 `App.tsx` 切换：问答、知识库（内含概览/文档切换与新建/重命名/删除知识库）、抓取、评估、设置。抓取/问答/知识库页各自独立选择知识库并持久化到 `localStorage`。`components/ui/` 为 shadcn/ui 生成组件，业务组件在 `components/`、`components/kb/` 与 `components/docs/`；`components/docs/state.ts` 以 reducer 收拢交互状态。
- `src/shared/types.ts`：前后端共享协议；新增 API 字段时同步修改服务端、此文件与 `api.ts`。
- `data/`：本地数据，全部 gitignore（`kbs/`、`config.json`、`models/`）。`data/kbs/app.sqlite` 是元数据目录缓存；`data/kbs/<知识库名称>/` 下为 `kb.orama` 与 `docs/{默认笔记本,资料}/*.md`（旧库保留 `笔记`）；`data/config.example.json` 是全局配置模板。

## 编码约定

- 严格 TS：`strict`、`noUncheckedIndexedAccess`、`verbatimModuleSyntax`、`noImplicitOverride`；类型导入一律 `import type`。路径别名 `@/* → ./src/*`（tsconfig 与 vite.config 一致），shadcn 别名见 `components.json`。
- Biome 负责 import 排序（`biome.json`，`.codebuddy/settings.json` 配置保存时整理）；CSS 启用 Tailwind 指令解析。改样式优先用项目已有 shadcn token 与 `cn()`（`src/mainview/lib/utils.ts`）。
- 给 shadcn `Input`/`Textarea` 传自定义字号时，注意基类 `md:text-sm` 在 CSS 产物中靠后会覆盖 `text-[Npx]`，必要时用内联样式（来源：编辑器光标与字符重叠修复，textarea 14px 与镜像层 15px 不一致导致光标漂移）。
- 中文注释与中文 UI 文案；核心算法处解释"为什么"，保持原理可读性。
- 测试使用 `bun:test`，文件读写必须在临时目录（参见 `docs.test.ts`），绝不触碰生产 `data/`。涉及本地 ONNX 模型的真实推理回归仅在模型存在时运行，契约测试用 mock 保证离线可跑。

## 子代理分工

- **与 UI 界面有关的全部交给 `ui-editor`**：页面、组件、样式、交互、中文文案、动效与操作流程等改动，一律委派 `.codebuddy/agents/ui-editor.md`（已加载 `oil-ui`、`oil-motion-effect`、`oil-ux` 技能），主 Agent 不直接改 `src/mainview/` 下的界面代码。
- **与 RAG 有关的全部交给 `rag-workflow`**：采集、分块、嵌入、存储、混合检索、Prompt、生成、评估、编排及配套 server API / 契约同步，一律委派 `.codebuddy/agents/rag-workflow.md`，主 Agent 不直接改 `src/bun/rag/` 下的核心链路。
- 委派时交代清楚改动范围、涉及的不变量与返回要求；同时涉及 UI 与 RAG 的需求由主 Agent 拆分后分别委派，避免两个子代理同时修改同一文件（如 `src/shared/types.ts`）。

## 必须遵守的不变量

1. **密钥安全**：`GET /api/config` 掩码 `apiKey`；`POST /api/config` 忽略前端传来的 key，沿用磁盘/环境变量值；来自 env 的 key 不落盘（`saveConfig`）。API key 不硬编码、不出现在响应与日志中。服务仅绑定 `127.0.0.1`，不开通配符 CORS。
2. **抓取安全**：网页抓取继续走 `fetcher.ts` 的 SSRF / robots / 限速校验，不要用 LlamaIndex `WebReader` 绕过；文档文件名校验与目录穿越防护在 `docs.ts` 的 `splitDocName` / `resolveSafe`，静态服务也拦截 `..`。
3. **索引与配置**：配置全局共享；切换 `engine` 不需要重建索引；切换 embedding provider / onnxBackend / 维度或 `store` 必须重建**所有知识库**索引（删除对应 `data/kbs/<名称>/kb.orama` 或调用 `pipeline.rebuild()`）。`demo` 固定 `engine=handwritten`，embedding 沿用当前配置，默认读写默认知识库目录 `data/kbs/默认知识库/`（缺省路径统一由 `kb.ts` 的 `DEFAULT_KB_PATHS` 派生），与 `server` 共享向量空间。
4. **ONNX 嵌入**：`embed/onnx.ts` 懒加载单例，默认先把 `onnxruntime-web` WASM 注入 `globalThis[Symbol.for("onnxruntime")]` 以避开 `onnxruntime-node`；可选 `embedding.onnxBackend="node-cpu"` 在启动期跳过注入走原生 CPU EP（Bun 原生 addon 有退出期崩溃记录，切换后端需重启服务并重建所有知识库索引）。保持 `env.allowRemoteModels = false`、离线只读 `data/models/`、`device: "auto"`、CLS pooling + L2 归一化。模型缺失时给明确路径提示，不降级、不影响其他功能。
5. **LlamaIndex 边界**：锁定 `0.12.1`；不用 `QueryEngine` / `ResponseSynthesizer` 生成（保留 `[编号]` 引用与 grounded 评估），`ask()` 取问题向量后仍交给手写 RRF；入库显式调用 `nodeParser.getNodesFromDocuments()` 再 `index.insertNodes()`，不依赖私有默认 parser。
6. **Markdown 文档同步**：每个知识库的 `data/kbs/<名称>/docs/{默认笔记本,资料}/*.md`（旧库为 `笔记`）由其 `docs.ts` 实例独占读写；文件头逐行 key/value（不用 YAML 解析器），`syncedHash` 为正文 FNV-1a 哈希，仅在对应索引同步成功后回写；保存按标题改名时先原子落盘再删旧文件，失败需返回 `saved: true` 并说明同步失败。知识库名称即文件夹名，必须经过 `kb.ts` 的 `validateKbName` 与 `paths()` 路径范围校验；重命名/删除前先关闭服务端缓存的实例。
7. **深色抬头倒角**：`.app-shell` 保持深色外壳（`--chrome-bg: #202020`），主内容容器保留 `rounded-tl-xl overflow-hidden bg-background`，Electron `titleBarOverlay.height` 保持 30；改动任一处会破坏左上角倒角或右上黑边。
8. **Vite 分包**：`vite.config.ts` 的 `rolldownOptions.codeSplitting.groups` 按依赖域拆分以控制单 chunk < 500 kB，新增大型依赖时归入合适分组。

## 交付前检查

- `bun run typecheck` 与 `bun test` 通过；涉及前端改动再跑 `bun run build`。
- 若改动 API 或配置，同步更新 `src/shared/types.ts`、`src/mainview/api.ts` 与 `README.md`；若改动上述不变量，先说明影响再动手。
