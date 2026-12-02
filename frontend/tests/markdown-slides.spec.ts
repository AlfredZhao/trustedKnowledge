import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { build } from "vite";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { mockPresentationFullscreen, presentationLayout } from "./slide-presentation.helpers";

const output = path.resolve("node_modules/.cache/slides-browser-build");
const extensions: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".svg": "image/svg+xml" };

test.beforeAll(async () => {
  await build({ logLevel: "error", build: { outDir: output, rollupOptions: { input: { main: path.resolve("index.html"), fixture: path.resolve("tests/markdown-slides.html") } } } });
});

async function routeBuild(context: BrowserContext) {
  await context.addInitScript(() => {
    localStorage.setItem("trustedKnowledge.apiKey", "test-session");
    localStorage.setItem("trustedKnowledge.authUser", JSON.stringify({ username: "slide-tester" }));
  });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/image.svg") {
      await new Promise((resolve) => setTimeout(resolve, 800));
      return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="1200"><rect width="1800" height="1200" fill="#3d998f"/><text x="60" y="140" font-size="80">Delayed image</text></svg>' });
    }
    if (url.pathname === "/api/markdown/office/limits") return route.fulfill({ json: {
      max_assets: 64, max_asset_bytes: 4_000_000, max_total_bytes: 48_000_000, max_total_pixels: 128_000_000,
      max_body_bytes: 56_000_000, max_output_bytes: 64_000_000, max_job_seconds: 90, client_timeout_seconds: 180,
    } });
    if (url.pathname === "/api/markdown/office/preview") {
      const payload = route.request().postDataJSON() as any;
      const blocks = payload.source.blocks.filter((block: any) => block.runs?.length).slice(0, 8);
      return route.fulfill({ json: {
        pages: [{ layout: "content", title: blocks[0]?.runs?.[0]?.text || "正文", elements: blocks.map((block: any, index: number) => ({
          kind: "text", name: `block-${index}`, block: block.id, x: 60, y: 30 + index * 64, w: 820, h: 56,
          size: index ? 20 : 30, bold: block.type === "heading", runs: block.runs,
        })) }], decorations: { cover: [], content: [] }, fonts: { latin: "Arial", east_asia: "Arial", code: "monospace" },
        colors: { text: "312D2A", paper: "FCFBFA", accent: "C74634", table_header: "312D2A", table_alternate: "F4F1ED" },
        copyright: "", footer: "", warnings: [],
      } });
    }
    const relative = url.pathname === "/" ? (url.searchParams.has("markdown_slides") ? "index.html" : "tests/markdown-slides.html") : decodeURIComponent(url.pathname.slice(1));
    const file = path.resolve(output, relative);
    if (!file.startsWith(`${output}${path.sep}`)) return route.abort();
    try { await route.fulfill({ body: await readFile(file), contentType: extensions[path.extname(file)] ?? "application/octet-stream" }); }
    catch { await route.fulfill({ status: 404, body: "Not found" }); }
  });
}

test.beforeEach(async ({ context, page }) => {
  await routeBuild(context);
  await page.goto("http://slides.test/");
  await expect(page.getByLabel("测试正文")).toBeVisible();
});

async function loadContent(page: Page, markdown: string, caret = 0) {
  await page.getByLabel("测试正文").fill(markdown);
  await page.getByLabel("测试正文").evaluate((textarea: HTMLTextAreaElement, position) => { textarea.focus(); textarea.setSelectionRange(position, position); }, caret);
}

async function inline(page: Page, markdown: string) {
  await loadContent(page, markdown);
  await page.evaluate(() => { window.open = () => null; });
  await page.getByRole("button", { name: "幻灯片", exact: true }).click();
  await expect(page.locator(".slide-page")).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
}

async function checkLayout(page: Page) {
  const problems = await page.evaluate(() => {
    const errors: string[] = [];
    const screen = document.querySelector<HTMLElement>(".slide-screen")!;
    const viewport = document.querySelector<HTMLElement>(".slide-viewport")!;
    const content = viewport.querySelector<HTMLElement>(".slide-content");
    if (screen.scrollHeight > screen.clientHeight + 2 || screen.scrollWidth > screen.clientWidth + 2) errors.push("screen overflow");
    if (content && content.getBoundingClientRect().height > viewport.clientHeight + 2) errors.push(`content clipped: ${content.getBoundingClientRect().height} > ${viewport.clientHeight}`);
    if (viewport.scrollWidth > viewport.clientWidth + 2) errors.push("horizontal overflow");
    for (const button of screen.querySelectorAll<HTMLElement>(".slide-header button,.slide-footer button,.slide-footer input")) {
      const rect = button.getBoundingClientRect();
      if (rect.x < 0 || rect.y < 0 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1) errors.push(`control unreachable: ${button.textContent}`);
    }
    return errors;
  });
  expect(problems).toEqual([]);
}

