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
const { app, BrowserWindow, dialog, Menu } = require("electron");
const { spawn, execSync } = require("node:child_process");
const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? "127.0.0.1";
const BASE_URL = `http://${HOST}:${PORT}`;
const PROJECT_ROOT = path.resolve(__dirname, "..", "..");
const SERVER_SCRIPT = path.join(PROJECT_ROOT, "src", "bun", "server.ts");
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

/** 解析 bun 可执行命令：Windows 优先取绝对路径 bun.exe（免 shell），否则回退 bun.cmd（需 shell） */
function resolveBunCommand() {
  if (process.platform !== "win32") return { cmd: "bun", shell: false };
  // 优先用 where bun 解析到的绝对路径（通常是 bun.exe，可直接 spawn）
  try {
    const found = execSync("where bun", { encoding: "utf8", windowsHide: true }).trim().split(/\r?\n/)[0];
    if (found && fs.existsSync(found) && /\.exe$/i.test(found)) {
      return { cmd: found, shell: false };
    }
  } catch {
    /* 忽略，回退到 bun.cmd */
  }
  return { cmd: "bun.cmd", shell: true };
}

/** 启动 Bun 后端子进程 */
function spawnServer() {
  const { cmd, shell } = resolveBunCommand();
  console.log(`[electron] 启动后端：${cmd} ${SERVER_SCRIPT}`);
  const child = spawn(
    cmd,
    [SERVER_SCRIPT],
    {
      cwd: PROJECT_ROOT,
      env: { ...process.env, PORT: String(PORT), HOST },
      stdio: ["ignore", "pipe", "pipe"],
      shell, // 仅回退到 bun.cmd 时才需要 shell
      windowsHide: true,
    },
  );

  child.stdout.on("data", (chunk) => process.stdout.write(`[rag-server] ${chunk}`));
  child.stderr.on("data", (chunk) => process.stderr.write(`[rag-server] ${chunk}`));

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

/** 等待后端就绪：轮询 /api/stats；超时或子进程提前退出则失败 */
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
    title: "RAG 学习工作台",
    // 保留原生标题栏：最小化/最大化/关闭按钮由系统标题栏提供，无需自定义 IPC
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
    if (!fs.existsSync(SERVER_SCRIPT)) {
      dialog.showErrorBox("找不到后端", `未找到后端入口：\n${SERVER_SCRIPT}`);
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
