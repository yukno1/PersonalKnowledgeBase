import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * 轻量 Markdown 编辑/预览组件：左侧源码 textarea，右侧实时渲染。
 * 独立成组件，后续若升级为 CodeMirror / Milkdown 只需替换此文件。
 */
export default function MarkdownEditor({
  content,
  onChange,
  onSave,
}: {
  content: string;
  onChange: (value: string) => void;
  onSave?: () => void;
}) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 flex-1 min-h-0">
      <textarea
        value={content}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            onSave?.();
          }
        }}
        spellCheck={false}
        placeholder="在此编辑 Markdown 正文…（Ctrl+S 保存）"
        className="w-full h-full min-h-[360px] resize-none border border-slate-300 rounded-lg px-4 py-3 font-mono text-[13px] leading-relaxed text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-400"
      />
      <div className="h-full min-h-[360px] overflow-auto border border-slate-200 rounded-lg px-5 py-3 bg-slate-50/50">
        <div className="md-preview">
          <Markdown
            remarkPlugins={[remarkGfm]}
            components={{
              a: ({ href, children }) => (
                <a href={href} target="_blank" rel="noreferrer noopener" className="text-indigo-600 hover:underline">
                  {children}
                </a>
              ),
            }}
          >
            {content}
          </Markdown>
        </div>
      </div>
    </div>
  );
}