test("manual separators never split code, formulas or comments", async ({ page }) => {
  const result = await page.evaluate(() => {
    const { prepareMarkdownSlides: prepare } = (window as any).slidesTest;
    const code = "# 标题\n\n```md\n## 示例标题\n<!-- slide -->\n```\n\n$$\n<!-- slide -->\n$$\n\n<!--\n<!-- slide -->\n\n<!-- slide -->\n下一页";
    const slashMath = "\\[\n<!-- slide -->\n\\]\n\n<!-- slide -->\n下一页";
    return { explicit: prepare(code), slashMath: prepare(slashMath), headings: prepare("# A\n\n## B\n\n```\n## not a heading\n```"), rule: prepare("正文\n\n---\n\n正文") };
  });
  expect(result.explicit.breaks).toEqual([14]);
  expect(result.explicit.markdown).toContain("## 示例标题\n<!-- slide -->");
  expect(result.slashMath.breaks).toEqual([4]);
  expect(result.slashMath.markdown).toContain("\\[\n<!-- slide -->\n\\]");
  expect(result.headings.breaks).toEqual([0, 2]);
  expect(result.rule.breaks).toEqual([]);
});

test("cursor preview positions the visible responsive preview at the editor source line", async ({ page }) => {
  const markdown = Array.from({ length: 80 }, (_value, index) => `## 段落 ${index}\n\n正文 ${index}`).join("\n\n");
  const caret = markdown.indexOf("正文 60");
  const sourceLine = markdown.slice(0, caret).split("\n").length - 1;
  await loadContent(page, markdown, caret);
  await page.getByRole("button", { name: "光标预览" }).click();

  const previewScroll = page.getByTestId("preview-scroll");
  const target = previewScroll.locator(`[data-markdown-source-start="${sourceLine}"]`);
  await expect(target).toHaveCount(1);
  await expect.poll(() => previewScroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  const position = await target.evaluate((element) => {
    const targetRect = element.getBoundingClientRect();
    const scrollRect = element.closest<HTMLElement>("[data-testid='preview-scroll']")!.getBoundingClientRect();
    return { top: targetRect.top, bottom: targetRect.bottom, scrollTop: scrollRect.top, scrollBottom: scrollRect.bottom };
  });
  expect(position.top).toBeGreaterThanOrEqual(position.scrollTop);
  expect(position.bottom).toBeLessThanOrEqual(position.scrollBottom);
});

test("LaTeX backslash delimiters and table commands render through the shared Markdown pipeline", async ({ page }) => {
  const result = await page.evaluate(() => {
    const { markdownToHtml } = (window as any).slidesTest;
    const markdown = [
      "设长方体三条相邻棱长为 \\(a,b,c\\)。",
      "", "\\[", "V=abc", "\\]", "",
      "全面积记作 \\(F\\)：", "", "\\[F=2(ab+bc+ac)\\]", "",
      "| 名称 | 公式 |", "| --- | --- |", "| 分数 | $\\frac{1}{2}$ |", "| 面积 | \\(F=2(ab+bc+ac)\\) |", "",
      "行内代码 `\\(not math\\)`。",
    ].join("\n");
    const container = document.createElement("div");
    container.innerHTML = markdownToHtml(markdown);
    return {
      formulas: container.querySelectorAll(".katex").length,
      blocks: container.querySelectorAll(".tk-math-block").length,
      tableFormulas: container.querySelectorAll("td .katex").length,
      errors: container.querySelectorAll(".katex-error,.tk-math-error").length,
      code: container.querySelector("code")?.textContent,
    };
  });
  expect(result).toEqual({ formulas: 6, blocks: 2, tableFormulas: 2, errors: 0, code: String.raw`\(not math\)` });
});

test("shared reader preserves nested list structure for default reading and Office source", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { markdownToHtml } = (window as any).slidesTest;
    const { prepareOfficeSource } = (window as any).officeTest;
    const markdown = "# 嵌套列表\n\n1. 父级一\n   - 子级一\n     3. 三级从三开始\n   - 子级二\n2. 父级二";
    const container = document.createElement("div");
    container.innerHTML = markdownToHtml(markdown, { sourceMap: true });
    const source = await prepareOfficeSource(markdown, new AbortController().signal, () => undefined, {
      max_assets: 64, max_asset_bytes: 4_000_000, max_total_bytes: 48_000_000, max_total_pixels: 128_000_000,
      max_body_bytes: 56_000_000, max_output_bytes: 64_000_000, max_job_seconds: 90, client_timeout_seconds: 180,
    });
    return {
      topItems: container.querySelectorAll(":scope > div > ol > li").length,
      nested: container.querySelector("ol > li > ul > li > ol[start='3'] > li")?.textContent,
      blocks: source.blocks.filter((block: any) => block.list).map((block: any) => [block.list, block.listLevel, block.prefix, block.runs.map((run: any) => run.text || "").join("")]),
    };
  });
  expect(result.topItems).toBe(2);
  expect(result.nested).toBe("三级从三开始");
  expect(result.blocks).toEqual([
    ["ol", 0, "1. ", "父级一"], ["ul", 1, "• ", "子级一"], ["ol", 2, "3. ", "三级从三开始"], ["ul", 1, "• ", "子级二"], ["ol", 0, "2. ", "父级二"],
  ]);
});

