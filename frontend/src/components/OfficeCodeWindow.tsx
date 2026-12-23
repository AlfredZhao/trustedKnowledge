import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Copy, Maximize, X } from "lucide-react";
import { copyText } from "../utils/appUtils";
import { detectCodeLanguage, highlightCode } from "../utils/codeHighlight";
import type { OfficeBlock } from "../utils/officeTypes";

export type CodePositions = Map<string, { line: number; column: number; size: number }>;

interface Props {
  block: OfficeBlock;
  positions: CodePositions;
  style?: CSSProperties;
  name?: string;
}

/** Scroll in source-line units: changing the font or the 16:9 canvas scale must not change the anchor. */
export default function OfficeCodeWindow({ block, positions, style, name }: Props) {
  const text = block.text || "";
  const code = useMemo(() => {
    const language = block.language || detectCodeLanguage(text);
    const count = text.split("\n").length;
    return {
      label: language.toUpperCase() || "CODE",
      html: highlightCode(text, language),
      count,
      numbers: Array.from({ length: count }, (_, i) => i + 1).join("\n"),
    };
  }, [text, block.language]);
  const view = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const expand = useRef<HTMLButtonElement>(null);
  const [focused, setFocused] = useState(false);
  const [zoom, setZoom] = useState(positions.get(block.id)?.size ?? 20);
  const [copied, setCopied] = useState("");
  const [range, setRange] = useState("");
  const size = focused ? zoom : 16;
  const lineHeight = Math.round(size * 1.4);
  const measure = () => {
    const node = view.current;
    if (!node) return;
    const first = Math.floor(node.scrollTop / lineHeight) + 1;
    const last = Math.min(code.count, Math.ceil((node.scrollTop + node.clientHeight) / lineHeight));
    setRange(`第 ${first}–${last} 行 / 共 ${code.count} 行`);
  };
  useLayoutEffect(() => {
    const node = view.current!;
    if (focused) {
      if (!dialog.current!.open) dialog.current!.showModal();
      node.focus({ preventScroll: true });
    }
    const saved = positions.get(block.id);
    node.scrollTop = (saved?.line ?? 0) * lineHeight;
    node.scrollLeft = (saved?.column ?? 0) * size;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, [focused, size, block.id, positions]);
  const close = () => {
    dialog.current?.close();
    setFocused(false);
    requestAnimationFrame(() => expand.current?.focus({ preventScroll: true }));
  };
  const keyDown = (event: KeyboardEvent) => {
    if (focused && event.key === "Escape") {
      event.preventDefault(); event.stopPropagation(); close();
    } else if (event.key !== "Escape" && event.key !== "Tab") {
      event.stopPropagation();
    }
  };
  const copy = async () => {
    // Outside a native modal the document is inert, including fallback textareas.
    try { await copyText(text, dialog.current ?? document.body); setCopied("已复制"); }
    catch { setCopied("复制失败"); }
  };
  const content = <section className="office-code" data-office-object={name} style={focused ? undefined : style}
    onKeyDown={keyDown} onPointerDown={e => e.stopPropagation()} onPointerMove={e => e.stopPropagation()}
    onWheel={e => e.stopPropagation()}>
    <header>
      <strong>{code.label}</strong>
      {focused && <>
        <button type="button" aria-label="减小代码字号" disabled={zoom <= 12} onClick={() => setZoom(zoom - 2)}>A−</button>
        <span>{zoom}px</span>
        <button type="button" aria-label="增大代码字号" disabled={zoom >= 36} onClick={() => setZoom(zoom + 2)}>A+</button>
      </>}
      <button type="button" aria-label="复制完整代码" onClick={() => void copy()}><Copy size={15} /><span aria-live="polite">{copied || "复制"}</span></button>
      {focused
        ? <button type="button" aria-label="关闭代码专注模式" onClick={close}><X size={18} /></button>
        : <button type="button" ref={expand} aria-label="放大代码" onClick={() => setFocused(true)}><Maximize size={15} />放大</button>}
    </header>
    <div className="office-code-scroll" role="region" aria-label="代码滚动区" tabIndex={0} ref={view}
      style={{ fontSize: size, lineHeight: `${lineHeight}px` }}
      onScroll={e => {
        const node = e.currentTarget;
        positions.set(block.id, { line: node.scrollTop / lineHeight, column: node.scrollLeft / size, size: zoom });
        measure();
      }}>
      <pre className="office-code-numbers" aria-hidden="true">{code.numbers}</pre>
      <pre>{code.html === null ? <code>{text}</code> : <code dangerouslySetInnerHTML={{ __html: code.html }} />}</pre>
    </div>
    <footer><span>{range}</span><span>完整源码见 PPT 备注</span></footer>
  </section>;
  return focused
    ? <dialog className="office-code-dialog" data-office-panel aria-label="代码专注模式" ref={dialog}
        onCancel={event => { event.preventDefault(); close(); }}>{content}</dialog>
    : content;
}
