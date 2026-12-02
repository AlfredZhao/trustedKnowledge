import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Presentation } from "lucide-react";
import { MarkdownSlidesBoundary } from "./MarkdownSlidesBoundary";
import MarkdownOfficeButton from "./MarkdownOfficeButton";

import { openSlideWindow, preferInlineSlides, watchSlideSession, type SlideSnapshot } from "../utils/markdownSlidesSession";
import { registerMarkdownSlidesShortcut } from "../utils/markdownSlidesShortcut";

const MarkdownSlides = lazy(() => import("./MarkdownSlides"));

export function MarkdownSlidesButton({ markdown, getSourceLine, getShortcutScope, loadLatestMarkdown, onReturn, disabled = false }: {
  markdown: string;
  getSourceLine?: () => number;
  getShortcutScope?: () => HTMLElement | null;
  loadLatestMarkdown?: () => Promise<string>;
  onReturn?: () => void;
  disabled?: boolean;
}) {
  const [snapshot, setSnapshot] = useState<SlideSnapshot | null>(null);
  const [notice, setNotice] = useState("");
  const buttonRef = useRef<HTMLButtonElement>(null);
  const latestRef = useRef({ markdown, getSourceLine, loadLatestMarkdown });
  const windowSessionsRef = useRef(new Set<NonNullable<ReturnType<typeof openSlideWindow>>>());
  const openRef = useRef<() => void>(() => undefined);
  const shortcutScopeRef = useRef(getShortcutScope);
  const returnRef = useRef(onReturn);
  latestRef.current = { markdown, getSourceLine, loadLatestMarkdown };
  shortcutScopeRef.current = getShortcutScope;
  returnRef.current = onReturn;

  const latestSnapshot = (sourceLine?: number): SlideSnapshot => {
    const latest = latestRef.current;
    return {
      markdown: latest.markdown,
      sourceLine: sourceLine ?? latest.getSourceLine?.() ?? 0,
      title: latest.markdown.match(/^#{1,2}\s+(.+)$/m)?.[1]?.slice(0, 120) || "Markdown 幻灯片",
    };
  };

  const loadLatestSnapshot = async (sourceLine: number) => {
    const loader = latestRef.current.loadLatestMarkdown;
    if (!loader) return latestSnapshot(sourceLine);
    const latestMarkdown = await loader();
    return {
      markdown: latestMarkdown,
      sourceLine,
      title: latestMarkdown.match(/^#{1,2}\s+(.+)$/m)?.[1]?.slice(0, 120) || "Markdown 幻灯片",
    };
  };

  useEffect(() => {
    if (!snapshot) return;
    const root = document.getElementById("root");
    const wasInert = root?.inert;
    const overflow = document.body.style.overflow;
    if (root) root.inert = true;
    document.body.style.overflow = "hidden";
    const stopWatching = watchSlideSession(() => setSnapshot(null));
    return () => {
      stopWatching();
      if (root) root.inert = wasInert ?? false;
      document.body.style.overflow = overflow;
      buttonRef.current?.focus({ preventScroll: true });
      returnRef.current?.();
    };
  }, [snapshot]);

  useEffect(() => {
    windowSessionsRef.current.forEach(session => session.update(latestSnapshot(0)));
  }, [markdown]);

  const open = () => {
    const next = latestSnapshot();
    const session = preferInlineSlides() ? null : openSlideWindow(next, loadLatestSnapshot);
    if (session) { windowSessionsRef.current.add(session); return; }
    setNotice(preferInlineSlides() ? "" : "新标签页未能打开，已在当前页面放映。");
    setSnapshot(next);
  };
  openRef.current = open;

  useEffect(() => {
    const button = buttonRef.current;
    if (!button) return;
    return registerMarkdownSlidesShortcut({
      button,
      root: () => shortcutScopeRef.current?.() ?? button,
      disabled: () => button.disabled || !latestRef.current.markdown.trim(),
      open: () => openRef.current(),
    });
  }, []);

  return <>
    <span className="markdown-output-tools inline-flex max-w-full flex-wrap items-center gap-1.5">
    <button ref={buttonRef} className="markdown-tool-button" disabled={disabled || !markdown.trim()}
      title="幻灯片（⌘/Ctrl + Shift + Enter）：桌面新标签页放映，手机/PWA 在当前页放映；不保存或修改正文" type="button"
      onMouseDown={(event) => event.preventDefault()} onClick={open}>
      <Presentation size={15} /><span>幻灯片</span>
    </button>
    <MarkdownOfficeButton markdown={markdown} disabled={disabled} getSourceLine={getSourceLine} onReturn={onReturn} />
    </span>
    {snapshot && createPortal(
      <MarkdownSlidesBoundary onClose={() => setSnapshot(null)}>
      <Suspense fallback={<div className="slide-screen slide-status" role="dialog" aria-modal="true" aria-label="加载幻灯片"><p role="status">正在加载幻灯片…</p><button className="slide-control" type="button" autoFocus onClick={() => setSnapshot(null)}>返回编辑</button></div>}>
        <MarkdownSlides snapshot={snapshot} notice={notice} onClose={() => setSnapshot(null)}
          onRefresh={(sourceLine) => { void loadLatestSnapshot(sourceLine).then(next => {
            setNotice("已读取最新内容。");
            setSnapshot(current => ({ ...next, revision: (current?.revision ?? 0) + 1 }));
          }).catch(cause => setNotice(cause instanceof Error ? cause.message : "读取最新内容失败，请稍后重试。")); }} />
      </Suspense></MarkdownSlidesBoundary>, document.body,
    )}
  </>;
}