test("third-level topics start separately and keep their first paragraph in default slides", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { prepareMarkdownSlides, paginateMarkdownSlides, markdownToHtml } = (window as any).slidesTest;
    const markdown = "# 总览\n\n### ① 当前问题\n第一小节正文。\n\n### ② 解决方案\n第二小节正文。";
    const source = document.createElement("div");
    const measure = document.createElement("div");
    for (const node of [source, measure]) { node.className = "markdown-preview slide-content"; node.style.width = "550px"; node.style.setProperty("--slide-height", "300px"); document.body.append(node); }
    const prepared = prepareMarkdownSlides(markdown);
    source.innerHTML = markdownToHtml(prepared.markdown, { sourceMap: true });
    const slides = await paginateMarkdownSlides(source, measure, 550, 300, prepared.breaks);
    const sections = slides.map((slide: any) => {
      const page = document.createElement("div"); page.innerHTML = slide.detailHtml;
      return { headings: Array.from(page.querySelectorAll("h3"), node => node.textContent), text: page.textContent };
    }).filter((page: any) => page.headings.length);
    source.remove(); measure.remove();
    return sections;
  });
  expect(result).toEqual([
    { headings: ["① 当前问题"], text: "① 当前问题第一小节正文。" },
    { headings: ["② 解决方案"], text: "② 解决方案第二小节正文。" },
  ]);
});

test("a later third-level topic does not join a continuation page of the previous topic", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { prepareMarkdownSlides, paginateMarkdownSlides, markdownToHtml } = (window as any).slidesTest;
    const first = "第一小节延续内容。".repeat(180);
    const markdown = `# 总览\n\n### ① 当前问题\n${first}\n\n### ② 解决方案\n第二小节正文。`;
    const source = document.createElement("div");
    const measure = document.createElement("div");
    for (const node of [source, measure]) { node.className = "markdown-preview slide-content"; node.style.width = "550px"; node.style.setProperty("--slide-height", "300px"); document.body.append(node); }
    const prepared = prepareMarkdownSlides(markdown);
    source.innerHTML = markdownToHtml(prepared.markdown, { sourceMap: true });
    const slides = await paginateMarkdownSlides(source, measure, 550, 300, prepared.breaks);
    const second = slides.find((slide: any) => slide.detailHtml.includes("② 解决方案"));
    source.remove(); measure.remove();
    return { count: slides.length, second: second?.detailHtml || "" };
  });
  expect(result.count).toBeGreaterThan(2);
  expect(result.second).toContain("② 解决方案");
  expect(result.second).toContain("第二小节正文。");
  expect(result.second).not.toContain("第一小节延续内容。");
});

