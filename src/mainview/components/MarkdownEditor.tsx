import { isValidElement, type ReactNode, type RefObject } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Textarea } from "@/mainview/components/ui/textarea";

export type MarkdownViewMode = "edit" | "preview";

/** 从 react-markdown 传入 pre 的子节点中取出纯代码与语言标记 */
function extractCode(node: ReactNode): { code: string; lang: string } {
  if (typeof node === "string" || typeof node === "number") {
    return { code: String(node), lang: "" };
  }
  if (Array.isArray(node)) {
    const parts = node.map(extractCode);
    return {
      code: parts.map((p) => p.code).join(""),
      lang: parts.find((p) => p.lang)?.lang ?? "",
    };
  }
  if (isValidElement<{ className?: string; children?: ReactNode }>(node)) {
    const inner = extractCode(node.props.children);
    const lang =
      /language-([\w-]+)/.exec(node.props.className ?? "")?.[1] ?? inner.lang;
    return { code: inner.code, lang };
  }
  return { code: "", lang: "" };
}

/**
 * 轻量 Markdown 编辑/预览组件：按 mode 在源码编辑与阅读视图间切换。
 * 独立成组件，后续若升级为 CodeMirror / Milkdown 只需替换此文件。
 */
export default function MarkdownEditor({
  content,
  onChange,
  onBlur,
  onSave,
  onSelectionChange,
  textareaRef,
  mode,
}: {
  content: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  onSave?: () => void;
  onSelectionChange?: (start: number, end: number) => void;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  mode: MarkdownViewMode;
}) {
  if (mode === "edit") {
    return (
      <Textarea
        ref={textareaRef}
        value={content}
        onChange={(e) => {
          onChange(e.target.value);
          onSelectionChange?.(
            e.currentTarget.selectionStart,
            e.currentTarget.selectionEnd,
          );
        }}
        onSelect={(e) =>
          onSelectionChange?.(
            e.currentTarget.selectionStart,
            e.currentTarget.selectionEnd,
          )
        }
        onBlur={onBlur}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            onSave?.();
          }
        }}
        spellCheck={false}
        placeholder="在此编辑 Markdown 正文…（切换焦点自动保存，Ctrl+S 立即保存）"
        className="min-h-[420px] resize-none border-0 p-0 shadow-none font-mono text-sm leading-relaxed focus-visible:border-0 focus-visible:ring-0"
      />
    );
  }

  return (
    <div className="md-preview">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer noopener"
              className="text-primary hover:underline"
            >
              {children}
            </a>
          ),
          pre: ({ children }) => {
            const { code, lang } = extractCode(children);
            const lines = code.replace(/\n$/, "").split("\n");
            const occurrences = new Map<string, number>();
            const numberedLines = lines.map((line, i) => {
              const occurrence = occurrences.get(line) ?? 0;
              occurrences.set(line, occurrence + 1);
              return {
                key: `${occurrence}:${line}`,
                no: i + 1,
                text: line || " ",
              };
            });
            return (
              <div className="md-code-block">
                <div className="md-code-lang">{lang || "Plain Text"}</div>
                <pre>
                  {numberedLines.map(({ key, no, text }) => (
                    <span key={key} className="md-code-line">
                      <span className="md-code-no">{no}</span>
                      <span className="md-code-text">{text}</span>
                    </span>
                  ))}
                </pre>
              </div>
            );
          },
        }}
      >
        {content}
      </Markdown>
    </div>
  );
}
