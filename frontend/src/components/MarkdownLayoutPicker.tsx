import type { RefObject } from "react";
import { detectCodeLanguage } from "../utils/codeHighlight";

interface Props {
  editor: RefObject<HTMLTextAreaElement | null>;
  disabled?: boolean;
  onInsert: (markdown: string, start: number, end: number) => void;
}

const fence = "```";

export function MarkdownLayoutPicker({ editor, disabled, onInsert }: Props) {
  function insert(preset: string) {
    const field = editor.current;
    if (!field || !preset) return;
    const { value, selectionStart: start, selectionEnd: end } = field;
    const selected = value.slice(start, end);
    const before = start && value[start - 1] !== "\n" ? "\n\n" : "";
    const after = end < value.length && value[end] !== "\n" ? "\n\n" : "";
    if (preset === "page") {
      const prefix = before + "<!-- page -->\n\n";
      const content = selected || "单页内容";
      onInsert(prefix + content + "\n\n<!-- endpage -->" + after, prefix.length, prefix.length + content.length);
      return;
    }
    const code = preset === "compare" || preset === "result";
    const ratio = preset === "result" ? "55/45" : code ? "50/50" : preset;
    const open = ratio === "50/50" ? "<!-- columns -->" : `<!-- columns: ${ratio} -->`;
    const leftPlaceholder = code ? "左侧代码" : "左栏内容";
    const rightPlaceholder = preset === "result" ? "在此粘贴执行截图" : code ? "右侧代码" : "右栏内容";
    let left = selected || leftPlaceholder;
    let right = rightPlaceholder;
    if (code) {
      // Keep an already fenced selection (including its original language) intact.
      if (!/^`{3}/m.test(left)) {
        const language = selected ? detectCodeLanguage(selected) : "";
        left = [fence + language, left, fence].join("\n");
      }
      if (preset === "compare") right = [fence, right, fence].join("\n");
    }
    const markdown = before + [open, left, "<!-- column -->", right, "<!-- endcolumns -->"].join("\n\n") + after;
    const target = selected ? rightPlaceholder : leftPlaceholder;
    const offset = selected ? markdown.lastIndexOf(target) : markdown.indexOf(target);
    onInsert(markdown, offset, offset + target.length);
  }

  return <select className="markdown-tool-button w-[7em] max-w-full" aria-label="插入布局"
    title="插入 AIBS 单页或双栏布局" disabled={disabled} value=""
    onChange={event => insert(event.currentTarget.value)}>
    <option value="" disabled>插入布局</option>
    <option value="page">单页布局（禁止自动拆页）</option>
    <option value="50/50">左右等宽（50/50）</option>
    <option value="60/40">左宽右窄（60/40）</option>
    <option value="40/60">左窄右宽（40/60）</option>
    <option value="result">代码 + 执行截图</option>
    <option value="compare">双代码对比</option>
  </select>;
}
