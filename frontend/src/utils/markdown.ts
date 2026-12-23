import { highlightCode } from "./codeHighlight";
import { normalizeMermaidSvg } from "./mermaid";

export type HtmlExportStyle = "classic" | "learning-card" | "minimal";
export interface HtmlExportSection { id: string; label: string; value: string; }

export interface EnhancedCopyOptions {
  downloadFileName?: string | null;
  documentTitle?: string | null;
  summary?: string | null;
  coverPrompt?: string | null;
  exportStyle?: HtmlExportStyle;
  sections?: HtmlExportSection[];
}

interface MarkdownRenderOptions {
  syntaxHighlight?: boolean;
  sourceMap?: boolean;
  // Private notes must not load images or render resource-capable diagrams.
  privateContent?: boolean;
}

export function markdownToHtml(markdown: string, options: MarkdownRenderOptions = {}) {
  type ListType = "ul" | "ol";
  type ListItem = { content: string; sourceLine: number; value?: number; children: ListGroup[] };
  type ListGroup = { type: ListType; indent: number; start?: number; sourceStart: number; sourceEnd: number; items: ListItem[] };
  const lines = removeLeakedMarkdownCodePlaceholders(markdown).replace(/\r\n/g, "\n").split("\n");
  const html: string[] = [];
  let paragraph: Array<{ content: string; sourceLine: number }> = [];
  let paragraphStartLine = -1;
  let paragraphEndLine = -1;
  let listRoots: ListGroup[] = [];
  let listStack: ListGroup[] = [];
  let inCodeBlock = false;
  let codeLanguage = "";
  let codeLines: string[] = [];
  let codeBlockStartLine = -1;
  let codeBlockIndex = 0;
  let inMathBlock = false;
  let mathBlockClosingDelimiter = "$$";
  let mathLines: string[] = [];
  let mathBlockStartLine = -1;

  const pushBlock = (content: string, startLine: number, endLine: number) => {
    if (options.sourceMap && startLine >= 0) {
      html.push(`<div data-markdown-source-start="${startLine}" data-markdown-source-end="${endLine}">${content}</div>`);
      return;
    }
    html.push(content);
  };

  const flushParagraph = () => {
    if (!paragraph.length) return;
    const content = paragraph
      .map((item) => {
        const rendered = formatInlineMarkdown(item.content, options);
        return options.sourceMap
          ? `<span data-markdown-source-line="${item.sourceLine}">${rendered}</span>`
          : rendered;
      })
      .join(" ");
    pushBlock(`<p>${content}</p>`, paragraphStartLine, paragraphEndLine);
    paragraph = [];
    paragraphStartLine = -1;
    paragraphEndLine = -1;
  };

  const flushList = () => {
    if (!listRoots.length) return;
    const renderGroup = (group: ListGroup): string => {
      const start = group.type === "ol" && group.start && group.start !== 1 ? ` start="${group.start}"` : "";
      return `<${group.type}${start}>${group.items.map((item) => {
        const value = group.type === "ol" && item.value && item.value !== group.start ? ` value="${item.value}"` : "";
        const source = options.sourceMap ? ` data-markdown-source-line="${item.sourceLine}"` : "";
        return `<li${value}${source}>${formatInlineMarkdown(item.content, options)}${item.children.map(renderGroup).join("")}</li>`;
      }).join("")}</${group.type}>`;
    };
    for (const group of listRoots) pushBlock(renderGroup(group), group.sourceStart, group.sourceEnd);
    listRoots = [];
    listStack = [];
  };

  const addListItem = (type: ListType, indent: number, content: string, sourceLine: number, value?: number) => {
    while (listStack.length && listStack[listStack.length - 1].indent > indent) listStack.pop();
    if (listStack.length && listStack[listStack.length - 1].indent === indent && listStack[listStack.length - 1].type !== type) listStack.pop();
    let group = listStack[listStack.length - 1];
    if (!group || group.indent !== indent || group.type !== type) {
      group = { type, indent, start: type === "ol" ? value : undefined, sourceStart: sourceLine, sourceEnd: sourceLine, items: [] };
      const parent = listStack[listStack.length - 1];
      const parentItem = parent?.items[parent.items.length - 1];
      if (parent && parent.indent < indent && parentItem) parentItem.children.push(group);
      else listRoots.push(group);
      listStack.push(group);
    }
    group.items.push({ content, sourceLine, value, children: [] });
    for (const current of listStack) current.sourceEnd = sourceLine;
  };

  const flushCodeBlock = (endLine: number) => {
    const code = codeLines.join("\n");
    const languageClass = codeLanguage ? ` class="language-${escapeAttribute(codeLanguage)}"` : "";
    const codeBlockId = `code-block-${codeBlockIndex++}`;
    if (codeLanguage.trim().toLowerCase() === "mermaid" && !options.privateContent) {
      pushBlock(renderMermaidBlock(code, codeBlockId), codeBlockStartLine, endLine);
      inCodeBlock = false;
      codeLanguage = "";
      codeLines = [];
      codeBlockStartLine = -1;
      return;
    }
    const highlighted = options.syntaxHighlight === false ? null : highlightCode(code, codeLanguage);
    pushBlock(
      `<div class="markdown-code-block" data-code-block="${codeBlockId}"><button type="button" class="markdown-code-copy-button" data-copy-code-block="${codeBlockId}" aria-label="复制代码">复制</button><pre><code${languageClass}>${highlighted ?? escapeHtml(code)}</code></pre></div>`,
      codeBlockStartLine,
      endLine,
    );
    inCodeBlock = false;
    codeLanguage = "";
    codeLines = [];
    codeBlockStartLine = -1;
  };

  const flushMathBlock = (endLine: number) => {
    pushBlock(renderLatexBlock(mathLines.join("\n")), mathBlockStartLine, endLine);
    inMathBlock = false;
    mathBlockClosingDelimiter = "$$";
    mathLines = [];
    mathBlockStartLine = -1;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const codeFence = line.match(/^```(\S*)\s*$/);
    if (codeFence) {
      if (inCodeBlock) {
        flushCodeBlock(index);
      } else {
        flushParagraph();
        flushList();
        inCodeBlock = true;
        codeLanguage = codeFence[1] ?? "";
        codeLines = [];
        codeBlockStartLine = index;
      }
      continue;
    }

    if (inCodeBlock) {
      codeLines.push(line);
      continue;
    }

    if (inMathBlock) {
      const trimmed = line.trim();
      if (trimmed.endsWith(mathBlockClosingDelimiter)) {
        const closingContent = trimmed.slice(0, -mathBlockClosingDelimiter.length).trim();
        if (closingContent) mathLines.push(closingContent);
        flushMathBlock(index);
      } else {
        mathLines.push(line);
      }
      continue;
    }

    const trimmedLine = line.trim();
    // Presentation instructions are not prose. Fenced examples above stay literal.
    if (/^<!--\s*(?:columns|column|endcolumns|page|endpage)\b.*?-->$/i.test(trimmedLine)) {
      flushParagraph();
      flushList();
      continue;
    }
    const mathBlockOpeningDelimiter = getMathBlockOpeningDelimiter(trimmedLine);
    if (mathBlockOpeningDelimiter) {
      flushParagraph();
      flushList();

      const closingDelimiter = mathBlockOpeningDelimiter === "$$" ? "$$" : "\\]";
      const inlineMathContent = extractSingleLineMathBlock(trimmedLine, mathBlockOpeningDelimiter, closingDelimiter);
      if (inlineMathContent !== null) {
        pushBlock(renderLatexBlock(inlineMathContent), index, index);
        continue;
      }

      const openingContent = trimmedLine.slice(mathBlockOpeningDelimiter.length).trim();
      inMathBlock = true;
      mathBlockClosingDelimiter = closingDelimiter;
      mathLines = openingContent ? [openingContent] : [];
      mathBlockStartLine = index;
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }

    if (isMarkdownHorizontalRule(line)) {
      flushParagraph();
      flushList();
      pushBlock("<hr />", index, index);
      continue;
    }

    if (isMarkdownTableHeader(line) && index + 1 < lines.length && isMarkdownTableDelimiter(lines[index + 1])) {
      flushParagraph();
      flushList();

      const tableStartLine = index;
      const headerCells = parseMarkdownTableCells(line);
      const alignments = parseMarkdownTableAlignments(lines[index + 1]);
      const bodyRows: string[][] = [];

      index += 2;
      while (index < lines.length && isMarkdownTableRow(lines[index])) {
        bodyRows.push(parseMarkdownTableCells(lines[index]));
        index += 1;
      }
      index -= 1;

      pushBlock(renderMarkdownTable(headerCells, alignments, bodyRows, options), tableStartLine, index);
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1].length;
      pushBlock(`<h${level}>${formatInlineMarkdown(heading[2], options)}</h${level}>`, index, index);
      continue;
    }

    const quote = line.match(/^>\s?(.+)$/);
    if (quote) {
      flushParagraph();
      flushList();
      pushBlock(`<blockquote><p>${formatInlineMarkdown(quote[1], options)}</p></blockquote>`, index, index);
      continue;
    }

    const unorderedItem = line.match(/^(\s*)[-*]\s+(.+)$/);
    if (unorderedItem) {
      flushParagraph();
      addListItem("ul", unorderedItem[1].replace(/\t/g, "  ").length, unorderedItem[2], index);
      continue;
    }

    const orderedItem = line.match(/^(\s*)(\d+)\.\s+(.+)$/);
    if (orderedItem) {
      flushParagraph();
      addListItem("ol", orderedItem[1].replace(/\t/g, "  ").length, orderedItem[3], index, Number(orderedItem[2]));
      continue;
    }

    if (!paragraph.length) paragraphStartLine = index;
    paragraph.push({ content: line.trim(), sourceLine: index });
    paragraphEndLine = index;
  }

  if (inCodeBlock) flushCodeBlock(lines.length - 1);
  if (inMathBlock) flushMathBlock(lines.length - 1);
  flushParagraph();
  flushList();

  return html.join("");
}

export async function copyMarkdownAsRichText(markdown: string) {
  const html = buildRichClipboardHtml(await buildPortableClipboardHtml(markdown));
  if (copyRichHtmlViaCopyEvent(html, markdown)) {
    return;
  }

  if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([markdown], { type: "text/plain" }),
        }),
      ]);
      return;
    } catch {
      // Fall back to plain Markdown when rich clipboard writes are blocked.
    }
  }

  await copyMarkdownAsPlainText(markdown);
}

export async function copyMarkdownAsEnhancedRichText(markdown: string, options?: EnhancedCopyOptions) {
  const portableHtml = await buildPortableClipboardHtml(markdown);
  const clipboardHtml = buildEnhancedRichClipboardHtml(portableHtml);
  const downloadHtml = buildEnhancedRichClipboardHtml(portableHtml);
  const html = await inlineClipboardImages(clipboardHtml);
  const fullDocument = buildStandaloneClipboardDocument(
    await inlineClipboardImages(downloadHtml),
    options?.documentTitle,
    options?.summary,
    options?.coverPrompt,
    options?.sections,
    options?.exportStyle,
  );

  try {
    if (copyRichHtmlViaCopyEvent(html, markdown)) {
      return;
    }

    if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
      try {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([html], { type: "text/html" }),
            "text/plain": new Blob([markdown], { type: "text/plain" }),
          }),
        ]);
        return;
      } catch {
        // Fall back to plain Markdown when rich clipboard writes are blocked.
      }
    }

    await copyMarkdownAsPlainText(markdown);
  } finally {
    triggerHtmlDownload(fullDocument, options?.downloadFileName);
  }
}

export async function copyMarkdownAsPlainText(markdown: string) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(markdown);
      return;
    } catch {
      // Fall back for browsers that block Clipboard API on this origin.
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = markdown;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.top = "0";
  document.body.appendChild(textarea);
  textarea.select();

  try {
    const copied = document.execCommand("copy");
    if (!copied) {
      throw new Error("copy command rejected");
    }
  } finally {
    document.body.removeChild(textarea);
  }
}

export function removeLeakedMarkdownCodePlaceholders(markdown: string) {
  return markdown
    .replace(/[ \t]*(?:@@CODE_?\d+@@|\uE000CODE_?\d+\uE001)[ \t]*/g, (match: string, offset: number, source: string) => {
      const before = offset > 0 ? source[offset - 1] : "";
      const after = source[offset + match.length] ?? "";
      return shouldKeepPlaceholderGap(before, after) ? " " : "";
    });
}

function buildRichClipboardHtml(innerHtml: string) {
  return [
    '<article style="font-family: -apple-system, BlinkMacSystemFont, Segoe UI, Microsoft YaHei, Arial, sans-serif; color: #000000; line-height: 1.65; font-size: 14px;">',
    inlineClipboardStyles(innerHtml),
    "</article>",
  ].join("");
}

function buildEnhancedRichClipboardHtml(innerHtml: string) {
  return [
    '<article style="font-family: Georgia, Cambria, Times New Roman, serif; color: #2f1b1b; line-height: 1.85; font-size: 16px; background: #fffdfb;">',
    inlineEnhancedClipboardStyles(innerHtml),
    "</article>",
  ].join("");
}

function buildStandaloneClipboardDocument(bodyHtml: string, title: string | null | undefined, summary: string | null | undefined, coverPrompt: string | null | undefined, sections: HtmlExportSection[] | undefined, exportStyle: HtmlExportStyle = "classic") {
  const safeTitle = escapeHtml(title?.trim() || "trustedKnowledge export");
  const summaryHtml = buildStandaloneSummaryHtml(summary);
  const coverPromptHtml = buildStandaloneCoverPromptHtml(coverPrompt);
  const sectionsHtml = buildStandaloneSectionsHtml(sections);
  const theme = getStandaloneTheme(exportStyle);
  return [
    "<!DOCTYPE html>",
    '<html lang="zh-CN">',
    "<head>",
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    `<title>${safeTitle}</title>`,
    `<style>${katexCss}\n${theme.css}</style></head>`,
    `<body style="margin:0; padding:32px 20px; background:${theme.background};">${buildStandaloneCopyToolbar(Boolean(summaryHtml), Boolean(coverPromptHtml), sections ?? [])}${insertStandaloneSummary(bodyHtml, `${summaryHtml}${coverPromptHtml}${sectionsHtml}`)}${buildStandaloneCopyScript()}</body>`,
    "</html>",
  ].join("");
}

function getStandaloneTheme(style: HtmlExportStyle) { if (style === "learning-card") return { background: "#eef6ff", css: "article{font-family:-apple-system,BlinkMacSystemFont,'Microsoft YaHei',sans-serif!important} article h1{color:#1d4ed8!important;border-color:#bfdbfe!important} [data-tk-export-section]{border-color:#bfdbfe!important;background:#f8fbff!important}" }; if (style === "minimal") return { background: "#f5f5f5", css: "article{font-family:Arial,'Microsoft YaHei',sans-serif!important;color:#222!important} article h1{color:#111!important;border-color:#ddd!important}" }; return { background: "#f7f1ee", css: "" }; }
function buildStandaloneSectionsHtml(sections: HtmlExportSection[] | undefined) { return (sections ?? []).filter((section) => section.value.trim()).map((section) => `<section data-tk-export-section data-tk-export-section-id="${escapeAttribute(section.id)}" style="margin:0 0 18px;padding:16px 18px;border:1px solid #ead9d3;border-radius:12px;background:#fff9f6;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Microsoft YaHei,Arial,sans-serif;"><div style="margin-bottom:6px;color:#9a3412;font-size:12px;font-weight:700;letter-spacing:.08em;">${escapeHtml(section.label)}</div><div data-tk-export-section-text style="white-space:pre-wrap;color:#4a2825;font-size:15px;line-height:1.75;">${escapeHtml(section.value.trim())}</div></section>`).join(""); }

function buildStandaloneCoverPromptHtml(coverPrompt: string | null | undefined) {
  const value = coverPrompt?.trim();
  if (!value) return "";
  return `<section data-tk-export-cover-prompt style="margin:0 0 24px;padding:16px 18px;border:1px solid #d8d0ea;border-radius:12px;background:#faf8ff;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Microsoft YaHei,Arial,sans-serif;"><div style="margin-bottom:6px;color:#6d28d9;font-size:12px;font-weight:700;letter-spacing:.08em;">生图提示词</div><pre data-tk-export-cover-prompt-text style="margin:0;color:#33285a;font:13px/1.75 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere;">${escapeHtml(value)}</pre></section>`;
}

function buildStandaloneSummaryHtml(summary: string | null | undefined) {
  const value = summary?.trim();
  if (!value) return "";
  return `<section data-tk-export-summary style="margin:0 0 24px;padding:16px 18px;border:1px solid #ead9d3;border-radius:12px;background:#fff9f6;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Microsoft YaHei,Arial,sans-serif;"><div style="margin-bottom:6px;color:#9a3412;font-size:12px;font-weight:700;letter-spacing:.08em;">摘要</div><div style="color:#4a2825;font-size:15px;line-height:1.75;">${escapeHtml(value)}</div></section>`;
}

function insertStandaloneSummary(bodyHtml: string, summaryHtml: string) {
  if (!summaryHtml) return bodyHtml;
  const withSummaryAfterTitle = bodyHtml.replace(/(<h1\b[^>]*>[\s\S]*?<\/h1>)/i, `$1${summaryHtml}`);
  if (withSummaryAfterTitle !== bodyHtml) return withSummaryAfterTitle;
  return bodyHtml.replace(/(<article\b[^>]*>)/i, `$1${summaryHtml}`);
}

function renderMermaidBlock(source: string, codeBlockId: string) {
  return `<div class="markdown-mermaid-block" data-code-block="${codeBlockId}" data-mermaid-block><button type="button" class="markdown-code-copy-button" data-copy-code-block="${codeBlockId}" aria-label="复制 Mermaid 源码">复制</button><div class="markdown-mermaid-render" data-mermaid-render></div><details class="markdown-mermaid-source"><summary>查看 Mermaid 源码</summary><pre><code class="language-mermaid" data-mermaid-source>${escapeHtml(source)}</code></pre></details></div>`;
}

async function buildPortableClipboardHtml(markdown: string) {
  return renderMermaidBlocksAsPng(markdownToHtml(markdown, { syntaxHighlight: false }));
}

async function renderMermaidBlocksAsPng(html: string) {
  if (!html.includes("data-mermaid-block")) return html;
  const container = document.createElement("div");
  container.innerHTML = html;
  const blocks = Array.from(container.querySelectorAll<HTMLElement>("[data-mermaid-block]"));
  const { default: mermaid } = await import("mermaid");
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    htmlLabels: false,
    theme: "base",
    themeVariables: { primaryColor: "#f8ebe6", primaryTextColor: "#5f1d1d", primaryBorderColor: "#c08475", lineColor: "#7c4a43", secondaryColor: "#fff9f6", tertiaryColor: "#fffdfb" },
  });

  for (const [index, block] of blocks.entries()) {
    const source = block.querySelector<HTMLElement>("[data-mermaid-source]")?.textContent ?? "";
    const fallback = document.createElement("pre");
    fallback.textContent = source;
    if (source.length > 20_000) {
      block.replaceWith(fallback);
      continue;
    }
    try {
      const rendered = await mermaid.render(`tk-mermaid-clipboard-${Date.now()}-${index}`, source);
      const image = document.createElement("img");
      const png = await svgToPngDataUrl(normalizeMermaidSvg(rendered.svg));
      image.src = png.dataUrl;
      image.width = png.displayWidth;
      image.height = png.displayHeight;
      image.alt = "Mermaid 图表";
      image.style.cssText = `display:block;width:${png.displayWidth}px;max-width:100%;height:auto;margin:14px auto;`;
      block.replaceWith(image);
    } catch {
      block.replaceWith(fallback);
    }
  }
  return container.innerHTML;
}

function svgToPngDataUrl(svg: string) {
  return new Promise<{ dataUrl: string; displayWidth: number; displayHeight: number }>((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const maxRasterDimension = 4096;
      const requestedRasterScale = 3;
      const intrinsicWidth = Math.max(1, image.naturalWidth);
      const intrinsicHeight = Math.max(1, image.naturalHeight);
      const preferredDisplayWidth = 960;
      const preferredDisplayHeight = 720;
      const displayScale = Math.min(preferredDisplayWidth / intrinsicWidth, preferredDisplayHeight / intrinsicHeight);
      const displayWidth = Math.max(1, Math.round(intrinsicWidth * displayScale));
      const displayHeight = Math.max(1, Math.round(intrinsicHeight * displayScale));
      const rasterScale = Math.min(requestedRasterScale, maxRasterDimension / displayWidth, maxRasterDimension / displayHeight);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(displayWidth * rasterScale));
      canvas.height = Math.max(1, Math.round(displayHeight * rasterScale));
      const context = canvas.getContext("2d");
      if (!context) {
        reject(new Error("Canvas is unavailable."));
        return;
      }
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve({ dataUrl: canvas.toDataURL("image/png"), displayWidth, displayHeight });
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Mermaid SVG could not be converted to PNG."));
    };
    image.src = objectUrl;
  });
}

function buildStandaloneCopyToolbar(hasSummary: boolean, hasCoverPrompt: boolean, sections: HtmlExportSection[]) {
  const buttonStyle =
    "display:inline-flex;align-items:center;justify-content:center;min-height:36px;border:1px solid #d8b8ae;border-radius:8px;background:#fffdfb;color:#7f1d1d;padding:0 14px;font-size:14px;font-weight:600;cursor:pointer;box-shadow:0 6px 18px rgba(95,29,29,0.08);";
  const customButtons = sections
    .filter((section) => section.value.trim())
    .map((section) => `<button type="button" data-copy-section="${escapeAttribute(section.id)}" style="${buttonStyle}">复制${escapeHtml(section.label)}</button>`)
    .join("");

  return [
    '<div data-tk-export-toolbar style="max-width:760px;margin:0 auto 16px;display:flex;flex-direction:column;gap:10px;align-items:center;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Microsoft YaHei,Arial,sans-serif;">',
    '<div data-tk-export-toolbar-primary style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:center;">',
    `<button type="button" data-copy-title style="${buttonStyle}">复制标题</button>`,
    hasSummary ? `<button type="button" data-copy-summary style="${buttonStyle}">复制摘要</button>` : "",
    hasCoverPrompt ? `<button type="button" data-copy-cover-prompt style="${buttonStyle}">复制生图提示词</button>` : "",
    `<button type="button" data-copy-body style="${buttonStyle}">复制正文</button>`,
    "</div>",
    customButtons ? `<div data-tk-export-toolbar-custom style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:center;">${customButtons}</div>` : "",
    "</div>",
  ].join("");
}

function buildStandaloneCopyScript() {
  return [
    "<script>",
    "(() => {",
    "  const titleButton = document.querySelector('[data-copy-title]');",
    "  const summaryButton = document.querySelector('[data-copy-summary]');",
    "  const coverPromptButton = document.querySelector('[data-copy-cover-prompt]');",
    "  const bodyButton = document.querySelector('[data-copy-body]');",
    "  const summary = document.querySelector('[data-tk-export-summary]');",
    "  const coverPrompt = document.querySelector('[data-tk-export-cover-prompt-text]');",
    "  const article = document.querySelector('article');",
    "  document.querySelectorAll('[data-copy-section]').forEach((button) => button.addEventListener('click', async () => { const text = button.dataset.copySection && document.querySelector(`[data-tk-export-section-id=\"${button.dataset.copySection}\"] [data-tk-export-section-text]`)?.textContent?.trim(); if (!text) return; try { await copyPlainText(text); setButtonState(button, '已复制'); } catch { setButtonState(button, '复制失败'); } }));",
    "  const buttonDefaults = new WeakMap();",
    "  const setButtonState = (button, text) => {",
    "    if (!button) return;",
    "    if (!buttonDefaults.has(button)) buttonDefaults.set(button, button.textContent || '');",
    "    button.textContent = text;",
    "    window.setTimeout(() => { button.textContent = buttonDefaults.get(button) || ''; }, 1400);",
    "  };",
    "  const copyPlainText = async (text) => {",
    "    if (navigator.clipboard?.writeText) {",
    "      try {",
    "        await navigator.clipboard.writeText(text);",
    "        return;",
    "      } catch {",
    "        // Fall back to a selection-based copy when local files cannot use Clipboard API.",
    "      }",
    "    }",
    "    const textarea = document.createElement('textarea');",
    "    textarea.value = text;",
    "    textarea.setAttribute('readonly', 'true');",
    "    textarea.style.position = 'fixed';",
    "    textarea.style.left = '-9999px';",
    "    document.body.appendChild(textarea);",
    "    textarea.select();",
    "    try { document.execCommand('copy'); } finally { document.body.removeChild(textarea); }",
    "  };",
    "  const copyElementRichText = async (element) => {",
    "    const container = document.createElement('div');",
    "    container.style.position = 'fixed';",
    "    container.style.left = '-9999px';",
    "    container.style.top = '0';",
    "    container.appendChild(element);",
    "    document.body.appendChild(container);",
    "    const html = container.innerHTML;",
    "    const text = (container.innerText || container.textContent || '').trim();",
    "    try {",
    "      if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {",
    "        try {",
    "          await navigator.clipboard.write([new ClipboardItem({",
    "            'text/html': new Blob([html], { type: 'text/html' }),",
    "            'text/plain': new Blob([text], { type: 'text/plain' }),",
    "          })]);",
    "          return;",
    "        } catch {",
    "          // Fall back to document selection when rich Clipboard API is blocked.",
    "        }",
    "      }",
    "      const range = document.createRange();",
    "      range.selectNodeContents(container);",
    "      const selection = window.getSelection();",
    "      selection?.removeAllRanges();",
    "      selection?.addRange(range);",
    "      document.execCommand('copy');",
    "      selection?.removeAllRanges();",
    "    } finally {",
    "      document.body.removeChild(container);",
    "    }",
    "  };",
    "  titleButton?.addEventListener('click', async () => {",
    "    const title = (article?.querySelector('h1')?.textContent || document.title || '').trim();",
    "    if (!title) return;",
    "    try { await copyPlainText(title); setButtonState(titleButton, '已复制标题'); } catch { setButtonState(titleButton, '复制失败'); }",
    "  });",
    "  coverPromptButton?.addEventListener('click', async () => { const text = (coverPrompt?.textContent || '').trim(); if (!text) return; try { await copyPlainText(text); setButtonState(coverPromptButton, '已复制提示词'); } catch { setButtonState(coverPromptButton, '复制失败'); } });",
    "  summaryButton?.addEventListener('click', async () => {",
    "    const text = (summary?.textContent || '').replace(/^摘要\\s*/, '').trim();",
    "    if (!text) return;",
    "    try { await copyPlainText(text); setButtonState(summaryButton, '已复制摘要'); } catch { setButtonState(summaryButton, '复制失败'); }",
    "  });",
    "  bodyButton?.addEventListener('click', async () => {",
    "    if (!article) return;",
    "    const clone = article.cloneNode(true);",
    "    if (clone.firstElementChild?.tagName?.toLowerCase() === 'h1') clone.firstElementChild.remove();",
    "    clone.querySelectorAll('[data-tk-export-summary]').forEach((section) => section.remove());",
    "    clone.querySelectorAll('[data-tk-export-cover-prompt]').forEach((section) => section.remove());",
    "    clone.querySelectorAll('[data-tk-export-section]').forEach((section) => section.remove());",
    "    clone.querySelectorAll('[data-copy-code-block]').forEach((button) => button.remove());",
    "    if (!(clone.textContent || '').trim()) return;",
    "    try { await copyElementRichText(clone); setButtonState(bodyButton, '已复制正文'); } catch { setButtonState(bodyButton, '复制失败'); }",
    "  });",
    "  document.querySelectorAll('[data-copy-code-block]').forEach((button) => {",
    "    button.addEventListener('click', async () => {",
    "      const code = button.closest('[data-code-block]')?.querySelector('code')?.textContent;",
    "      if (code === undefined || code === null) return;",
    "      try { await copyPlainText(code); setButtonState(button, '已复制'); } catch { setButtonState(button, '复制失败'); }",
    "    });",
    "  });",
    "})();",
    "</script>",
  ].join("\n");
}

function copyRichHtmlViaCopyEvent(html: string, text: string) {
  const handleCopy = (event: ClipboardEvent) => {
    event.preventDefault();
    event.clipboardData?.setData("text/html", html);
    event.clipboardData?.setData("text/plain", text);
  };

  document.addEventListener("copy", handleCopy, { once: true });
  try {
    return document.execCommand("copy");
  } finally {
    document.removeEventListener("copy", handleCopy);
  }
}

function inlineClipboardStyles(html: string) {
  return html
    .replace(/<h1>/g, '<h1 style="margin: 0 0 12px; color: #111827; font-size: 22px; line-height: 1.35; font-weight: 700;">')
    .replace(/<h2>/g, '<h2 style="margin: 16px 0 8px; color: #111827; font-size: 18px; line-height: 1.35; font-weight: 700;">')
    .replace(/<h3>/g, '<h3 style="margin: 14px 0 8px; color: #111827; font-size: 16px; line-height: 1.35; font-weight: 700;">')
    .replace(/<p>/g, '<p style="margin: 0 0 10px; color: #000000;">')
    .replace(/<ul>/g, '<ul style="margin: 0 0 10px; padding-left: 22px; color: #000000;">')
    .replace(/<ol>/g, '<ol style="margin: 0 0 10px; padding-left: 22px; color: #000000;">')
    .replace(/<li>/g, '<li style="margin: 0 0 4px; color: #000000;">')
    .replace(/<blockquote>/g, '<blockquote style="margin: 0 0 10px; padding-left: 12px; border-left: 3px solid #d1d5db; color: #374151;">')
    .replace(
      /<pre>/g,
      '<pre style="margin: 0 0 10px; padding: 0; color: #000000; white-space: pre; overflow-x: auto; overflow-y: hidden;">',
    )
    .replace(/<code([^>]*)>/g, '<code$1 style="font-family: Consolas, Menlo, Monaco, monospace; color: #000000;">')
    .replace(
      /<div class="tk-math-block">/g,
      '<div style="margin: 0 0 12px; overflow-x: auto; border: 1px solid #d1d5db; border-radius: 12px; background: linear-gradient(180deg, #f9fafb 0%, #ffffff 100%); padding: 14px 16px; text-align: center;">',
    )
    .replace(
      /<div class="tk-math-content">/g,
      '<div style="display: inline-block; min-width: max-content; color: #111827; font-family: Cambria Math, STIX Two Math, Times New Roman, serif; font-size: 18px; line-height: 1.75; white-space: nowrap;">',
    )
    .replace(/<span class="tk-math-text">/g, '<span style="font-style: normal; font-size: 0.92em; color: #374151;">')
    .replace(/<span class="tk-math-frac">/g, '<span style="display: inline-flex; flex-direction: column; align-items: stretch; vertical-align: middle; margin: 0 0.18em;">')
    .replace(/<span class="tk-math-frac-top">/g, '<span style="display: block; padding: 0 0.22em 0.08em; border-bottom: 1px solid rgba(17, 24, 39, 0.55);">')
    .replace(/<span class="tk-math-frac-bottom">/g, '<span style="display: block; padding: 0.08em 0.22em 0;">')
    .replace(/<span class="tk-math-sqrt">/g, '<span style="display: inline-flex; align-items: flex-start; gap: 0.1em; vertical-align: middle;">')
    .replace(/<span class="tk-math-sqrt-body">/g, '<span style="display: inline-block; border-top: 1px solid rgba(17, 24, 39, 0.55); padding: 0.08em 0.12em 0;">')
    .replace(/<div class="tk-table-wrapper">/g, '<div style="margin: 0 0 12px; overflow-x: auto;">')
    .replace(/<table>/g, '<table style="width: 100%; border-collapse: collapse; border-spacing: 0; font-size: 14px; color: #111827;">')
    .replace(/<thead>/g, '<thead style="background: #f3f4f6;">')
    .replace(/<tbody>/g, '<tbody>')
    .replace(/<tr>/g, '<tr>')
    .replace(/<th(?=[\s>])/g, '<th style="border: 1px solid #d1d5db; padding: 8px 10px; font-weight: 700; text-align: left;"')
    .replace(/<td(?=[\s>])/g, '<td style="border: 1px solid #d1d5db; padding: 8px 10px; text-align: left; vertical-align: top;"')
    .replace(/<strong>/g, '<strong style="color: #000000; font-weight: 700;">')
    .replace(/<em>/g, '<em style="color: #000000;">')
    .replace(/<del>/g, '<del style="text-decoration: line-through;">')
    .replace(/<u>/g, '<u style="text-decoration: underline; text-underline-offset: 2px;">')
    .replace(/<img /g, '<img style="display: block; max-width: 100%; height: auto; margin: 14px 0; border-radius: 10px;" ')
    .replace(/<a /g, '<a style="color: #2563eb; text-decoration: underline;" ');
}

function inlineEnhancedClipboardStyles(html: string) {
  return html
    .replace(
      /<h1>(.*?)<\/h1>/g,
      '<h1 style="margin: 0 0 20px; padding-bottom: 14px; border-bottom: 1px solid #ead9d3; color: #5f1d1d; font-size: 28px; line-height: 1.32; font-weight: 700; letter-spacing: 0.02em; text-align: center;">$1</h1>',
    )
    .replace(
      /<h2>(.*?)<\/h2>/g,
      '<h2 style="margin: 28px 0 14px; padding: 10px 14px 10px 16px; border-left: 4px solid #7f1d1d; border-radius: 10px; background: linear-gradient(90deg, #f9ece8 0%, #fff7f3 100%); color: #7f1d1d; font-size: 20px; line-height: 1.45; font-weight: 700;">$1</h2>',
    )
    .replace(
      /<h3>(.*?)<\/h3>/g,
      '<h3 style="margin: 22px 0 10px; display: inline-block; padding: 0 0 4px; border-bottom: 2px solid #d6a79c; color: #8f2d2d; font-size: 17px; line-height: 1.45; font-weight: 700;">$1</h3>',
    )
    .replace(/<p>/g, '<p style="margin: 0 0 14px; color: #2f1b1b; text-align: justify;">')
    .replace(/<ul>/g, '<ul style="margin: 0 0 14px; padding-left: 24px; color: #2f1b1b;">')
    .replace(/<ol>/g, '<ol style="margin: 0 0 14px; padding-left: 24px; color: #2f1b1b;">')
    .replace(/<li>/g, '<li style="margin: 0 0 6px; color: #2f1b1b;">')
    .replace(
      /<blockquote>/g,
      '<blockquote style="margin: 0 0 14px; padding: 12px 14px; border-left: 3px solid #c08475; border-radius: 0 10px 10px 0; background: #fbf4f1; color: #6b3a32;">',
    )
    .replace(
      /<div class="markdown-code-block" data-code-block="([^"]+)">/g,
      '<div class="markdown-code-block" data-code-block="$1" style="position:relative; margin:0 0 14px;">',
    )
    .replace(
      /<button type="button" class="markdown-code-copy-button" data-copy-code-block="([^"]+)" aria-label="复制代码">复制<\/button>/g,
      '<button type="button" class="markdown-code-copy-button" data-copy-code-block="$1" aria-label="复制代码" style="position:absolute; z-index:1; top:10px; right:10px; border:1px solid rgba(253,244,241,0.35); border-radius:6px; background:rgba(42,31,29,0.72); color:#fdf4f1; cursor:pointer; font-size:12px; line-height:1.25; padding:4px 8px;">复制</button>',
    )
    .replace(
      /<pre>/g,
      '<pre style="margin: 0; padding: 46px 16px 14px; border-radius: 12px; background: #2a1f1d; color: #fdf4f1; white-space: pre; overflow-x: auto; overflow-y: hidden;">',
    )
    .replace(
      /<code([^>]*)>/g,
      '<code$1 style="font-family: Consolas, Menlo, Monaco, monospace; border-radius: 4px; background: rgba(127, 29, 29, 0.08); color: #7f1d1d; padding: 0.08rem 0.32rem;">',
    )
    .replace(
      /<div class="tk-math-block">/g,
      '<div style="margin: 0 0 18px; overflow-x: auto; border: 1px solid #ead9d3; border-radius: 16px; background: linear-gradient(180deg, #fff9f6 0%, #fffdfb 100%); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.72); padding: 18px 20px; text-align: center;">',
    )
    .replace(
      /<div class="tk-math-content">/g,
      '<div style="display: inline-block; min-width: max-content; color: #5f1d1d; font-family: Cambria Math, STIX Two Math, Times New Roman, serif; font-size: 22px; line-height: 1.8; white-space: nowrap;">',
    )
    .replace(/<span class="tk-math-text">/g, '<span style="font-style: normal; font-size: 0.92em; color: #7c4a43;">')
    .replace(/<span class="tk-math-frac">/g, '<span style="display: inline-flex; flex-direction: column; align-items: stretch; vertical-align: middle; margin: 0 0.2em;">')
    .replace(/<span class="tk-math-frac-top">/g, '<span style="display: block; padding: 0 0.24em 0.08em; border-bottom: 1px solid rgba(95, 29, 29, 0.55);">')
    .replace(/<span class="tk-math-frac-bottom">/g, '<span style="display: block; padding: 0.08em 0.24em 0;">')
    .replace(/<span class="tk-math-sqrt">/g, '<span style="display: inline-flex; align-items: flex-start; gap: 0.1em; vertical-align: middle;">')
    .replace(/<span class="tk-math-sqrt-body">/g, '<span style="display: inline-block; border-top: 1px solid rgba(95, 29, 29, 0.48); padding: 0.08em 0.14em 0;">')
    .replace(/<div class="tk-table-wrapper">/g, '<div style="margin: 0 0 16px; overflow-x: auto; border-radius: 12px; border: 1px solid #ead9d3;">')
    .replace(/<table>/g, '<table style="width: 100%; border-collapse: collapse; border-spacing: 0; font-size: 15px; color: #2f1b1b; background: #fffdfb;">')
    .replace(/<thead>/g, '<thead style="background: linear-gradient(90deg, #f8ebe6 0%, #fdf7f4 100%);">')
    .replace(/<tbody>/g, '<tbody>')
    .replace(/<tr>/g, '<tr>')
    .replace(/<th(?=[\s>])/g, '<th style="border: 1px solid #ead9d3; padding: 10px 12px; font-weight: 700; text-align: left; color: #7f1d1d;"')
    .replace(/<td(?=[\s>])/g, '<td style="border: 1px solid #f1dfda; padding: 10px 12px; text-align: left; vertical-align: top;"')
    .replace(
      /<pre([^>]*)><code([^>]*) style="([^"]*)">/g,
      '<pre$1><code$2 style="display: block; min-width: max-content; font-family: Consolas, Menlo, Monaco, monospace; white-space: inherit; background: transparent; color: #fdf4f1; padding: 0;">',
    )
    .replace(/<span class="hljs-comment">/g, '<span style="color:#b6c2cf;">')
    .replace(/<span class="hljs-keyword">/g, '<span style="color:#f0abfc;">')
    .replace(/<span class="hljs-string">/g, '<span style="color:#bbf7d0;">')
    .replace(/<span class="hljs-number">/g, '<span style="color:#fde68a;">')
    .replace(/<span class="hljs-title function_">/g, '<span style="color:#93c5fd;">')
    .replace(/<strong>/g, '<strong style="color: #5f1d1d; font-weight: 700;">')
    .replace(/<em>/g, '<em style="color: #7c4a43;">')
    .replace(/<del>/g, '<del style="text-decoration: line-through;">')
    .replace(/<u>/g, '<u style="text-decoration: underline; text-underline-offset: 2px;">')
    .replace(/<img /g, '<img style="display: block; max-width: 100%; height: auto; margin: 18px auto; border-radius: 14px; box-shadow: 0 8px 24px rgba(95, 29, 29, 0.08);" ')
    .replace(/<a /g, '<a style="color: #8f2d2d; text-decoration: underline; text-decoration-color: #d6a79c; text-underline-offset: 3px;" ');
}

