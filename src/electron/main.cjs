/**
 * Electron 主进程（开发运行版）
 *
 * 职责：spawn 现有的 Bun 后端（src/bun/server.ts），就绪后打开桌面窗口加载它。
 * 设计要点：
 *  - RAG 核心与前端组件零改动，桌面与 Web 共用同一个后端；
 *  - 启动前探测已有服务，避免端口 3000 冲突；
 *  - 窗口关闭时彻底 kill 子进程，不留残留占用端口；
 *  - 子进程日志加前缀转发，便于学习调试。
 *
 * 注意：本文件用 CommonJS（.cjs），因为 package.json 是 type: module，
 * 而 Electron 主进程对 CJS 支持最稳，且无需编译。
 */
const { app, BrowserWindow, dialog, Menu, nativeTheme } = require("electron");
const { spawn, execSync } = require("node:child_process");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");

// 从 Finder 启动或启动终端已关闭时，stdout/stderr 可能已断开（EPIPE/EBADF），
// 日志写入失败不应终止主进程
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? "127.0.0.1";
const BASE_URL = `http://${HOST}:${PORT}`;
const PROJECT_ROOT = path.resolve(__dirname, "..", "..");
const SERVER_SCRIPT = path.join(PROJECT_ROOT, "src", "bun", "server.ts");
const IS_PACKAGED = app.isPackaged;
const SERVER_BIN_NAME = process.platform === "win32" ? "minerva-server.exe" : "minerva-server";
const PACKAGED_BACKEND_DIR = path.join(process.resourcesPath, "backend");
const PACKAGED_SERVER_BIN = path.join(PACKAGED_BACKEND_DIR, SERVER_BIN_NAME);
const READY_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 300;

let serverProcess = null; // 由本进程 spawn 的子进程；复用已有服务时为 null
let mainWindow = null;
let errorShown = false; // 避免同一启动流程弹两次错误框

/** 同一启动流程只弹一次错误框（spawn error 与就绪失败可能都会触发） */
function showErrorOnce(title, message) {
  if (errorShown) return;
  errorShown = true;
  dialog.showErrorBox(title, message);
}

/** 用 HTTP GET 探测服务是否就绪；返回 { ok, status } */
function probe(url, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      //  Drain 响应，避免 socket 挂起
      res.resume();
      resolve({ ok: res.statusCode === 200, status: res.statusCode });
    });
    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false, status: 0 });
    });
    req.on("error", () => resolve({ ok: false, status: 0 }));
  });
}

/**
 * 解析 bun 可执行文件路径（纯 Node，不调用 where/cmd.exe）。
 * Windows 下 spawn("bun.cmd", { shell: true }) 会拉起 cmd.exe，
 * 在受限环境（如安全沙箱）中会被拒绝（EACCES）；直接定位 bun.exe 可完全绕开 shell。
 */
function resolveBunCommand() {
  if (process.platform !== "win32") return { cmd: "bun", shell: false };
  const candidates = [];
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (dir) candidates.push(path.join(dir, "bun.exe"));
  }
  if (process.env.BUN_INSTALL) {
    candidates.push(path.join(process.env.BUN_INSTALL, "bin", "bun.exe"));
  }
  candidates.push(path.join(os.homedir(), ".bun", "bin", "bun.exe"));

  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return { cmd: candidate, shell: false };
    } catch {
      /* 不存在则继续找 */
    }
  }
  throw new Error(
    "未找到 bun.exe。请确认已安装 Bun，且 bun.exe 位于 PATH、BUN_INSTALL\\bin 或 ~/.bun/bin 中。",
  );
}

/**
 * 打包版把可写的运行时目录放在 userData：
 *   <userData>/dist、<userData>/node_modules 由安装包内 Resources/backend 同步（版本变化时覆盖），
 *   <userData>/data 放知识库、配置与模型（模型需用户手动放到 data/models/）。
 * 后端通过 APP_ROOT 指向该目录，避免写入只读的 .app 包内。
 */
