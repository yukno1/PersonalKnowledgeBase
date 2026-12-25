/**
 * 服务端知识库并发门控测试：验证独占操作排空在途请求并阻塞后续请求，
 * 同时以故障注入自查确认「绕开门控」时测试断言确实会复现竞态。
 */
import { describe, expect, test } from "bun:test";
import { createKbGate } from "../../kb-gate";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("知识库并发门控", () => {
  test("多个共享租约可并发持有", async () => {
    const gate = createKbGate();
    const first = await gate.acquire();
    const second = await gate.acquire();
    let secondFinished = false;
    const releaseSecond = deferred();
    const secondTask = releaseSecond.promise.then(() => {
      secondFinished = true;
      second.release();
    });
    first.release();
    releaseSecond.resolve();
    await secondTask;
    expect(secondFinished).toBe(true);
  });

  test("独占操作等待在途共享请求排空，并阻塞后续共享请求", async () => {
    const gate = createKbGate();
    const log: string[] = [];
    const sharedDone = deferred();
    const releaseShared = deferred();

    const lease = await gate.acquire();
    const shared = releaseShared.promise.then(() => {
      log.push("shared-end");
      lease.release();
      sharedDone.resolve();
    });

    const exclusive = gate.runExclusive(async () => {
      log.push("exclusive-start");
      await Promise.resolve();
      log.push("exclusive-end");
    });

    const late = gate.acquire().then((lateLease) => {
      log.push("late-start");
      lateLease.release();
    });

    // 在途共享未结束前，独占与后续共享都不能开始
    await Promise.resolve();
    expect(log).toEqual([]);

    releaseShared.resolve();
    await sharedDone.promise;
    await exclusive;
    await late;
    expect(log).toEqual(["shared-end", "exclusive-start", "exclusive-end", "late-start"]);
  });

  test("故障注入自查：绕开门控会在写盘中途变更目录，门控可拦截", async () => {
    const gate = createKbGate();

    async function simulate(useGate: boolean): Promise<string[]> {
      const events: string[] = [];
      const disk = deferred();
      const write = async () => {
        const lease = useGate ? await gate.acquire() : null;
        events.push("write-start");
        await disk.promise;
        events.push("write-end");
        lease?.release();
      };
      const rename = async () => {
        if (useGate) {
          await gate.runExclusive(async () => {
            events.push("rename");
          });
        } else {
          events.push("rename");
        }
      };
      const w = write();
      const r = rename();
      disk.resolve();
      await Promise.all([w, r]);
      return events;
    }

    // 绕开门控：目录变更插在写盘中间，复现幽灵目录/ENOENT 竞态
    expect(await simulate(false)).toEqual(["write-start", "rename", "write-end"]);
    // 启用门控：写盘结束后才变更目录
    expect(await simulate(true)).toEqual(["write-start", "write-end", "rename"]);
  });
});