async function inlineClipboardImages(html: string) {
  const container = document.createElement("div");
  container.innerHTML = html;
  const images = Array.from(container.querySelectorAll("img[src]"));

  await Promise.all(
    images.map(async (image) => {
      const source = image.getAttribute("src")?.trim();
      if (!source || source.startsWith("data:")) return;

      const dataUrl = await readImageAsDataUrl(source);
      if (dataUrl) {
        image.setAttribute("src", dataUrl);
      }
    }),
  );

  return container.innerHTML;
}

async function readImageAsDataUrl(source: string) {
  let resolvedUrl: URL;
  try {
    resolvedUrl = new URL(source, window.location.href);
  } catch {
    return null;
  }

  try {
    const response = await fetch(resolvedUrl.toString());
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!blob.type.startsWith("image/")) return null;
    return await blobToDataUrl(blob);
  } catch {
    return null;
  }
}

function blobToDataUrl(blob: Blob) {
  return new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

function triggerHtmlDownload(html: string, fileName: string | null | undefined) {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = normalizeHtmlDownloadName(fileName);
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

function normalizeHtmlDownloadName(fileName: string | null | undefined) {
  const trimmed = (fileName ?? "").trim();
  if (!trimmed) return "trustedKnowledge-export.html";
  return /\.html?$/i.test(trimmed) ? trimmed : `${trimmed}.html`;
}

function formatInlineMarkdown(value: string, options: MarkdownRenderOptions = {}) {
  const codeSegments: string[] = [];
  const mathSegments: string[] = [];
  let source = value.replace(/`([^`]+)`/g, (_match, code: string) => {
    const index = codeSegments.push(`<code>${escapeHtml(code)}</code>`) - 1;
    return `${INLINE_CODE_MARKER_PREFIX}${index}${INLINE_CODE_MARKER_SUFFIX}`;
  });
  source = replaceInlineMath(source, (formula) => {
    const index = mathSegments.push(renderLatex(formula, false)) - 1;
    return `${INLINE_MATH_MARKER_PREFIX}${index}${INLINE_MATH_MARKER_SUFFIX}`;
  });
  let html = escapeHtml(source);

  html = html
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_match, alt: string, src: string) => {
      if (options.privateContent) return `${escapeHtml(alt)}（图片已禁用）`;
      const safeSrc = sanitizeMarkdownUrl(src);
      if (!safeSrc) return alt;
      const safeAlt = escapeAttribute(alt);
      return `<img src="${escapeAttribute(safeSrc)}" alt="${safeAlt}" loading="lazy" />`;
    })
    .replace(/\[([^\]]+)]\(([^)\s]+)\)/g, (_match, label: string, href: string) => {
      const safeHref = sanitizeMarkdownUrl(href);
      if (options.privateContent && !/^(https?:\/\/|mailto:)/i.test(safeHref)) return label;
      return safeHref ? `<a href="${escapeAttribute(safeHref)}" target="_blank" rel="noreferrer">${label}</a>` : label;
    })
    .replace(/~~([^~]+)~~/g, "<del>$1</del>")
    // Underline is not CommonMark. `++text++` is the documented project extension.
    .replace(/\+\+([^+]+)\+\+/g, "<u>$1</u>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_]+)__/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
    // A single underscore inside an identifier or filename is literal text, not emphasis.
    // Keep `_emphasis_` for standalone Markdown while leaving `foo_bar_baz` intact.
    .replace(/(^|[^\p{L}\p{N}_])_([^\s_](?:[^_\n]*[^\s_])?)_(?![\p{L}\p{N}_])/gu, "$1<em>$2</em>");

  return html
    .replace(INLINE_CODE_MARKER_PATTERN, (_match, index: string) => codeSegments[Number(index)] ?? "")
    .replace(INLINE_MATH_MARKER_PATTERN, (_match, index: string) => mathSegments[Number(index)] ?? "");
}

function getMathBlockOpeningDelimiter(line: string) {
  if (line.startsWith("$$")) return "$$";
  if (line.startsWith("\\[")) return "\\[";
  return null;
}

function extractSingleLineMathBlock(line: string, openingDelimiter: string, closingDelimiter: string) {
  if (!line.startsWith(openingDelimiter)) return null;
  const lastDelimiterIndex = line.lastIndexOf(closingDelimiter);
  if (lastDelimiterIndex < openingDelimiter.length) return null;
  return line.slice(openingDelimiter.length, lastDelimiterIndex).trim();
}

function renderLatexBlock(value: string) {
  const normalized = value.replace(/\r\n/g, "\n").trim();
  if (!normalized) return "";
  return `<div class="tk-math-block"><div class="tk-math-content">${renderLatex(normalized, true)}</div></div>`;
}

function renderLatex(value: string, displayMode: boolean) {
  try {
    return katex.renderToString(value, { displayMode, throwOnError: false, trust: false });
  } catch {
    return `<code class="tk-math-error">${escapeHtml(value)}</code>`;
  }
}

function replaceInlineMath(value: string, replace: (formula: string) => string) {
  let result = "";
  let index = 0;
  while (index < value.length) {
    const isDollarMath = value[index] === "$" && value[index + 1] !== "$" && !isEscapedCharacter(value, index);
    const isParenthesisMath = value[index] === "\\" && value[index + 1] === "(" && !isEscapedCharacter(value, index);
    if (!isDollarMath && !isParenthesisMath) {
      result += value[index++];
      continue;
    }
    const openingLength = isParenthesisMath ? 2 : 1;
    let end = index + openingLength;
    if (isParenthesisMath) {
      while (end < value.length && !(value[end] === "\\" && value[end + 1] === ")" && !isEscapedCharacter(value, end))) end += 1;
    } else {
      while (end < value.length && (value[end] !== "$" || isEscapedCharacter(value, end))) end += 1;
    }
    const formula = value.slice(index + openingLength, end);
    if (end >= value.length || !formula || formula.includes("\n")) {
      result += value[index++];
      continue;
    }
    result += replace(formula);
    index = end + (isParenthesisMath ? 2 : 1);
  }
  return result;
}

function isEscapedCharacter(value: string, index: number) {
  let slashCount = 0;
  for (let cursor = index - 1; cursor >= 0 && value[cursor] === "\\"; cursor -= 1) slashCount += 1;
  return slashCount % 2 === 1;
}

function isMarkdownTableHeader(line: string) {
  const trimmed = line.trim();
  return trimmed.includes("|") && parseMarkdownTableCells(trimmed).length > 1;
}

function isMarkdownHorizontalRule(line: string) {
  return /^(?: {0,3})(?:\*[ \t]*){3,}$/.test(line) || /^(?: {0,3})(?:-[ \t]*){3,}$/.test(line) || /^(?: {0,3})(?:_[ \t]*){3,}$/.test(line);
}

function isMarkdownTableDelimiter(line: string) {
  const cells = parseMarkdownTableCells(line);
  return cells.length > 1 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()));
}

function isMarkdownTableRow(line: string) {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.includes("|")) return false;
  if (/^```/.test(trimmed)) return false;
  return parseMarkdownTableCells(trimmed).length > 1;
}

