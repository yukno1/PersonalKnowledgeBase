/** 互斥的弹窗：无弹窗 / 删除确认 / 重命名 */
export type DocsDialog =
  | { kind: "none" }
  | { kind: "delete"; name: string; title: string }
  | { kind: "rename"; name: string; title: string };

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
  | { type: "requestDelete"; name: string; title: string }
  | { type: "requestRename"; name: string; title: string }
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
      return {
        ...state,
        dialog: { kind: "delete", name: action.name, title: action.title },
      };
    case "requestRename":
      return {
        ...state,
        dialog: { kind: "rename", name: action.name, title: action.title },
      };
    case "dismissDialog":
      return state.dialog.kind === "none"
        ? state
        : { ...state, dialog: { kind: "none" } };
  }
}