function preparePackagedRoot() {
  const root = app.getPath("userData");
  const stampFile = path.join(root, ".backend-stamp");
  const stampPath = path.join(PACKAGED_BACKEND_DIR, ".build-stamp");
  const stamp = fs.existsSync(stampPath) ? fs.readFileSync(stampPath, "utf8") : "0";
  fs.mkdirSync(path.join(root, "data"), { recursive: true });

  let current = "";
  try {
    current = fs.readFileSync(stampFile, "utf8");
  } catch {
    /* 首次运行 */
  }
  if (current !== stamp) {
    for (const name of ["dist", "node_modules"]) {
      const src = path.join(PACKAGED_BACKEND_DIR, name);
      if (!fs.existsSync(src)) continue;
      const dest = path.join(root, name);
      fs.rmSync(dest, { recursive: true, force: true });
      fs.cpSync(src, dest, { recursive: true });
    }
    // 内置模型：覆盖同名文件但保留 userData 中用户自行放置的其他模型
    const modelsSrc = path.join(PACKAGED_BACKEND_DIR, "data", "models");
    if (fs.existsSync(modelsSrc)) {
      const modelsDest = path.join(root, "data", "models");
      fs.mkdirSync(modelsDest, { recursive: true });
      fs.cpSync(modelsSrc, modelsDest, { recursive: true, force: true });
    }
    fs.writeFileSync(stampFile, stamp);
  }
  return root;
}

/** 启动后端子进程（开发版 spawn Bun 源码，打包版 spawn 内置单文件后端） */
function spawnServer() {
  let cmd, args, shell, cwd, env;
  if (IS_PACKAGED) {
    if (!fs.existsSync(PACKAGED_SERVER_BIN)) {
      const err = new Error(`未找到内置后端：${PACKAGED_SERVER_BIN}`);
      showErrorOnce("后端启动失败", err.message);
      throw err;
    }
    const root = preparePackagedRoot();
    cmd = PACKAGED_SERVER_BIN;
    args = [];
    shell = false;
    cwd = root;
    env = { ...process.env, APP_ROOT: root, PORT: String(PORT), HOST };
    console.log(`[electron] 启动内置后端：${cmd}（APP_ROOT=${root}）`);
  } else {
    try {
      ({ cmd, shell } = resolveBunCommand());
    } catch (err) {
      showErrorOnce("后端启动失败", err.message);
      throw err;
    }
    args = [SERVER_SCRIPT];
    cwd = PROJECT_ROOT;
    env = { ...process.env, PORT: String(PORT), HOST };
    console.log(`[electron] 启动后端：${cmd} ${SERVER_SCRIPT}`);
  }
  const child = spawn(
    cmd,
    args,
    {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      shell, // 仅回退到 bun.cmd 时才需要 shell
      windowsHide: true,
    },
  );

  const forward = (stream, target) => {
    stream.on("data", (chunk) => {
      if (target.destroyed || !target.writable) return;
      try {
        target.write(`[rag-server] ${chunk}`);
      } catch {
        // 日志管道已关闭，忽略转发，不影响后端与窗口
      }
    });
    stream.on("error", () => {});
  };
  forward(child.stdout, process.stdout);
  forward(child.stderr, process.stderr);

  child.on("error", (err) => {
    console.error("[electron] 后端进程启动失败：", err);
    serverProcess = null;
    showErrorOnce("后端启动失败", `无法启动 Bun 后端，请确认已安装 Bun：\n${err.message}`);
  });

  child.on("exit", (code, signal) => {
    console.log(`[electron] 后端进程退出（code=${code}, signal=${signal}）`);
    serverProcess = null;
  });

  serverProcess = child;
  return child;
}