test("pagination preserves prose, code indentation, lists and every table row without scrolling", async ({ page }) => {
  const prose = "长段落里的加粗文字和链接必须完整保留。😀".repeat(180);
  const code = Array.from({ length: 90 }, (_, index) => `    print(${index})  # keep indentation`).join("\n");
  const markdown = `# 内容\n\n**${prose}**\n\n\`\`\`python\n${code}\n\`\`\`\n\n${Array.from({ length: 40 }, (_, index) => `${index + 1}. 列表${index}`).join("\n")}\n\n| 编号 | 内容 |\n| --- | --- |\n${Array.from({ length: 45 }, (_, index) => `| ${index} | 单元格${index} |`).join("\n")}`;
  const result = await page.evaluate(async ({ markdown, code }) => {
    const { prepareMarkdownSlides, paginateMarkdownSlides, markdownToHtml } = (window as any).slidesTest;
    await document.fonts.ready;
    const source = document.createElement("div");
    const measure = document.createElement("div");
    for (const node of [source, measure]) { node.className = "markdown-preview slide-content"; node.style.width = "550px"; node.style.setProperty("--slide-height", "300px"); document.body.append(node); }
    const prepared = prepareMarkdownSlides(markdown);
    source.innerHTML = markdownToHtml(prepared.markdown, { sourceMap: true });
    const slides = await paginateMarkdownSlides(source, measure, 550, 300, prepared.breaks);
    const container = document.createElement("div");
    container.innerHTML = slides.map((slide: any) => slide.detailHtml).join("");
    const heights = slides.map((slide: any) => { measure.innerHTML = slide.html; return measure.getBoundingClientRect().height; });
    const result = { count: slides.length, code: Array.from(container.querySelectorAll("pre code"), (node) => node.textContent).join(""), prose: Array.from(container.querySelectorAll("p"), (node) => node.textContent).join(""), items: container.querySelectorAll("li").length, rows: container.querySelectorAll("tbody tr").length, scaled: slides.filter((slide: any) => slide.scaled).length, maxHeight: Math.max(...heights), originalCodeLength: code.length };
    source.remove(); measure.remove();
    return result;
  }, { markdown, code });
  expect(result.count).toBeGreaterThan(10);
  expect(result.code).toBe(code);
  expect(result.prose).toBe(prose);
  expect(result.items).toBe(40);
  expect(result.rows).toBe(45);
  expect(result.scaled).toBe(0);
  expect(result.maxHeight).toBeLessThanOrEqual(300);
});

test("strikethrough and underline render in previews and are retained by Office source", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { markdownToHtml } = (window as any).slidesTest;
    const { prepareOfficeSource } = (window as any).officeTest;
    const markdown = "# 标题 ~~旧标题~~ ++新标题++\n\n正文含 ~~删除文字~~ 和 ++下划线文字++。";
    const html = markdownToHtml(markdown);
    const source = await prepareOfficeSource(
      markdown,
      new AbortController().signal,
      () => undefined,
      { max_assets: 64, max_asset_bytes: 4_000_000, max_total_bytes: 48_000_000, max_total_pixels: 128_000_000, max_body_bytes: 56_000_000, max_output_bytes: 64_000_000, max_job_seconds: 90, client_timeout_seconds: 180 },
    );
    return { html, runs: source.blocks.flatMap((block: any) => block.runs ?? []) };
  });
  expect(result.html).toContain("<del>旧标题</del>");
  expect(result.html).toContain("<u>新标题</u>");
  expect(result.runs).toContainEqual(expect.objectContaining({ text: "删除文字", strike: true }));
  expect(result.runs).toContainEqual(expect.objectContaining({ text: "下划线文字", underline: true }));
});

test("Ctrl or Command plus Shift and Enter opens the active Markdown slideshow", async ({ page, context }) => {
  await loadContent(page, "# 快捷键放映\n\n当前编辑器内容。");
  const popup = context.waitForEvent("page");
  await page.getByLabel("页面筛选").focus();
  await page.keyboard.press("Control+Shift+Enter");
  const slides = await popup;
  await expect(slides.locator("[data-slide-page]")).toContainText("当前编辑器内容");
  await slides.close();
});

test("page-level Markdown save and view shortcuts do not require editor focus", async ({ page }) => {
  await loadContent(page, "# 快捷保存最新正文\n\n不是初始内容。");
  await page.getByLabel("页面筛选").focus();
  await page.keyboard.press("Control+Enter");
  await expect(page.getByTestId("shortcut-state")).toContainText("保存 1 · edit · # 快捷保存最新正文");
  await page.keyboard.press("Control+Backslash");
  await expect(page.getByTestId("shortcut-state")).toContainText("preview");
});

test("desktop opens isolated snapshot; edits and multiple decks cannot overwrite it; refresh and logout", async ({ page, context }) => {
  await loadContent(page, "# 原草稿\n\n未保存的第一篇内容。");
  const firstPromise = context.waitForEvent("page");
  await page.getByRole("button", { name: "幻灯片", exact: true }).click();
  const first = await firstPromise;
  await expect(first.locator(".slide-page")).toHaveAttribute("aria-busy", "false");
  await expect(first.locator("[data-slide-page]")).toContainText("未保存的第一篇内容");
  expect(first.url()).toMatch(/markdown_slides=[a-f0-9]{32}$/);
  expect(first.url()).not.toContain("原草稿");
  await loadContent(page, "# 原草稿已更新\n\n刷新后应显示的新内容。");
  await first.getByRole("button", { name: "刷新内容", exact: true }).click();
  await expect(first.locator("[data-slide-page]")).toContainText("刷新后应显示的新内容");
  await expect(first.locator("[data-slide-page]")).not.toContainText("未保存的第一篇内容");
  await loadContent(page, "# 第二篇\n\n第二篇独立内容。");
  const secondPromise = context.waitForEvent("page");
  await page.getByRole("button", { name: "幻灯片", exact: true }).click();
  const second = await secondPromise;
  await expect(second.locator("[data-slide-page]")).toContainText("第二篇独立内容");
  await first.reload();
  await expect(first.locator("[data-slide-page]")).toContainText("刷新后应显示的新内容");
  await expect(first.locator("[data-slide-page]")).not.toContainText("第二篇独立内容");
  await checkLayout(first);
  const stored = await first.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(stored).not.toContain("刷新后应显示的新内容");
  await page.evaluate(() => { localStorage.removeItem("trustedKnowledge.apiKey"); });
  await expect(first.getByRole("status")).toContainText("失效");
  await expect(second.getByRole("status")).toContainText("失效");
  await expect(first.locator("[data-slide-page]")).toHaveCount(0);
});

