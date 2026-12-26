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

  test("删除与重命名弹窗互斥，并可通过 dismissDialog 关闭", () => {
    const deleteDialog = reduce(initial, {
      type: "requestDelete",
      name: "笔记/a.md",
      title: "a",
    });
    expect(deleteDialog.dialog).toEqual({
      kind: "delete",
      name: "笔记/a.md",
      title: "a",
    });
    const renameDialog = reduce(deleteDialog, {
      type: "requestRename",
      name: "笔记/b.md",
      title: "b",
    });
    expect(renameDialog.dialog).toEqual({
      kind: "rename",
      name: "笔记/b.md",
      title: "b",
    });
    expect(reduce(renameDialog, { type: "dismissDialog" }).dialog).toEqual({
      kind: "none",
    });
    expect(reduce(initial, { type: "dismissDialog" })).toBe(initial);
  });

  test("异步操作与弹窗正交，结束操作不会关闭弹窗", () => {
    const state = reduce(reduce(initial, { type: "markDirty" }), {
      type: "beginOperation",
    });
    const withDialog = reduce(state, {
      type: "requestDelete",
      name: "笔记/a.md",
      title: "a",
    });
    expect(withDialog.operation).toBe("working");
    expect(withDialog.dialog.kind).toBe("delete");
    const ended = reduce(withDialog, { type: "endOperation" });
    expect(ended.operation).toBe("idle");
    expect(ended.dialog).toEqual(withDialog.dialog);
    const dismissed = reduce(withDialog, { type: "dismissDialog" });
    expect(dismissed.dialog).toEqual({ kind: "none" });
    expect(dismissed.operation).toBe("working");
    expect(dismissed.dirty).toBe(true);
  });

  test("迁移不修改原状态对象", () => {
    const original: DocsInteractionState = {
      ...initial,
      dirty: true,
      dialog: { kind: "delete", name: "笔记/a.md", title: "a" },
    };
    const snapshot = structuredClone(original);
    reduce(original, { type: "beginOperation" });
    reduce(original, { type: "markClean" });
    reduce(original, { type: "setSidebarOpen", open: false });
    reduce(original, { type: "dismissDialog" });
    expect(original).toEqual(snapshot);
  });
});
