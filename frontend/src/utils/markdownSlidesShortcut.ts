type ShortcutAction = "save" | "slides" | "toggle";

interface ShortcutEntry {
  action: ShortcutAction;
  root: () => HTMLElement | null;
  disabled: () => boolean;
  run: () => void;
}

const entries = new Set<ShortcutEntry>();
let lastInteraction: Node | null = null;

function visible(root: HTMLElement) {
  if (!root.isConnected || root.closest("[inert],[hidden]")) return false;
  const style = getComputedStyle(root);
  return style.display !== "none" && style.visibility !== "hidden" && root.getClientRects().length > 0;
}

function commonDistance(root: Element, target: Node) {
  if (root.contains(target)) return 0;
  let distance = 1;
  let ancestor = root.parentElement;
  while (ancestor) {
    if (ancestor.contains(target)) return distance;
    ancestor = ancestor.parentElement;
    distance += 1;
  }
  return Number.POSITIVE_INFINITY;
}

function shortcutAction(event: KeyboardEvent): ShortcutAction | null {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey) return null;
  const isMac = /Macintosh|Mac OS X/.test(navigator.userAgent);
  const modifier = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!modifier) return null;
  if (!event.shiftKey && (event.key === "\\" || event.code === "Backslash")) return "toggle";
  if (event.key !== "Enter") return null;
  return event.shiftKey ? "slides" : "save";
}

function topModal() {
  const modals = Array.from(document.querySelectorAll<HTMLElement>("[role='dialog'][aria-modal='true']")).filter(visible);
  return modals[modals.length - 1] ?? null;
}

function selectEntry(action: ShortcutAction, eventTarget: EventTarget | null) {
  let available = Array.from(entries).filter(entry => entry.action === action && !entry.disabled())
    .map(entry => ({ entry, root: entry.root() }))
    .filter((item): item is { entry: ShortcutEntry; root: HTMLElement } => Boolean(item.root && visible(item.root)));
  const modal = topModal();
  if (modal) available = available.filter(item => modal.contains(item.root));
  if (!available.length) return null;
  const targets = [eventTarget instanceof Node ? eventTarget : null, lastInteraction, document.activeElement]
    .filter((value): value is Node => Boolean(value));
  for (const target of targets) {
    const ranked = available.map(item => ({ ...item, distance: commonDistance(item.root, target) })).sort((a, b) => a.distance - b.distance);
    if (ranked[0] && (ranked.length === 1 || ranked[0].distance < ranked[1].distance)) return ranked[0].entry;
    if (ranked[0]?.distance === 0) return ranked[0].entry;
  }
  return available.length === 1 ? available[0].entry : null;
}

function handleKeyDown(event: KeyboardEvent) {
  const action = shortcutAction(event);
  if (!action) return;
  const selected = selectEntry(action, event.target);
  if (!selected) return;
  event.preventDefault();
  event.stopPropagation();
  selected.run();
}

function rememberInteraction(event: Event) {
  if (event.target instanceof Node) lastInteraction = event.target;
}

function register(entry: ShortcutEntry) {
  if (!entries.size) {
    window.addEventListener("keydown", handleKeyDown, true);
    document.addEventListener("focusin", rememberInteraction, true);
    document.addEventListener("pointerdown", rememberInteraction, true);
    document.addEventListener("pointerover", rememberInteraction, true);
  }
  entries.add(entry);
  return () => {
    entries.delete(entry);
    if (!entries.size) {
      window.removeEventListener("keydown", handleKeyDown, true);
      document.removeEventListener("focusin", rememberInteraction, true);
      document.removeEventListener("pointerdown", rememberInteraction, true);
      document.removeEventListener("pointerover", rememberInteraction, true);
      lastInteraction = null;
    }
  };
}

export function registerMarkdownSlidesShortcut({ button, root = () => button, disabled, open }: {
  button: HTMLButtonElement;
  root?: () => HTMLElement | null;
  disabled: () => boolean;
  open: () => void;
}) {
  return register({ action: "slides", root, disabled, run: open });
}

export function registerMarkdownSaveShortcut({ root, disabled, save }: {
  root: () => HTMLElement | null;
  disabled: () => boolean;
  save: () => void;
}) {
  return register({ action: "save", root, disabled, run: save });
}

export function registerMarkdownToggleShortcut({ root, disabled, toggle }: {
  root: () => HTMLElement | null;
  disabled: () => boolean;
  toggle: () => void;
}) {
  return register({ action: "toggle", root, disabled, run: toggle });
}