/** 等待后端就绪：轮询 /api/stats（新旧后端均可用，省略 kb 时回退默认库）；超时或子进程提前退出则失败 */
async function waitUntilReady(child) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child && (child.exitCode !== null || child.signalCode !== null)) {
      throw new Error(`后端进程提前退出（code=${child.exitCode}, signal=${child.signalCode}）`);
    }
    const { ok } = await probe(`${BASE_URL}/api/stats`, 1000);
    if (ok) return true;
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
  throw new Error(`后端在 ${READY_TIMEOUT_MS / 1000}s 内未就绪（${BASE_URL}）`);
}

/** 彻底终止后端子进程（Windows 下用 taskkill /T /F 连同子进程一起清理） */
function killServer() {
  const child = serverProcess;
  if (!child || child.exitCode !== null) return;
  console.log("[electron] 正在关闭后端进程…");
  if (process.platform === "win32") {
    try {
      execSync(`taskkill /PID ${child.pid} /T /F`, { windowsHide: true, stdio: "ignore" });
    } catch {
      try { child.kill("SIGKILL"); } catch { /* 已退出 */ }
    }
  } else {
    child.kill("SIGTERM");
  }
  serverProcess = null;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: "Minerva",
    // 深色覆盖标题栏：与侧边栏同色无缝衔接，彻底消除抬头与侧边栏之间的分界线；
    // Windows/Linux 由 titleBarOverlay 绘制最小化/最大化/关闭按钮；macOS 保留原生红黄绿按钮，
    // 开启 Window Controls Overlay 以向渲染层暴露 env(titlebar-area-x) 安全区，避免抬头文字与按钮重叠
    titleBarStyle: "hidden",
    titleBarOverlay:
      process.platform === "darwin"
        ? true
        : {
            color: "#202020",
            symbolColor: "#e5e7eb",
            // 比 32px 深色抬头略矮，避免 Windows 原生覆盖层底边在右侧窗口按钮下方多出 1px 黑边
            height: 30,
          },
    backgroundColor: "#202020",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  mainWindow.loadURL(BASE_URL);

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

async function bootstrap() {
  errorShown = false; // 每次启动流程独立计算错误弹窗
  // 1) 探测已有服务（例如用户已手动 bun run dev）
  const existing = await probe(`${BASE_URL}/api/stats`, 1000);
  if (existing.ok) {
    console.log(`[electron] 复用已有服务：${BASE_URL}`);
  } else {
    // 2) 启动后端并等待就绪
    const entry = IS_PACKAGED ? PACKAGED_SERVER_BIN : SERVER_SCRIPT;
    if (!fs.existsSync(entry)) {
      dialog.showErrorBox("找不到后端", `未找到后端入口：\n${entry}`);
      app.quit();
      return;
    }
    const child = spawnServer();
    try {
      await waitUntilReady(child);
      console.log(`[electron] 后端已就绪：${BASE_URL}`);
    } catch (err) {
      console.error("[electron] 后端就绪失败：", err);
      killServer();
      showErrorOnce("后端启动失败", `${err.message}\n\n请检查 3000 端口是否被占用，或手动运行 bun run dev 后重试。`);
      app.quit();
      return;
    }
  }

  createWindow();
}

// 单实例锁：避免多开时争抢 3000 端口（第二个实例直接聚焦已有窗口）
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    nativeTheme.themeSource = "dark"; // 系统主题深色，与深色标题栏覆盖层及侧边栏保持一致
    Menu.setApplicationMenu(null); // 仅去掉 File/Edit/View/Window 菜单栏，保留原生标题栏
    bootstrap();
  });

  app.on("before-quit", () => {
    killServer();
  });

  app.on("window-all-closed", () => {
    killServer();
    if (process.platform !== "darwin") app.quit();
  });

  app.on("activate", () => {
    // macOS 点击 Dock 重开：关闭窗口时后端可能已被杀，重新走 bootstrap 拉起
    if (BrowserWindow.getAllWindows().length === 0) bootstrap();
  });
}