function parseMarkdownTableAlignments(line: string) {
  return parseMarkdownTableCells(line).map((cell) => {
    const trimmed = cell.trim();
    if (trimmed.startsWith(":") && trimmed.endsWith(":")) return "center";
    if (trimmed.endsWith(":")) return "right";
    if (trimmed.startsWith(":")) return "left";
    return "";
  });
}

function parseMarkdownTableCells(line: string) {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";

  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index];
    if (char === "\\" && trimmed[index + 1] === "|") {
      current += "|";
      index += 1;
      continue;
    }
    if (char === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }

  cells.push(current.trim());
  return cells;
}

function renderMarkdownTable(headers: string[], alignments: string[], rows: string[][], options: MarkdownRenderOptions = {}) {
  const normalizeCellCount = (cells: string[]) =>
    Array.from({ length: headers.length }, (_value, index) => cells[index] ?? "");
  const renderAlignment = (alignment: string) => (alignment ? ` data-align="${alignment}"` : "");

  const headerHtml = normalizeCellCount(headers)
    .map((cell, index) => `<th${renderAlignment(alignments[index] ?? "")}>${formatInlineMarkdown(cell, options)}</th>`)
    .join("");

  const bodyHtml = rows
    .map((row) => {
      const cells = normalizeCellCount(row)
        .map((cell, index) => `<td${renderAlignment(alignments[index] ?? "")}>${formatInlineMarkdown(cell, options)}</td>`)
        .join("");
      return `<tr>${cells}</tr>`;
    })
    .join("");

  return `<div class="tk-table-wrapper"><table><thead><tr>${headerHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`;
}