test("AIBS refresh rebuilds the preview and reports completion", async ({ page, context }) => {
  await loadContent(page, "# AIBS 原内容\n\n刷新前正文。");
  const popup = context.waitForEvent("page");
  await page.getByRole("button", { name: "幻灯片", exact: true }).click();
  const slides = await popup;
  await slides.getByLabel("演示模板").selectOption("aibs");
  await expect(slides.getByRole("status")).toContainText("固定 16:9");
  await expect(slides.locator(".office-main")).toContainText("刷新前正文");

  await loadContent(page, "# AIBS 新内容\n\n刷新后的正文。");
  await slides.getByRole("button", { name: "刷新内容", exact: true }).click();
  await expect(slides.getByRole("status")).toContainText("固定 16:9");
  await expect(slides.locator(".office-main")).toContainText("刷新后的正文");
  await expect(slides.locator(".office-main")).not.toContainText("刷新前正文");
});

test("refresh can read content saved by another tab through the source loader", async ({ page, context }) => {
  await loadContent(page, "# 数据库旧内容\n\n打开时正文。");
  const popup = context.waitForEvent("page");
  await page.getByRole("button", { name: "幻灯片", exact: true }).click();
  const slides = await popup;
  await expect(slides.locator("[data-slide-page]")).toContainText("打开时正文");

  await page.evaluate(() => { (window as any).latestSlideMarkdown = "# 数据库新内容\n\n另一个标签页保存后的正文。"; });
  await slides.getByRole("button", { name: "刷新内容", exact: true }).click();
  await expect(slides.locator("[data-slide-page]")).toContainText("另一个标签页保存后的正文");
  await expect(slides.locator("[data-slide-page]")).not.toContainText("打开时正文");
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
  test(`viewport ${viewport.width}x${viewport.height}: keyboard, themes, directory and return`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    const markdown = `# 演示标题\n\n${"用于分页的正文。".repeat(250)}\n\n## 下一章\n\n${"下一章内容。".repeat(150)}`;
    await inline(page, markdown);
    await checkLayout(page);
    await page.screenshot({ path: testInfo.outputPath("dark.png") });
    await page.locator(".slide-screen").press("ArrowDown");
    await expect(page.locator("[data-slide-page]")).toHaveAttribute("data-slide-page", "2");
    await checkLayout(page);
    await page.getByRole("button", { name: "切换浅色主题" }).click();
    await expect(page.locator(".slide-page")).toHaveAttribute("aria-busy", "false");
    await checkLayout(page);
    await page.getByRole("button", { name: "目录", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "幻灯片目录", exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("light-directory.png") });
    await page.getByRole("button", { name: "返回放映", exact: true }).press("Escape");
    await expect(page.locator(".slide-panel")).toHaveCount(0);
    await expect(page.locator(".slide-screen")).toBeFocused();
    await expect(page.locator(".slide-page")).toHaveAttribute("aria-busy", "false");
    await page.keyboard.press("ArrowDown");
    await expect(page.locator("[data-slide-page]")).toHaveAttribute("data-slide-page", "3");
    await page.getByRole("button", { name: "返回编辑", exact: true }).click();
    await expect(page.getByLabel("测试正文")).toHaveValue(markdown);
    expect(await page.evaluate(() => document.getElementById("root")!.inert)).toBe(false);
    expect(await page.evaluate(() => document.body.style.overflow)).not.toBe("hidden");
    expect(await page.getByLabel("测试正文").evaluate((textarea: HTMLTextAreaElement) => textarea.selectionStart)).toBe(0);
  });
}

