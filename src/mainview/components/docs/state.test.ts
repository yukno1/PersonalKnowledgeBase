import { describe, expect, test } from "bun:test";
import {
  docsInteractionReducer as reduce,
  initialInteractionState as initial,
  type DocsInteractionState,
} from "./state";

describe("DocsPanel 交互状态机（行为锁定）", () => {
  test("初始状态：空闲、无弹窗、干净、侧栏展开", () => {
    expect(initial).toEqual({
      operation: "idle",
      dialog: { kind: "none" },
      dirty: false,
      sidebarOpen: true,
    });
  });

  test("dirty 与 clean 幂等切换", () => {
    const dirty = reduce(initial, { type: "markDirty" });
    expect(dirty.dirty).toBe(true);
    expect(reduce(dirty, { type: "markDirty" })).toEqual(dirty);
    const clean = reduce(dirty, { type: "markClean" });
    expect(clean.dirty).toBe(false);
    expect(reduce(clean, { type: "markClean" })).toEqual(clean);
  });

  test("operation 开始/结束对应既有 busy 布尔语义", () => {
    const working = reduce(initial, { type: "beginOperation" });
    expect(working.operation).toBe("working");
    expect(reduce(working, { type: "beginOperation" })).toEqual(working);
    expect(reduce(working, { type: "endOperation" }).operation).toBe("idle");
    expect(reduce(initial, { type: "endOperation" }).operation).toBe("idle");
  });

  test("侧栏折叠与展开", () => {
    const collapsed = reduce(initial, {
      type: "setSidebarOpen",
      open: false,
    });
    expect(collapsed.sidebarOpen).toBe(false);
    expect(
      reduce(collapsed, { type: "setSidebarOpen", open: true }).sidebarOpen,
    ).toBe(true);
  });

  test("干净状态请求导航不弹确认框", () => {
    expect(
      reduce(initial, { type: "requestNav", action: { type: "create" } }),
    ).toBe(initial);
    expect(
      reduce(initial, {
        type: "requestNav",
        action: { type: "select", name: "a.md" },
      }),
    ).toBe(initial);
  });

  test("未保存时请求导航弹出 unsavedNav 并携带目标动作", () => {
    const select = reduce(reduce(initial, { type: "markDirty" }), {
      type: "requestNav",
      action: { type: "select", name: "a.md" },
    });
    expect(select.dialog).toEqual({
      kind: "unsavedNav",
      action: { type: "select", name: "a.md" },
    });
    const create = reduce(reduce(initial, { type: "markDirty" }), {
      type: "requestNav",
      action: { type: "create" },
    });
    expect(create.dialog).toEqual({
      kind: "unsavedNav",
      action: { type: "create" },
    });
  });

  test("删除确认弹窗与导航确认弹窗互斥", () => {
    const dirty = reduce(initial, { type: "markDirty" });
    const nav = reduce(dirty, {
      type: "requestNav",
      action: { type: "create" },
    });
    const deleteDialog = reduce(nav, { type: "requestDelete" });
    expect(deleteDialog.dialog).toEqual({ kind: "delete" });
    const backToNav = reduce(deleteDialog, {
      type: "requestNav",
      action: { type: "select", name: "b.md" },
    });
    expect(backToNav.dialog).toEqual({
      kind: "unsavedNav",
      action: { type: "select", name: "b.md" },
    });
  });

  test("dismissDialog 关闭任一弹窗且无弹窗时为空操作", () => {
    const nav = reduce(reduce(initial, { type: "markDirty" }), {
      type: "requestNav",
      action: { type: "create" },
    });
    expect(reduce(nav, { type: "dismissDialog" }).dialog).toEqual({
      kind: "none",
    });
    const del = reduce(initial, { type: "requestDelete" });
    expect(reduce(del, { type: "dismissDialog" }).dialog).toEqual({
      kind: "none",
    });
    expect(reduce(initial, { type: "dismissDialog" })).toBe(initial);
  });

  test("异步操作与弹窗正交，结束操作不会关闭弹窗", () => {
    const state: DocsInteractionState = reduce(
      reduce(reduce(initial, { type: "markDirty" }), {
        type: "beginOperation",
      }),
      { type: "requestNav", action: { type: "select", name: "c.md" } },
    );
    expect(state.operation).toBe("working");
    expect(state.dialog.kind).toBe("unsavedNav");
    const ended = reduce(state, { type: "endOperation" });
    expect(ended.operation).toBe("idle");
    expect(ended.dialog).toEqual(state.dialog);
    const dismissed = reduce(state, { type: "dismissDialog" });
    expect(dismissed.dialog).toEqual({ kind: "none" });
    expect(dismissed.operation).toBe("working");
    expect(dismissed.dirty).toBe(true);
  });

  test("迁移不修改原状态对象", () => {
    const original: DocsInteractionState = {
      ...initial,
      dirty: true,
      dialog: { kind: "unsavedNav", action: { type: "create" } },
    };
    const snapshot = structuredClone(original);
    reduce(original, { type: "beginOperation" });
    reduce(original, { type: "markClean" });
    reduce(original, { type: "setSidebarOpen", open: false });
    reduce(original, { type: "requestDelete" });
    reduce(original, { type: "dismissDialog" });
    expect(original).toEqual(snapshot);
  });
});