const INLINE_CODE_MARKER_PREFIX = "TKMDINLINECODE";
const INLINE_CODE_MARKER_SUFFIX = "ENDTK";
const INLINE_CODE_MARKER_PATTERN = new RegExp(`${INLINE_CODE_MARKER_PREFIX}(\\d+)${INLINE_CODE_MARKER_SUFFIX}`, "g");
const INLINE_MATH_MARKER_PREFIX = "TKMDINLINEMATH";
const INLINE_MATH_MARKER_SUFFIX = "ENDTK";
const INLINE_MATH_MARKER_PATTERN = new RegExp(`${INLINE_MATH_MARKER_PREFIX}(\\d+)${INLINE_MATH_MARKER_SUFFIX}`, "g");

function shouldKeepPlaceholderGap(before: string, after: string) {
  return /[A-Za-z0-9)\]]/.test(before) && /[A-Za-z0-9([]/.test(after);
}

function sanitizeMarkdownUrl(value: string) {
  const unescaped = value.replace(/&amp;/g, "&");
  if (/^(https?:|mailto:)/i.test(unescaped)) return unescaped;
  if (unescaped.startsWith("#") || unescaped.startsWith("/")) return unescaped;
  if (unescaped.startsWith("./") || unescaped.startsWith("../")) return unescaped;
  if (/^[^:/?#\s][^\s]*$/.test(unescaped)) return unescaped;
  return "";
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttribute(value: string) {
  return escapeHtml(value).replace(/`/g, "&#96;");
}

import katex from "katex";
import katexCss from "katex/dist/katex.min.css?inline";
