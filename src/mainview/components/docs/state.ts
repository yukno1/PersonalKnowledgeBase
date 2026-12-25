/** 互斥的确认弹窗：无弹窗 / 删除确认 */
export type DocsDialog = { kind: "none" } | { kind: "delete" };

/** 异步操作状态 */
export type DocsOperation = "idle" | "working";

/**
 * 面板交互状态机：以单一状态对象收拢 dirty / busy / sidebarOpen / 弹窗。
 * 编辑修改在焦点离开时自动保存，不再需要「放弃修改」确认弹窗。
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
    case "requestDelete":
      return { ...state, dialog: { kind: "delete" } };
    case "dismissDialog":
      return state.dialog.kind === "none"
        ? state
        : { ...state, dialog: { kind: "none" } };
  }
}