test("late images, Mermaid and math fit; details are an explicit scrollable exception", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await inline(page, "# 图文\n\n![延迟图片](/image.svg)\n\n## 图表\n\n```mermaid\ngraph TD\nA[开始] --> B[结束]\n```\n\n## 公式\n\n$$\n\\frac{1}{2} + \\sqrt{x}\n$$");
  await page.waitForTimeout(1100);
  await expect(page.locator(".slide-page")).toHaveAttribute("aria-busy", "false");
  const count = Number(await page.getByLabel("跳转页码").getAttribute("max"));
  let diagramFound = false;
  let formulaFound = false;
  for (let i = 0; i < count; i++) {
    await checkLayout(page);
    diagramFound ||= await page.locator("[data-slide-page] .markdown-mermaid-render svg").count() > 0;
    formulaFound ||= await page.locator("[data-slide-page] .katex").count() > 0;
    if (await page.locator("[data-slide-page] .markdown-mermaid-render svg").count()) await page.screenshot({ path: testInfo.outputPath("mermaid.png") });
    if (i < count - 1) await page.getByRole("button", { name: "下一页", exact: true }).click();
  }
  expect(diagramFound).toBe(true);
  expect(formulaFound).toBe(true);
  await page.getByRole("button", { name: "展开本页", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "本页详细内容", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "返回放映", exact: true }).click();
  await checkLayout(page);
});

test("desktop PWA stays inline and unsupported fullscreen remains usable", async ({ page, context }) => {
  await page.evaluate(() => { Object.defineProperty(navigator, "standalone", { value: true }); });
  await loadContent(page, "# PWA\n\n独立窗口正文");
  await page.getByRole("button", { name: "幻灯片", exact: true }).click();
  await expect(page.locator(".slide-page")).toHaveAttribute("aria-busy", "false");
  expect(context.pages()).toHaveLength(1);
  await page.evaluate(() => { Element.prototype.requestFullscreen = async () => { throw new Error("denied"); }; });
  await page.getByRole("button", { name: "全屏", exact: true }).click();
  await expect(page.locator(".slide-caption")).toContainText("未允许全屏");
  await checkLayout(page);
});

test.describe("touchscreen landscape", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });
  test("wide mobile screens still open inline without requesting a popup", async ({ page, context }) => {
    await loadContent(page, "# 手机横屏\n\n无需新标签页。");
    await page.getByRole("button", { name: "幻灯片", exact: true }).click();
    await expect(page.locator(".slide-page")).toHaveAttribute("aria-busy", "false");
    expect(context.pages()).toHaveLength(1);
    await expect(page.locator(".slide-caption")).not.toContainText("新标签页未能打开");
    await checkLayout(page);
  });
});

test("indivisible oversized table row is fitted and all original content is available in details", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const cell = "这是不可丢失的单元格。".repeat(220);
  await inline(page, `| 表头 | 备注 |\n| --- | --- |\n| ${cell} | 原始内容 |`);
  await expect(page.locator(".slide-caption")).toContainText("缩放");
  await checkLayout(page);
  await page.getByRole("button", { name: "展开本页", exact: true }).click();
  await expect(page.locator(".slide-detail-content td").first()).toHaveText(cell);
  await page.getByRole("button", { name: "返回放映", exact: true }).press("Tab");
  await expect(page.getByRole("button", { name: "返回放映", exact: true })).toBeFocused();
});

test("broken images and invalid Mermaid preserve navigation and original diagram source", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await inline(page, "# 异常资源\n\n![图片说明](/not-found.png)\n\n```mermaid\nthis is not a diagram\n```\n\n## 正常下一章\n\n可以继续。");
  await expect(page.locator(".slide-caption")).toContainText("图片加载失败");
  await checkLayout(page);
  await page.getByRole("button", { name: "展开本页", exact: true }).click();
  await expect(page.locator(".slide-detail-content [data-mermaid-source]")).toHaveText("this is not a diagram");
  await page.getByRole("button", { name: "返回放映", exact: true }).click();
  await page.locator(".slide-screen").press("End");
  await expect(page.locator("[data-slide-page]")).toContainText("可以继续");
});

test("lazy-load failure returns safely to the unmodified draft", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/\/assets\/MarkdownSlides-.*\.js$/, (route) => route.abort());
  await loadContent(page, "未保存正文");
  await page.getByRole("button", { name: "幻灯片", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("加载失败");
  await page.getByRole("button", { name: "返回", exact: true }).click();
  await expect(page.getByLabel("测试正文")).toHaveValue("未保存正文");
  expect(await page.evaluate(() => document.getElementById("root")!.inert)).toBe(false);
});

