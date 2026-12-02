import { API_KEY_STORAGE_KEY, AUTH_USER_STORAGE_KEY } from "../api/auth";

export interface SlideSnapshot {
  markdown: string;
  sourceLine: number;
  title: string;
  revision?: number;
}

export interface SlideSnapshotReceiver {
  dispose: () => void;
  refresh: (sourceLine: number) => boolean;
}

export type SlideSnapshotLoader = (sourceLine: number) => Promise<SlideSnapshot>;

export const SLIDES_QUERY_KEY = "markdown_slides";
const MESSAGE_TYPE = "trusted-knowledge:markdown-slides";

export function sessionIdentity() {
  try {
    return `${localStorage.getItem(API_KEY_STORAGE_KEY) ?? ""}\n${JSON.parse(localStorage.getItem(AUTH_USER_STORAGE_KEY) ?? "null")?.username ?? ""}`;
  } catch { return ""; }
}

/** Observe existing session state; no auth API/credential persistence changes. */
export function watchSlideSession(onInvalidate: () => void) {
  const original = sessionIdentity();
  let invalidated = false;
  const invalidate = () => {
    if (invalidated) return;
    invalidated = true;
    onInvalidate();
  };
  const check = () => { if (sessionIdentity() !== original) invalidate(); };
  const storage = (event: StorageEvent) => {
    if (event.key === null || event.key === API_KEY_STORAGE_KEY) invalidate();
    else if (event.key === AUTH_USER_STORAGE_KEY) check();
  };
  const timer = window.setInterval(check, 1000);
  window.addEventListener("storage", storage);
  window.addEventListener("focus", check);
  window.addEventListener("pageshow", check);
  window.addEventListener("trusted-knowledge:unauthorized", invalidate);
  window.addEventListener("trusted-knowledge:slides-expired", invalidate);
  return () => {
    clearInterval(timer);
    window.removeEventListener("storage", storage);
    window.removeEventListener("focus", check);
    window.removeEventListener("pageshow", check);
    window.removeEventListener("trusted-knowledge:unauthorized", invalidate);
    window.removeEventListener("trusted-knowledge:slides-expired", invalidate);
  };
}

export function preferInlineSlides() {
  return window.matchMedia("(max-width: 767px)").matches
    || window.matchMedia("(pointer: coarse)").matches
    || window.matchMedia("(display-mode: standalone)").matches
    || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
}

/** Keep drafts only in memory. The URL contains a random, window-bound ID, never content. */
export function openSlideWindow(snapshot: SlideSnapshot, loadLatest?: SlideSnapshotLoader): { update: (snapshot: SlideSnapshot) => void } | null {
  const id = Array.from(crypto.getRandomValues(new Uint32Array(4)), (value) => value.toString(16).padStart(8, "0")).join("");
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set(SLIDES_QUERY_KEY, id);
  let child: Window | null;
  try { child = window.open(url.href, "_blank"); } catch { return null; }
  if (!child) return null;
  let initial: SlideSnapshot | null = snapshot;
  let current: SlideSnapshot | null = snapshot;
  const originalIdentity = sessionIdentity();
  const receive = (event: MessageEvent) => {
    if (event.origin !== window.location.origin || event.source !== child
      || event.data?.type !== MESSAGE_TYPE || event.data.id !== id
      || !["request", "refresh"].includes(event.data.action)) return;
    if (sessionIdentity() !== originalIdentity) { initial = null; current = null; }
    // Keep refresh on the established request path. Some browsers/extensions are
    // more reliable when repeated cross-window messages retain the same action.
    const refresh = event.data.action === "refresh" || event.data.refresh === true;
    const selected = refresh ? current : initial;
    const sourceLine = Number.isFinite(event.data.sourceLine) ? Number(event.data.sourceLine) : selected?.sourceLine;
    if (refresh && loadLatest && sourceLine !== undefined) {
      void loadLatest(sourceLine).then(next => {
        if (!current || sessionIdentity() !== originalIdentity || child.closed) return;
        current = next; initial = next;
        child.postMessage({ type: MESSAGE_TYPE, id, action: "snapshot", snapshot: next }, window.location.origin);
      }).catch(cause => {
        if (child.closed) return;
        const message = cause instanceof Error ? cause.message : "读取最新内容失败，请稍后重试。";
        child.postMessage({ type: MESSAGE_TYPE, id, action: "refresh-error", message }, window.location.origin);
      });
      return;
    }
    const next = selected && sourceLine !== undefined ? { ...selected, sourceLine } : selected;
    if (refresh) initial = next;
    child.postMessage({ type: MESSAGE_TYPE, id, action: next ? "snapshot" : "expired", snapshot: next }, window.location.origin);
  };
  const stopWatching = watchSlideSession(() => {
    initial = null;
    current = null;
    try { child.postMessage({ type: MESSAGE_TYPE, id, action: "expired" }, window.location.origin); } catch { /* Tab already closed. */ }
  });
  const timer = window.setInterval(() => {
    if (!child.closed) return;
    initial = null;
    current = null;
    window.removeEventListener("message", receive);
    stopWatching();
    clearInterval(timer);
  }, 1000);
  window.addEventListener("message", receive);
  return { update: (next) => { if (current) current = next; } };
}

