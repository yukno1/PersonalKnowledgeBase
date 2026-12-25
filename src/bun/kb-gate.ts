/**
 * 知识库并发门控：普通请求共享执行，知识库重命名/删除与配置重建独占执行。
 *
 * 背景：服务端按名称缓存 { pipeline, docs }，二者持有旧目录的绝对路径。
 * 若重命名/删除与在途入库/写盘并发，请求可能向已消失的旧目录写入，
 * 造成 500、内容丢失或 resurrect 出「幽灵知识库」。
 * 独占操作须等待此前所有共享租约释放，期间阻塞新租约，从根本上消除竞态。
 */
export interface GateLease {
  /** 释放共享租约，可重复调用 */
  release(): void;
}

export interface KbGate {
  /** 获取共享租约：可与其它共享租约并发，但会等待独占操作结束 */
  acquire(): Promise<GateLease>;
  /** 独占执行：排空在途共享租约，执行期间阻断新租约 */
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
}

export function createKbGate(): KbGate {
  let active = 0;
  let exclusivePending = 0; // 已排队或正在执行的独占操作数
  let waiters: Array<() => void> = [];
  let exclusiveTail: Promise<void> = Promise.resolve();

  function wake(): void {
    if (active > 0) return;
    const pending = waiters;
    waiters = [];
    for (const resolve of pending) resolve();
  }

  async function acquire(): Promise<GateLease> {
    while (exclusivePending > 0) {
      await new Promise<void>((resolve) => waiters.push(resolve));
    }
    active += 1;
    let released = false;
    return {
      release() {
        if (released) return;
        released = true;
        active -= 1;
        wake();
      },
    };
  }

  async function runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    // 同步占位：独占操作一入队就阻断新共享租约，避免 await prev 期间被插队
    exclusivePending += 1;
    const prev = exclusiveTail;
    let releaseTail!: () => void;
    exclusiveTail = new Promise<void>((resolve) => {
      releaseTail = resolve;
    });
    try {
      await prev;
      // exclusivePending > 0 期间不会再有新共享租约产生，active 归零即在途排空
      if (active > 0) {
        await new Promise<void>((resolve) => waiters.push(resolve));
      }
      return await fn();
    } finally {
      exclusivePending -= 1;
      releaseTail();
      wake();
    }
  }

  return { acquire, runExclusive };
}
