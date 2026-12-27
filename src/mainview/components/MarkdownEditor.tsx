import {
  isValidElement,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Textarea } from "@/mainview/components/ui/textarea";
import { cn } from "@/mainview/lib/utils";
import {
  activeLineRange,
  EMPTY_LINE_NODE,
  type PreviewToken,
  previewLines,
} from "./docs/livePreview";

export type MarkdownViewMode = "edit" | "preview";

const LINE_HEIGHT_PX = 22.75; // text-sm (14px) × leading 1.625
const EDITOR_TYPE_CLASS =
  "font-mono text-sm leading-[22.75px] whitespace-pre-wrap break-words";

function tokenClass(token: PreviewToken, active: boolean): string {
  const s = token.style;
  return cn(
    s.bold && "font-semibold",
    s.italic && "italic",
    s.code && "bg-muted/70",
    s.link && "text-primary underline underline-offset-2",
    s.heading !== undefined &&
      (s.heading <= 2 ? "font-bold" : "font-semibold"),
    // 非活动行按预览效果放大标题，行高仍固定以与 textarea 对齐
    !active &&
      s.heading !== undefined &&
      (s.heading <= 2 ? "text-[18px]" : "text-[16px]"),
    // 语法字符弱化显示（仅活动行渲染）
    token.syntax && "text-muted-foreground/55",
  );
}

type KeyedToken = PreviewToken & { key: string };
type KeyedLine = { key: string; raw: string; tokens: KeyedToken[] };

/** 为预览 token 生成基于内容与出现次数的稳定 key，避免用数组下标 */
function keyedLines(content: string): KeyedLine[] {
  const lineCounts = new Map<string, number>();
  return previewLines(content).map((tokens) => {
    const lineText = tokens.map((t) => t.text).join("");
    const lineNo = lineCounts.get(lineText) ?? 0;
    lineCounts.set(lineText, lineNo + 1);
    const tokenCounts = new Map<string, number>();
    const keyedTokens = tokens.map((token) => {
      const base = `${token.text}:${token.syntax ? "syntax" : "text"}`;
      const occurrence = tokenCounts.get(base) ?? 0;
      tokenCounts.set(base, occurrence + 1);
      return { ...token, key: `${base}#${occurrence}` };
    });
    return { key: `${lineText}#${lineNo}`, raw: lineText, tokens: keyedTokens };
  });
}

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
  const liveLines = useMemo(
    () => (mode === "edit" ? keyedLines(content) : []),
    [content, mode],
  );
  const [activeRange, setActiveRange] = useState<[number, number] | null>(null);
  const [charsPerLine, setCharsPerLine] = useState(80);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLSpanElement>(null);

  // 测量等宽字符宽度，用于为可能折行的源码行预留与 textarea 一致的高度
  useLayoutEffect(() => {
    if (mode !== "edit") return;
    const mirror = mirrorRef.current;
    const probe = probeRef.current;
    if (!mirror || !probe) return;
    const measure = () => {
      const charWidth = probe.getBoundingClientRect().width / 100;
      if (charWidth > 0) {
        setCharsPerLine(
          Math.max(1, Math.floor((mirror.clientWidth - 1) / charWidth)),
        );
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(mirror);
    return () => observer.disconnect();
  }, [mode]);

  function syncActive(el: HTMLTextAreaElement, value = content) {
    setActiveRange(
      activeLineRange(value, el.selectionStart, el.selectionEnd),
    );
  }

  if (mode === "edit") {
    return (
      <div className="relative">
        {/*
         * Live Preview 镜像层：非活动行隐藏 #、* 等标记并渲染格式，
         * 光标所在的活动行显示源码标记，使光标/选区始终与 textarea 对齐。
         */}
        <div
          ref={mirrorRef}
          aria-hidden
          className={cn(
            "pointer-events-none select-none min-h-[420px] w-full",
            EDITOR_TYPE_CLASS,
          )}
        >
          <span
            ref={probeRef}
            className="invisible absolute whitespace-pre"
          >
            {"0".repeat(100)}
          </span>
          {liveLines.map((line, lineIndex) => {
            const isActive =
              activeRange !== null &&
              lineIndex >= activeRange[0] &&
              lineIndex < activeRange[1];
            const rows = Math.max(
              1,
              Math.ceil(line.raw.length / charsPerLine),
            );
            return (
              <div
                key={line.key}
                style={{ minHeight: rows * LINE_HEIGHT_PX }}
              >
                {line.tokens.length > 0
                  ? line.tokens.map((token) =>
                      token.syntax && !isActive ? null : (
                        <span
                          key={token.key}
                          className={tokenClass(token, isActive)}
                        >
                          {token.text}
                        </span>
                      ),
                    )
                  : EMPTY_LINE_NODE}
              </div>
            );
          })}
        </div>
        <Textarea
          ref={textareaRef}
          value={content}
          onChange={(e) => {
            const value = e.currentTarget.value;
            onChange(value);
            syncActive(e.currentTarget, value);
            onSelectionChange?.(
              e.currentTarget.selectionStart,
              e.currentTarget.selectionEnd,
            );
          }}
          onSelect={(e) => {
            syncActive(e.currentTarget);
            onSelectionChange?.(
              e.currentTarget.selectionStart,
              e.currentTarget.selectionEnd,
            );
          }}
          onClick={(e) => syncActive(e.currentTarget)}
          onKeyUp={(e) => syncActive(e.currentTarget)}
          onFocus={(e) => syncActive(e.currentTarget)}
          onBlur={() => {
            setActiveRange(null);
            onBlur?.();
          }}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
              e.preventDefault();
              onSave?.();
            }
          }}
          spellCheck={false}
          placeholder="在此编辑 Markdown 正文…（切换焦点自动保存，Ctrl+S 立即保存）"
          className={cn(
            "absolute inset-0 z-10 h-full w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-transparent caret-foreground shadow-none selection:bg-primary/25 [field-sizing:fixed] focus-visible:border-0 focus-visible:ring-0",
            EDITOR_TYPE_CLASS,
          )}
        />
      </div>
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