export function receiveSlideSnapshot(
  id: string,
  onSnapshot: (snapshot: SlideSnapshot) => void,
  onError: (message: string) => void,
  onRefreshError?: (message: string) => void,
): SlideSnapshotReceiver {
  const opener = window.opener as Window | null;
  let received = false;
  let expired = false;
  let refreshTimeout: number | undefined;
  const error = () => {
    expired = true;
    onError("放映快照已失效。请回到编辑器重新打开幻灯片。");
  };
  const receive = (event: MessageEvent) => {
    if (expired || event.origin !== window.location.origin || event.source !== opener
      || event.data?.type !== MESSAGE_TYPE || event.data.id !== id) return;
    if (event.data.action === "expired") { window.clearTimeout(refreshTimeout); received = true; error(); return; }
    if (event.data.action === "refresh-error") {
      window.clearTimeout(refreshTimeout);
      onRefreshError?.(typeof event.data.message === "string" ? event.data.message : "读取最新内容失败，请稍后重试。");
      return;
    }
    const snapshot = event.data.snapshot as Partial<SlideSnapshot> | undefined;
    if (event.data.action !== "snapshot" || typeof snapshot?.markdown !== "string"
      || typeof snapshot.title !== "string" || !Number.isFinite(snapshot.sourceLine)) return;
    received = true;
    window.clearTimeout(refreshTimeout);
    onSnapshot(snapshot as SlideSnapshot);
  };
  window.addEventListener("message", receive);
  const request = (sourceLine?: number, refresh = false) => {
    if ((!refresh && received) || expired) return false;
    if (!opener || opener.closed) {
      if (refresh) onRefreshError?.("编辑器标签页已关闭，无法读取最新内容。");
      else { received = true; error(); }
      return false;
    }
    try {
      opener.postMessage({ type: MESSAGE_TYPE, id, action: "request", refresh, sourceLine }, window.location.origin);
      if (refresh) {
        window.clearTimeout(refreshTimeout);
        refreshTimeout = window.setTimeout(() => onRefreshError?.("未收到编辑器响应，请确认原标签页仍然打开。"), 5000);
      }
      return true;
    } catch {
      if (refresh) onRefreshError?.("无法连接编辑器，请确认原标签页仍然打开。");
      else error();
      return false;
    }
  };
  request();
  const retry = window.setInterval(() => request(), 500);
  const timeout = window.setTimeout(() => { if (!received) error(); }, 10_000);
  const stopWatching = watchSlideSession(error);
  return {
    refresh: (sourceLine) => request(sourceLine, true),
    dispose: () => {
      clearInterval(retry);
      clearTimeout(timeout);
      window.clearTimeout(refreshTimeout);
      stopWatching();
      window.removeEventListener("message", receive);
    },
  };
}
