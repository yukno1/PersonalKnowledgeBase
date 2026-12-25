/** 未保存修改被拦截时等待确认的后续导航 */
export type PendingNav = { type: "select"; name: string } | { type: "create" };

/** 互斥的确认弹窗：无弹窗 / 未保存切换确认 / 删除确认 */
export type DocsDialog =
  | { kind: "none" }
  | { kind: "unsavedNav"; action: PendingNav }
  | { kind: "delete" };

/** 异步操作状态 */
export type DocsOperation = "idle" | "working";

/**
 * 面板交互状态机：以单一状态对象收拢 dirty / busy / sidebarOpen / 弹窗。
 * operation 与 dialog 可并存（保留异步期间点击侧栏触发未保存确认的既有行为），
 * 两个弹窗通过 dialog 判别联合保证互斥。
 */
export type DocsInteractionState = {
  operation: DocsOperation;
  dialog: DocsDialog;
  dirty: boolean;
  sidebarOpen: boolean;
};

/** 显式声明的允许迁移 */
export type DocsInteractionAction =
  | { type: "beginOperation" }
  | { type: "endOperation" }
  | { type: "markDirty" }
  | { type: "markClean" }
  | { type: "setSidebarOpen"; open: boolean }
  | { type: "requestNav"; action: PendingNav }
  | { type: "requestDelete" }
  | { type: "dismissDialog" };

export const initialInteractionState: DocsInteractionState = {
  operation: "idle",
  dialog: { kind: "none" },
  dirty: false,
  sidebarOpen: true,
};

export function docsInteractionReducer(
  state: DocsInteractionState,
  action: DocsInteractionAction,
): DocsInteractionState {
  switch (action.type) {
    case "beginOperation":
      return { ...state, operation: "working" };
    case "endOperation":
      return { ...state, operation: "idle" };
    case "markDirty":
      return { ...state, dirty: true };
    case "markClean":
      return { ...state, dirty: false };
    case "setSidebarOpen":
      return { ...state, sidebarOpen: action.open };
    case "requestNav":
      return state.dirty
        ? { ...state, dialog: { kind: "unsavedNav", action: action.action } }
        : state;
    case "requestDelete":
      return { ...state, dialog: { kind: "delete" } };
    case "dismissDialog":
      return state.dialog.kind === "none"
        ? state
        : { ...state, dialog: { kind: "none" } };
  }
}