test("empty content disabled; unavailable popup falls back; invalid direct link is recoverable", async ({ page }) => {
  await loadContent(page, "   ");
  await expect(page.getByRole("button", { name: "幻灯片", exact: true })).toBeDisabled();
  await inline(page, "正文");
  await expect(page.locator(".slide-caption")).toContainText("新标签页未能打开");
  await page.getByRole("button", { name: "返回编辑", exact: true }).click();
  await page.goto("http://slides.test/?markdown_slides=invalid");
  await expect(page.getByRole("status")).toContainText("失效");
  await expect(page.getByRole("button", { name: "返回工作台" })).toBeVisible();
});

test("resizing keeps the current reading location rather than returning to page one", async ({ page }) => {
  await inline(page, `# 开头\n\n正文\n\n## 中间章节\n\n${"中间章节正文。".repeat(350)}\n\n## 尾声\n\n最后一章。`);
  await page.locator(".slide-screen").press("End");
  await expect(page.locator("[data-slide-page]")).toContainText("最后一章");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".slide-page")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("[data-slide-page]")).toContainText("最后一章");
  await checkLayout(page);
});

for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
  for (const theme of ["dark", "light"]) {
    test(`pure presentation reader ${size.width}x${size.height} ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize(size);
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await mockPresentationFullscreen(page, "denied");
      await inline(page, "# 开头\n\n第一章。\n\n## 中间\n\n第二章。\n\n## 尾声\n\n最后一章。");
      await checkLayout(page);
      await page.locator(".slide-screen").press("End");
      await page.getByRole("button", { name: "幻灯片全屏", exact: true }).click();
      await expect(page.locator(".slide-screen")).toHaveClass(/slide-presenting/);
      await expect(page.locator(".slide-page")).toHaveAttribute("aria-busy", "false");
      await expect(page.locator("[data-slide-page]")).toContainText("最后一章");
      await expect(page.locator(".slide-presentation-hint")).toContainText("未允许全屏");
      await presentationLayout(page); await checkLayout(page);
      await page.screenshot({ path: testInfo.outputPath("pure-reader.png") });
      const dimensions = await page.locator(".slide-viewport").boundingBox();
      const count = await page.locator(".slide-presentation-count").textContent();
      await page.mouse.move(1, 1);
      await expect(page.locator(".slide-presentation-controls")).toHaveAttribute("data-visible", "false", { timeout: 6000 });
      expect(await page.locator(".slide-viewport").boundingBox()).toEqual(dimensions);
      expect(await page.locator(".slide-presentation-count").textContent()).toBe(count);
      await page.keyboard.press("ArrowLeft");
      await expect(page.locator("[data-slide-page]")).toContainText("第二章");
      await expect(page.locator(".slide-presentation-controls")).toHaveAttribute("data-visible", "false");
      await page.keyboard.press("ArrowRight");
      await expect(page.locator("[data-slide-page]")).toContainText("最后一章");
      await expect(page.locator(".slide-presentation-controls")).toHaveAttribute("data-visible", "false");
      const screen = await page.locator(".slide-screen").boundingBox();
      if (!screen) throw new Error("slide screen has no bounds");
      await page.mouse.move(screen.x + screen.width / 2, screen.y + screen.height / 2);
      await expect(page.locator(".slide-presentation-controls")).toHaveAttribute("data-visible", "false");
      await page.mouse.move(screen.x + screen.width / 2, screen.y + screen.height - 8);
      await expect(page.locator(".slide-presentation-controls")).toHaveAttribute("data-visible", "true");
      await page.mouse.move(1, 1);
      await expect(page.locator(".slide-presentation-controls")).toHaveAttribute("data-visible", "false");
      await page.keyboard.press("Tab");
      await expect(page.locator(".slide-presentation-controls")).toHaveAttribute("data-visible", "true");
      await expect(page.getByRole("button", { name: "上一页", exact: true })).toBeFocused();
      await page.getByRole("button", { name: "目录", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "幻灯片目录", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "返回放映", exact: true }).press("Escape");
      await expect(page.locator(".slide-screen")).toHaveClass(/slide-presenting/);
      await page.getByRole("button", { name: "展开本页", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "本页详细内容", exact: true })).toContainText("最后一章");
      await page.getByRole("button", { name: "返回放映", exact: true }).click();
      await page.mouse.move(screen.x + screen.width / 2, screen.y + screen.height - 8);
      await expect(page.locator(".slide-presentation-controls")).toHaveAttribute("data-visible", "true");
      await page.getByRole("button", { name: "退出放映", exact: true }).click();
      await expect(page.locator(".slide-screen")).not.toHaveClass(/slide-presenting/);
      await expect(page.locator(".slide-page")).toHaveAttribute("aria-busy", "false");
      await expect(page.locator("[data-slide-page]")).toContainText("最后一章");
      await checkLayout(page);
      await page.getByRole("button", { name: "返回编辑", exact: true }).click();
      await expect(page.getByLabel("测试正文")).toContainText("最后一章");
    });
  }
}

test("pure presentation fullscreen ownership, native exit and late request resolution", async ({ page }) => {
  await inline(page, "# 第一页\n\n正文。\n\n## 第二页\n\n下一页。");
  await mockPresentationFullscreen(page);
  await page.getByRole("button", { name: "全屏", exact: true }).click();
  await page.getByRole("button", { name: "幻灯片全屏", exact: true }).click();
  await page.getByRole("button", { name: "退出放映", exact: true }).click();
  await expect(page.getByRole("button", { name: "退出全屏", exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).presentationFullscreen.requests)).toBe(1);
  await page.getByRole("button", { name: "退出全屏", exact: true }).click();
  await page.getByRole("button", { name: "幻灯片全屏", exact: true }).click();
  await page.locator(".slide-screen").press("Escape");
  await expect(page.locator(".slide-screen")).not.toHaveClass(/slide-presenting/);
  expect(await page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  await page.getByRole("button", { name: "幻灯片全屏", exact: true }).click();
  await page.evaluate(() => document.exitFullscreen());
  await page.locator(".slide-screen").press("Escape");
  await expect(page.locator(".slide-screen")).toBeVisible();
  await expect(page.locator(".slide-screen")).not.toHaveClass(/slide-presenting/);
  await mockPresentationFullscreen(page, "pending");
  await page.getByRole("button", { name: "幻灯片全屏", exact: true }).click();
  await page.getByRole("button", { name: "退出放映", exact: true }).click();
  await page.evaluate(() => (window as any).presentationFullscreen.resolve());
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  await expect(page.locator(".slide-screen")).not.toHaveClass(/slide-presenting/);
  await mockPresentationFullscreen(page, "pending");
  await page.getByRole("button", { name: "幻灯片全屏", exact: true }).click();
  await page.getByRole("button", { name: "退出放映", exact: true }).click();
  await page.getByRole("button", { name: "返回编辑", exact: true }).click();
  await page.evaluate(() => (window as any).presentationFullscreen.resolve());
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  await expect(page.locator(".slide-screen")).toHaveCount(0);
});

test("pure presentation empty content keeps exit reachable and disables entry", async ({ page }) => {
  await inline(page, "<!-- slide -->");
  await expect(page.getByRole("button", { name: "幻灯片全屏", exact: true })).toBeDisabled();
  await expect(page.getByRole("status")).toContainText("暂无可放映");
  await page.getByRole("button", { name: "返回编辑", exact: true }).click();
  await expect(page.getByLabel("测试正文")).toHaveValue("<!-- slide -->");
});

test("pure presentation real browser fullscreen returns to preview without closing it", async ({ page }) => {
  await inline(page, "# 原生全屏\n\n可返回预览。");
  await page.getByRole("button", { name: "幻灯片全屏", exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === document.querySelector(".slide-screen"))).toBe(true);
  await expect(page.locator(".slide-page")).toHaveAttribute("aria-busy", "false");
  await presentationLayout(page);
  await page.evaluate(() => document.exitFullscreen());
  await expect(page.locator(".slide-screen")).not.toHaveClass(/slide-presenting/);
  await expect(page.getByRole("button", { name: "幻灯片全屏", exact: true })).toBeVisible();
});

test.describe("pure presentation touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 568 } });
  test("unsupported fullscreen, touch reveal, rotation and page navigation", async ({ page }) => {
    await mockPresentationFullscreen(page, "unsupported");
    await inline(page, "# 开头\n\n第一页。\n\n## 结尾\n\n最后一页。");
    await page.getByRole("button", { name: "幻灯片全屏", exact: true }).tap();
    await expect(page.locator(".slide-page")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator(".slide-presentation-hint")).toContainText("不支持全屏");
    await presentationLayout(page);
    await expect(page.locator(".slide-presentation-controls")).toHaveAttribute("data-visible", "false", { timeout: 6000 });
    await page.locator(".slide-viewport").tap({ position: { x: 30, y: 30 } });
    await expect(page.locator(".slide-presentation-controls")).toHaveAttribute("data-visible", "true");
    await page.getByRole("button", { name: "下一页", exact: true }).tap();
    await expect(page.locator("[data-slide-page]")).toContainText("最后一页");
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(page.locator(".slide-page")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("[data-slide-page]")).toContainText("最后一页");
    await presentationLayout(page); await checkLayout(page);
    await page.locator(".slide-screen").press("Escape");
    await expect(page.getByRole("button", { name: "幻灯片全屏", exact: true })).toBeVisible();
  });
});
