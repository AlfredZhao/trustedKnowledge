import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { MarkdownLayoutPicker } from "../src/components/MarkdownLayoutPicker";
import { MarkdownSlidesButton } from "../src/components/MarkdownSlidesButton";
import { MarkdownPreview } from "../src/components/MarkdownPreview";
import { markdownToHtml } from "../src/utils/markdown";
import { paginateMarkdownSlides, prepareMarkdownSlides } from "../src/utils/markdownSlides";
import { officeMediaPath, prepareOfficeSource } from "../src/utils/officeSource";
import { registerMarkdownSaveShortcut, registerMarkdownToggleShortcut } from "../src/utils/markdownSlidesShortcut";
import "katex/dist/katex.min.css";
import "../src/styles.css";

Object.assign(window, { slidesTest: { markdownToHtml, paginateMarkdownSlides, prepareMarkdownSlides } });
Object.assign(window, { officeTest: { officeMediaPath, prepareOfficeSource } });

function Fixture() {
  const [markdown, setMarkdown] = useState("# 未保存草稿\n\n正文。");
  const [preview, setPreview] = useState(false);
  const [previewSourceLine, setPreviewSourceLine] = useState<number | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const viewport = useRef({ start: 0, end: 0, scroll: 0 });
  const shortcutRoot = useRef<HTMLDivElement>(null);
  const [savedCount, setSavedCount] = useState(0);
  const [savedMarkdown, setSavedMarkdown] = useState("");
  const [shortcutView, setShortcutView] = useState<"edit" | "preview">("edit");
  const saveStateRef = useRef(markdown); saveStateRef.current = markdown;
  const shortcutViewRef = useRef(shortcutView); shortcutViewRef.current = shortcutView;
  useEffect(() => {
    const stopSave = registerMarkdownSaveShortcut({ root: () => shortcutRoot.current, disabled: () => false, save: () => { setSavedCount(value => value + 1); setSavedMarkdown(saveStateRef.current); } });
    const stopToggle = registerMarkdownToggleShortcut({ root: () => shortcutRoot.current, disabled: () => false, toggle: () => setShortcutView(shortcutViewRef.current === "edit" ? "preview" : "edit") });
    return () => { stopSave(); stopToggle(); };
  }, []);
  return <div ref={shortcutRoot} style={{ padding: 24 }}>
    <h1>公共编辑器放映测试</h1>
    <input aria-label="页面筛选" style={{ color: "black" }} />
    <output data-testid="shortcut-state">保存 {savedCount} · {shortcutView} · {savedMarkdown}</output>
    <textarea ref={ref} aria-label="测试正文" value={markdown} onChange={(event) => setMarkdown(event.target.value)} style={{ width: "100%", height: 200, color: "black" }} />
    {location.search.includes("layoutPicker") && <MarkdownLayoutPicker editor={ref} onInsert={(text, a, b) => {
      const field = ref.current!;
      const start = field.selectionStart;
      setMarkdown(markdown.slice(0, start) + text + markdown.slice(field.selectionEnd));
      requestAnimationFrame(() => { field.focus(); field.setSelectionRange(start + a, start + b); });
    }} />}
    <MarkdownSlidesButton markdown={markdown} loadLatestMarkdown={async () => (window as any).latestSlideMarkdown ?? markdown} getSourceLine={() => {
      const textarea = ref.current!;
      viewport.current = { start: textarea.selectionStart, end: textarea.selectionEnd, scroll: textarea.scrollTop };
      return markdown.slice(0, textarea.selectionStart).split("\n").length - 1;
    }} onReturn={() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(viewport.current.start, viewport.current.end);
      if (ref.current) ref.current.scrollTop = viewport.current.scroll;
    }} />
    <button type="button" onClick={() => { setPreviewSourceLine(null); setPreview(!preview); }}>普通预览</button>
    <button type="button" onClick={() => {
      const textarea = ref.current!;
      setPreviewSourceLine(markdown.slice(0, textarea.selectionStart).split("\n").length - 1);
      setPreview(true);
    }}>光标预览</button>
    {preview && <div style={{ display: "none" }}><MarkdownPreview markdown={markdown} sourceLine={previewSourceLine} /></div>}
    <div data-testid="preview-scroll" style={{ maxHeight: 280, overflowY: "auto" }}>
      {preview && <MarkdownPreview markdown={markdown} sourceLine={previewSourceLine} showSlides />}
    </div>
  </div>;
}
createRoot(document.getElementById("root")!).render(<React.StrictMode><Fixture /></React.StrictMode>);
