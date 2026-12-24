import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { build } from "vite";
import { readFile, writeFile, mkdir, mkdtemp } from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { assertOfficeAssetCount, assertOfficeAssetSize } from "../src/utils/officeAssetLimits";
import type { OfficeAsset, OfficeLimits } from "../src/utils/officeTypes";
import { mockPresentationFullscreen, presentationLayout } from "./slide-presentation.helpers";

const serverLimits: OfficeLimits = { max_assets: 64, max_asset_bytes: 4_000_000, max_total_bytes: 48_000_000, max_total_pixels: 128_000_000, max_body_bytes: 56_000_000, max_output_bytes: 64_000_000, max_job_seconds: 90, client_timeout_seconds: 180 };
const legacyLimits = { ...serverLimits, max_assets: 24, max_total_bytes: 12_000_000 };
const exec = promisify(execFile);
const output = path.resolve("node_modules/.cache/office-browser-build");
const scratch = path.resolve("node_modules/.cache/office-e2e");
const backend = path.resolve("../backend");
const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".png": "image/png", ".svg": "image/svg+xml" };

test.beforeAll(async () => {
  await build({ logLevel: "error", build: { outDir: output, rollupOptions: { input: { fixture: path.resolve("tests/markdown-slides.html") } } } });
  await mkdir(scratch, { recursive: true });
});

function mockPreview(payload: any) {
  const title = payload.source.blocks.find((block: any) => block.type === "heading")?.runs?.[0]?.text || "正文";
  return { pages: [0, 1].map(index => ({ layout: "content", title, elements: [{ kind: "text", name: `title-${index}`, block: payload.source.blocks[0].id, x: 60, y: 20, w: 840, h: 70, size: 32, runs: [{ text: index ? "第二页" : title }] }] })), decorations: { cover: [], content: [{ x: 860, y: 480, w: 80, h: 40, unsupported: "wmf" }] }, fonts: { latin: "Arial", east_asia: "Noto Sans CJK SC", code: "Consolas" }, colors: { text: "312D2A", paper: "FCFBFA", accent: "C74634", table_header: "312D2A", table_alternate: "F4F1ED" }, copyright: "Template copyright", footer: payload.metadata.footer, warnings: [] };
}

async function routeApp(context: BrowserContext, state: { delay?: number; gate?: Promise<void>; fail?: boolean; unauthorized?: boolean; real?: boolean; limits?: OfficeLimits; limitsFail?: boolean; requests: any[]; downloads: number; external: string[] }) {
  await context.addInitScript(() => {
    localStorage.setItem("trustedKnowledge.apiKey", "office-test-session");
    localStorage.setItem("trustedKnowledge.authUser", JSON.stringify({ username: "office-tester" }));
  });
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== "http://office.test") { state.external.push(url.href); return route.abort(); }
    if (url.pathname.startsWith("/api/markdown/office/")) {
      expect(route.request().headers()["x-api-key"]).toBe("office-test-session");
      if (url.pathname.endsWith("/limits")) {
        return state.limitsFail ? route.fulfill({ status: 503, json: { detail: "配置暂不可用" } }) : route.fulfill({ json: state.limits || serverLimits });
      }
      const payload = route.request().postDataJSON(); state.requests.push(payload);
      if (state.gate) await state.gate;
      if (state.delay) await new Promise(resolve => setTimeout(resolve, state.delay));
      if (state.unauthorized) return route.fulfill({ status: 401, json: { detail: "Expired" } }).catch(() => undefined);
      if (state.fail) return route.fulfill({ status: 422, json: { detail: "表格过宽，请拆分后重试。" } }).catch(() => undefined);
      const kind = url.pathname.endsWith("preview") ? "preview" : url.pathname.split("/").pop()!;
      if (state.real) {
        const dir = await mkdtemp(path.join(scratch, "job-"));
        await writeFile(path.join(dir, "request.json"), JSON.stringify(payload));
        try {
          await exec(process.env.OFFICE_TEST_PYTHON || "python", ["-m", "app.services.office.worker", dir, kind, process.env.TRUSTED_KNOWLEDGE_OFFICE_FONT_PATH || "/usr/share/fonts/google-noto-cjk/NotoSansCJK-Regular.ttc"], { cwd: backend, timeout: 95_000 });
          if (kind !== "preview") state.downloads++;
          return route.fulfill({ contentType: kind === "preview" ? "application/json" : "application/octet-stream", body: await readFile(path.join(dir, kind === "preview" ? "result.json" : `aibs-markdown-proof.${kind}`)), headers: { "Cache-Control": "no-store" } });
        } catch {
          const error = await readFile(path.join(dir, "error.json"), "utf8").catch(() => '{"detail":"隔离测试需要安装后端 Office 依赖与字体。"}');
          return route.fulfill({ status: 422, contentType: "application/json", body: error });
        }
      }
      if (kind === "preview") return route.fulfill({ json: mockPreview(payload) }).catch(() => undefined);
      state.downloads++;
      return route.fulfill({ contentType: "application/octet-stream", body: Buffer.from("PK-office-test") }).catch(() => undefined);
    }
    if (url.pathname.startsWith("/api/media/")) {
      expect(route.request().headers()["x-api-key"]).toBe("office-test-session");
      return route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAFElEQVR4nGM87mbCAANMDEgANwcAQEkBSWl8KwAAAAAASUVORK5CYII=", "base64") });
    }
    const name = url.pathname === "/" ? "tests/markdown-slides.html" : decodeURIComponent(url.pathname.slice(1));
    const file = path.resolve(output, name);
    if (!file.startsWith(output + path.sep)) return route.abort();
    try { return route.fulfill({ contentType: types[path.extname(file)] || "application/octet-stream", body: await readFile(file) }); }
    catch { return route.fulfill({ status: 404, body: "Not found" }); }
  });
}

async function openOffice(page: Page, markdown = "# 可见草稿\n\n只导出这段内容。") {
  await page.goto("http://office.test/");
  await page.getByLabel("测试正文").fill(markdown);
  await page.getByRole("button", { name: "导出", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Markdown 模板与 Office 导出", exact: true })).toBeVisible();
}

async function reachable(page: Page) {
  expect(await page.evaluate(() => {
    const root = document.querySelector(".office-screen")!;
    return Array.from(root.querySelectorAll<HTMLElement>(".slide-header button,.slide-header select,.office-toolbar button,.slide-footer button,.slide-footer input")).filter(node => {
      const rect = node.getBoundingClientRect();
      return rect.left < -1 || rect.top < -1 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1;
    }).map(node => node.textContent || node.getAttribute("aria-label"));
  })).toEqual([]);
}

test("asset limits retain exact boundaries and distinguish count, single and total encoding", () => {
  const asset = (length: number, kind: OfficeAsset["kind"] = "image"): OfficeAsset => ({ id: "test", kind, alt: "测试素材", width: 1, height: 1, data: "A".repeat(length) });
  expect(() => assertOfficeAssetCount(Array(24).fill("formula"), legacyLimits)).not.toThrow();
  expect(() => assertOfficeAssetCount([...Array(23).fill("image"), "mermaid", "formula"], legacyLimits)).toThrow(/共 25 个（图片 23、Mermaid 图 1、公式 1）/);
  const full = asset(4_000_000);
  expect(() => assertOfficeAssetSize([], full, legacyLimits)).not.toThrow();
  expect(() => assertOfficeAssetSize([full, full], full, legacyLimits)).not.toThrow();
  expect(() => assertOfficeAssetSize([], asset(4_000_001, "formula"), legacyLimits)).toThrow(/单个素材编码大小超过限制：第 1 个公式.*4,000,001 字节/);
  expect(() => assertOfficeAssetSize([full, full, full], asset(1, "mermaid"), legacyLimits)).toThrow(/素材总编码大小超过限制.*第 1 个Mermaid 图.*已处理 4 个素材.*12,000,001 字节/);
  expect(() => assertOfficeAssetCount(Array(64).fill("image"), serverLimits)).not.toThrow();
  expect(() => assertOfficeAssetCount(Array(65).fill("image"), serverLimits)).toThrow(/最多 64 个/);
  expect(() => assertOfficeAssetSize(Array(11).fill(full), full, serverLimits)).not.toThrow();
  expect(() => assertOfficeAssetSize(Array(12).fill(full), asset(4), serverLimits)).toThrow(/48,000,004 字节.*48 MB/);
});

test("server policy failure is recoverable and lowered policy rechecks cached assets", async ({ page, context }) => {
  const state = { requests: [] as any[], downloads: 0, external: [] as string[], limitsFail: true, limits: serverLimits };
  await routeApp(context, state);
  const markdown = '# 两张图\n\n' + Array(2).fill('![图](/api/media/abcdefghijklmnopqrstuvwx12345678/content)').join('\n\n');
  await openOffice(page, markdown);
  await expect(page.getByRole('alert')).toContainText('配置暂不可用');
  expect(state.requests).toHaveLength(0);
  state.limitsFail = false;
  await page.getByRole('button', { name: '重新预览' }).click();
  await expect(page.locator('.office-canvas')).toBeVisible();
  await expect(page.locator('.office-notice')).toContainText('64 个素材／总编码 48 MB');
  state.limits = { ...serverLimits, max_assets: 1 };
  await page.getByRole('button', { name: '导出 PPTX', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('最多 1 个');
  expect(state.requests).toHaveLength(1); expect(state.downloads).toBe(0);
});

test("33 images and a three-line mixed title reach the real worker on desktop and mobile", async ({ page, context }, testInfo) => {
  test.setTimeout(120_000);
  const state = { requests: [] as any[], downloads: 0, external: [] as string[], real: true };
  await routeApp(context, state);
  const title = '揭开 Oracle 属性图的神秘面纱：给 DBA 的 GRAPH_TABLE 内部机制指南';
  await openOffice(page, `# ${title}\n\n` + Array(33).fill('![图](/api/media/abcdefghijklmnopqrstuvwx12345678/content)').join('\n\n'));
  await expect(page.locator('.office-canvas')).toBeVisible({ timeout: 60_000 });
  expect(state.requests[0].source.assets).toHaveLength(33);
  await page.getByLabel('跳转页码').fill('1');
  await page.getByLabel('跳转页码').press('Enter');
  const heading = page.locator('.office-canvas-text').first();
  expect((await heading.textContent())?.replace(/\n/g, '')).toBe(title);
  await expect(heading.locator(':scope > div')).toHaveCount(3);
  await expect(heading.locator(':scope > div').first()).toHaveText('揭开 Oracle 属性图的神秘面纱：');
  for (const mobile of [false, true]) {
    if (mobile) {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.getByRole('button', { name: '切换浅色主题' }).click();
    }
    await reachable(page);
    expect(await heading.evaluate(node => node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(mobile ? 'long-title-mobile.png' : 'long-title-desktop.png') });
  }
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 PPTX', exact: true }).click();
  await (await download).saveAs(testInfo.outputPath('33-images-long-title.pptx'));
});

test("a source above the former 12 MB limit can now reach export", async ({ page, context }) => {
  const state = { requests: [] as any[], downloads: 0, external: [] as string[] };
  await routeApp(context, state);
  await context.addInitScript(() => { HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,' + 'A'.repeat(4_000_000); });
  await openOffice(page, '# 大文档\n\n' + Array(4).fill('![图](/api/media/abcdefghijklmnopqrstuvwx12345678/content)').join('\n\n'));
  await expect(page.locator('.office-canvas')).toBeVisible();
  expect(state.requests[0].source.assets.reduce((sum: number, asset: OfficeAsset) => sum + asset.data.length, 0)).toBe(16_000_000);
});

test("AIBS list cards choose metrics, comparisons, code and illustrated steps", async ({ page, context }, testInfo) => {
  await routeApp(context, { requests: [], downloads: 0, external: [], real: true });
  const illustration = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 960; canvas.height = 540;
    const c = canvas.getContext("2d")!;
    c.fillStyle = "#e9f1ef"; c.fillRect(0, 0, 960, 540);
    c.fillStyle = "#315750"; c.font = "bold 36px sans-serif";
    c.fillText("订单处理   /   今日进度", 54, 72);
    ["接收订单", "完成分拣", "确认出库"].forEach((label, i) => {
      const y = 110 + 128 * i;
      c.fillStyle = "#ffffff"; c.fillRect(50, y, 860, 110);
      c.fillStyle = "#315750"; c.fillText(label, 80, y + 66);
      c.fillRect(290, y + 44, 500 - i * 120, 26);
    });
    return canvas.toDataURL().split(",")[1];
  });
  await page.route("**/api/media/*/content", route => route.fulfill({ contentType: "image/png", body: Buffer.from(illustration, "base64") }));
  await openOffice(page, [
    "# 订单处理示例", "## 运行指标", "- 准时率：98%\n- 平均耗时：12 分钟\n- 日订单量：2,400 条",
    "结论：大部分订单已在约定时间内完成。",
    "## 两种处理方式", "- **批量处理** 每天定时汇总，适合常规订单。\n- **实时处理** 收到订单后立即分拣，适合加急订单。",
    "## 今日订单查询", "```sql\nSELECT order_id, status\nFROM orders\nWHERE created_at >= TRUNC(SYSDATE);\n```",
    "说明：仅返回今天零点以来创建的订单编号和当前状态。",
    "## 订单处理流程", "1. 接单：核对配送信息。\n2. 分拣：扫描商品条码。\n3. 出库：登记物流单号。",
    "## 操作演示", "1. **接收订单** 核对配送信息。\n2. **完成分拣** 扫描商品条码。\n3. **确认出库** 登记物流单号。",
    "![今日进度](/api/media/abcdefghijklmnopqrstuvwx12345678/content)",
    ...[false, true].flatMap(explicit => [
      explicit ? "## 手动双栏" : "## 自动图文", ...(explicit ? ["<!-- columns: 40/60 -->"] : []),
      "- **可信数据**：核对来源。\n- **知识检索**：匹配依据。\n- **智能决策**：生成建议。",
      ...(explicit ? ["<!-- column -->"] : []),
      "![平台配图](/api/media/abcdefghijklmnopqrstuvwx12345678/content)",
      ...(explicit ? ["<!-- endcolumns -->"] : []),
    ]),
  ].join("\n\n"));
  const canvas = page.locator(".office-canvas");
  await expect(canvas).toBeVisible({ timeout: 15000 });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, width === 390 ? "dark" : "light");
    for (const [i, role] of ["metric-body", "compare-body", "snippet", "step-body", "step-side", "list-body", "list-body"].entries()) {
      await page.getByLabel("跳转页码").fill(String(i + 2));
      await page.getByLabel("跳转页码").press("Enter");
      await expect(canvas.locator(`[data-office-object$=":${role}"]`)).toHaveCount([3, 2, 1, 3, 3, 3, 3][i]);
      if (i === 0) await expect(canvas.locator('[data-office-object$=":takeaway"]')).toContainText("结论");
      if (i === 2) await expect(canvas.locator('[data-office-object$=":explanation"]')).toContainText("说明");
      if (i === 4) await expect(canvas.getByAltText("今日进度")).toBeVisible();
      if (i >= 5) {
        const picture = canvas.getByRole("img", { name: "平台配图" });
        await expect(picture).toBeVisible();
        const box = (await picture.boundingBox())!;
        const card = (await canvas.locator('[data-office-object$=":list-body"]').first().boundingBox())!;
        expect(card.x + card.width).toBeLessThan(box.x);
        expect(box.width / box.height).toBeCloseTo(16 / 9, 1);
        await expect(canvas).not.toContainText("•");
        expect(await canvas.locator('[data-office-object$=":list-body"]').evaluateAll(nodes =>
          nodes.every(n => {
            const rail = n.previousElementSibling?.getBoundingClientRect();
            const body = n.getBoundingClientRect();
            return rail && Math.abs(rail.right - body.left) < 1 && Math.abs(rail.height - body.height) < 1;
          }))).toBeTruthy();
      }
      expect(await canvas.locator(".office-canvas-text").evaluateAll(nodes =>
        nodes.every(n => n.scrollHeight <= n.clientHeight && n.scrollWidth <= n.clientWidth))).toBeTruthy();
      await reachable(page);
      if (width === 1440) await canvas.screenshot({ path: testInfo.outputPath(role + "-" + i + ".png") });
    }
  }
});

test("AIBS list cards keep numbering and fit desktop and mobile", async ({ page, context }) => {
  await routeApp(context, { requests: [], downloads: 0, external: [], real: true });
  await openOffice(page, "# 方案\n\n## 工作计划\n\n7. 明确目标：确定交付范围与验收标准。\n8. 分工：确认每个阶段的责任人。\n9. 执行：按计划交付。\n10. 验收：核对成果。");
  await expect(page.locator(".office-canvas")).toBeVisible({ timeout: 15000 });
  await page.getByLabel("跳转页码").fill("2");
  await page.getByLabel("跳转页码").press("Enter");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(dark => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, width === 390);
    await expect(page.locator('[data-office-object$=":list-marker"]')).toHaveText(["7.", "8.", "9.", "10."]);
    const bodies = page.locator('[data-office-object$=":step-body"]');
    await expect(bodies).toHaveCount(4);
    await expect(bodies.first()).toHaveCSS("background-color", "rgb(244, 241, 237)");
    const boxes = await bodies.evaluateAll(nodes => nodes.map(n => [n.getBoundingClientRect().x, n.getBoundingClientRect().y, n.scrollHeight <= n.clientHeight && n.scrollWidth <= n.clientWidth]));
    expect(boxes.every(b => b[2])).toBeTruthy();
    expect(boxes[1][0]).toBeGreaterThan(boxes[0][0]);
    expect(boxes[3][1]).toBe(boxes[0][1]);
    await reachable(page);
  }
});

test("AIBS list cards align claims with explanations and keep the summary", async ({ page, context }, testInfo) => {
  await routeApp(context, { requests: [], downloads: 0, external: [], real: true });
  await openOffice(page, `# 汇报

## 01 | 场景 8 最适合展示多分支追溯，场景 1 最适合双方对照

- **看追溯深度，选 O08。** 同一报废事件同时连接工序与工作中心、单片与检测设备。AutoOntology 现有问答没有一道完整覆盖这两条分支。
- **看相同问题如何回答，选 O01 对 A05。** 两者都从报废事件追到检测设备，却找到了不同来源的检测记录。
- **看双方能否查到同一事实，选 O02 对 A09。** 按同一条码查询，报废数量、分类和原因一致。

建议把这三组作为汇报主线。缺少同题记录表示尚未验证，不代表平台做不到。

---`);
  const canvas = page.locator(".office-canvas");
  await expect(canvas).toBeVisible({ timeout: 15000 });
  await page.getByLabel("跳转页码").fill("2");
  await page.getByLabel("跳转页码").press("Enter");
  await expect(canvas.locator('[data-office-object$=":list-label"]')).toHaveCount(3);
  await expect(canvas.locator('[data-office-object$=":takeaway"]')).toContainText("建议把这三组作为汇报主线");
  expect(await canvas.locator(".office-canvas-text").evaluateAll(nodes =>
    nodes.every(n => n.scrollHeight <= n.clientHeight && n.scrollWidth <= n.clientWidth))).toBeTruthy();
  await canvas.screenshot({ path: testInfo.outputPath("list-cards.png") });
  await page.getByRole("button", { name: "展开本页" }).click();
  await expect(page.locator(".office-page-text p").filter({ hasText: "看追溯深度" })).toContainText("• 看追溯深度，选 O08。 同一报废事件");
});

test("AIBS export preserves mixed nested lists as separately indented editable paragraphs", async ({ page, context }) => {
  const state = { requests: [] as any[], downloads: 0, external: [] as string[], real: true };
  await routeApp(context, state);
  await openOffice(page, "# 嵌套列表\n\n1. 父级一\n   - 子级一\n     3. 三级从三开始\n   - 子级二\n2. 父级二");
  await expect(page.locator(".office-canvas")).toBeVisible();
  const lists = state.requests[0].source.blocks.filter((block: any) => block.list);
  expect(lists.map((block: any) => [block.list, block.listLevel, block.prefix, block.runs.map((run: any) => run.text || "").join("")])).toEqual([
    ["ol", 0, "1. ", "父级一"],
    ["ul", 1, "• ", "子级一"],
    ["ol", 2, "3. ", "三级从三开始"],
    ["ul", 1, "• ", "子级二"],
    ["ol", 0, "2. ", "父级二"],
  ]);
  await page.getByLabel("跳转页码").fill("2");
  await page.getByLabel("跳转页码").press("Enter");
  const tree = page.locator('.office-canvas-text[data-office-object*=":tree-"]');
  await expect(tree).toHaveText(["1. 父级一", "子级一", "3. 三级从三开始", "子级二", "2. 父级二"]);
  const [parent, child, leaf, sibling, next] = await tree.evaluateAll(nodes =>
    nodes.map(node => Number.parseFloat((node as HTMLElement).style.left)));
  expect(parent).toBeLessThan(child);
  expect(child).toBeLessThan(leaf);
  expect(child).toBe(sibling);
  expect(parent).toBe(next);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
  test(`asset count diagnostics ${viewport.width}x${viewport.height}: mixed graphics, themes, no fetch, retry`, async ({ page, context }) => {
    const state = { limits: legacyLimits, requests: [] as any[], downloads: 0, external: [] as string[] };
    await routeApp(context, state); await page.setViewportSize(viewport);
    let mediaRequests = 0;
    page.on("request", request => { if (request.url().includes("/api/media/")) mediaRequests++; });
    const markdown = "# 多素材\n\n" + Array(23).fill("![图片](/api/media/abcdefghijklmnopqrstuvwx12345678/content)").join("\n\n") + "\n\n```mermaid\nflowchart LR\n A --> B\n```\n\n$E=mc^2$";
    await openOffice(page, markdown);
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("共 25 个（图片 23、Mermaid 图 1、公式 1）");
    await expect(alert).toContainText("最多 24 个");
    expect(mediaRequests).toBe(0); expect(state.requests).toEqual([]);
    await expect(page.locator(".office-source")).toHaveCount(0);
    for (const light of [false, true]) {
      if (light) await page.getByRole("button", { name: "切换浅色主题" }).click();
      await reachable(page);
      expect(await alert.evaluate(node => {
        const range = document.createRange(); range.setStart(node.firstChild!, 0); range.setEnd(node.firstChild!, 1);
        return range.getBoundingClientRect().top >= node.getBoundingClientRect().top;
      })).toBe(true);
      expect(await alert.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    }
    await page.getByRole("button", { name: "重新预览" }).click();
    await expect(alert).toContainText("素材数量超过限制");
    await page.getByRole("button", { name: "返回编辑", exact: true }).click();
    await expect(page.getByLabel("测试正文")).toHaveValue(markdown);
    await page.getByLabel("测试正文").fill("# 已拆分\n\n保留正文。");
    await page.getByRole("button", { name: "导出", exact: true }).click();
    await expect(page.locator(".office-canvas")).toBeVisible();
  });
}

for (const [size, count, expected] of [[4_000_004, 1, "单个素材编码大小超过限制"], [4_000_000, 4, "素材总编码大小超过限制"]] as const) {
  test(`encoded size diagnostics: ${expected}`, async ({ page, context }) => {
    const state = { limits: legacyLimits, requests: [] as any[], downloads: 0, external: [] as string[] };
    await routeApp(context, state); await page.setViewportSize({ width: 320, height: 568 });
    // Inject encoded sizes only; normal media fetch/decode and source assembly still run.
    await context.addInitScript(length => { HTMLCanvasElement.prototype.toDataURL = () => "data:image/png;base64," + "A".repeat(length); }, size);
    await openOffice(page, "# 编码大小\n\n" + Array(count).fill("![" + "长图片名称".repeat(30) + "](/api/media/abcdefghijklmnopqrstuvwx12345678/content)").join("\n\n"));
    await expect(page.getByRole("alert")).toContainText(expected);
    await expect(page.getByRole("alert")).toContainText("Base64 编码");
    await expect(page.getByRole("alert")).toContainText(count === 1 ? "4,000,004 字节" : "16,000,000 字节");
    await expect(page.locator(".office-source")).toHaveCount(0);
    expect(state.requests).toEqual([]); await reachable(page);
  });
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
  test(`template UI ${viewport.width}x${viewport.height}: themes/loading/dialog/navigation/download`, async ({ page, context }, testInfo) => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const state = { requests: [] as any[], downloads: 0, external: [] as string[], gate };
    await routeApp(context, state); await page.setViewportSize(viewport);
    await openOffice(page);
    try { await expect(page.getByRole("button", { name: "取消处理" })).toBeVisible(); await reachable(page); }
    finally { release(); }
    await expect(page.locator(".office-canvas")).toBeVisible(); await reachable(page);
    await page.screenshot({ path: testInfo.outputPath("template-dark.png") });
    await page.getByRole("button", { name: "切换浅色主题" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.getByRole("button", { name: "下一页", exact: true }).click();
    await expect(page.getByLabel("跳转页码")).toHaveValue("2");
    await page.getByLabel("跳转页码").fill("999"); await page.getByLabel("跳转页码").press("Enter");
    await expect(page.getByLabel("跳转页码")).toHaveValue("2");
    await page.getByLabel("跳转页码").fill("1.5"); await page.getByLabel("跳转页码").press("Enter");
    await expect(page.getByLabel("跳转页码")).toHaveValue("1");
    await page.getByRole("button", { name: "目录", exact: true }).click();
    const directory = page.getByRole("dialog", { name: "模板目录", exact: true });
    await expect(directory).toBeVisible();
    await expect(directory).not.toContainText("（续）");
    await expect(directory.getByRole("button", { name: /可见草稿/ })).toHaveCount(2);
    await page.getByRole("button", { name: "返回放映" }).press("Escape");
    await page.getByRole("button", { name: "展开本页" }).click();
    await expect(page.getByRole("dialog", { name: "本页详细内容", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "返回放映" }).click();
    await page.getByRole("button", { name: "导出设置" }).click();
    await page.getByLabel("副标题（可选）").fill("人工填写的副标题");
    await page.getByLabel("页脚说明 / 保密级别（可选）").fill("内部评审");
    await page.screenshot({ path: testInfo.outputPath("template-light-settings.png") });
    await page.getByRole("button", { name: "应用设置并预览" }).click();
    await expect(page.locator(".office-canvas")).toBeVisible(); await reachable(page);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "导出 DOCX", exact: true }).click();
    expect((await download).suggestedFilename()).toBe("可见草稿.docx");
    expect(state.requests.at(-1).metadata.footer).toBe("内部评审");
    expect(state.external).toEqual([]);
    const stored = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
    expect(stored).not.toContain("只导出这段内容");
    await page.getByRole("button", { name: "返回编辑", exact: true }).click();
    await expect(page.getByLabel("测试正文")).toHaveValue("# 可见草稿\n\n只导出这段内容。");
    await expect(page.getByLabel("测试正文")).toBeFocused();
  });
}

test("empty disabled, masked snapshot only, cancellation and recoverable errors", async ({ page, context }) => {
  const state = { requests: [] as any[], downloads: 0, external: [] as string[], delay: 900, fail: true };
  await routeApp(context, state); await page.goto("http://office.test/");
  await page.getByLabel("测试正文").fill("");
  await expect(page.getByRole("button", { name: "导出", exact: true })).toBeDisabled();
  await page.getByLabel("测试正文").fill("# 脱敏预览\n\n电话：***");
  await page.evaluate(() => { (window as any).originalPrivateContent = "PRIVATE-ORIGINAL-12345"; });
  await page.getByRole("button", { name: "导出", exact: true }).click();
  await expect(page.getByRole("button", { name: "取消处理" })).toBeVisible();
  await expect(page.getByRole("button", { name: "幻灯片全屏", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "取消处理" }).click();
  await expect(page.getByRole("dialog").getByRole("status")).toContainText("取消");
  await page.getByRole("button", { name: "重新预览" }).click();
  await expect(page.getByRole("alert")).toContainText("表格过宽");
  await expect(page.getByRole("button", { name: "幻灯片全屏", exact: true })).toBeDisabled();
  expect(JSON.stringify(state.requests)).not.toContain("PRIVATE-ORIGINAL");
  expect(JSON.stringify(state.requests)).toContain("电话：***");
  state.fail = false; state.delay = 0;
  await page.getByRole("button", { name: "重新预览" }).click();
  await expect(page.locator(".office-canvas")).toBeVisible();
});

test("default reader switches to fixed template and back, preserving original text", async ({ page, context }) => {
  const state = { requests: [] as any[], downloads: 0, external: [] as string[] };
  await routeApp(context, state); await page.goto("http://office.test/");
  await page.evaluate(() => { window.open = () => null; });
  await page.getByRole("button", { name: "幻灯片", exact: true }).click();
  await expect(page.locator(".slide-page")).toHaveAttribute("aria-busy", "false");
  await page.getByLabel("演示模板").selectOption("aibs");
  await expect(page.locator(".office-canvas")).toBeVisible();
  const count = await page.locator(".slide-page-picker span").last().textContent();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator(".slide-page-picker span").last().textContent()).toBe(count);
  await page.getByLabel("演示模板").selectOption("reading");
  await expect(page.locator(".slide-page")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator(".slide-content").first()).toContainText("正文");
});

test("session change during download cannot download a stale private snapshot", async ({ page, context }) => {
  const state = { requests: [] as any[], downloads: 0, external: [] as string[], delay: 0 };
  await routeApp(context, state); await openOffice(page);
  await expect(page.locator(".office-canvas")).toBeVisible();
  state.delay = 300;
  let downloads = 0; page.on("download", () => downloads++);
  await page.getByRole("button", { name: "导出 PPTX" }).click();
  await expect.poll(() => state.requests.length).toBe(2);
  await page.evaluate(() => localStorage.setItem("trustedKnowledge.apiKey", "different-session"));
  await expect(page.locator(".office-screen")).toHaveCount(0);
  expect(downloads).toBe(0);
  expect(await page.locator(".office-source").count()).toBe(0);
});

test("external images fail before fetching and media API credentials never leave the trusted origin", async ({ page, context }) => {
  const state = { requests: [] as any[], downloads: 0, external: [] as string[] };
  await routeApp(context, state);
  await openOffice(page, "# 外链\n\n![private](https://untrusted.example/collect)");
  await expect(page.getByRole("alert")).toContainText("本系统上传");
  expect(state.external).toEqual([]); expect(state.requests).toEqual([]);
});

test("an old export 401 cannot clear a newly switched session", async ({ page, context }) => {
  const state = { requests: [] as any[], downloads: 0, external: [] as string[], delay: 0, unauthorized: false };
  await routeApp(context, state); await openOffice(page);
  await expect(page.locator(".office-canvas")).toBeVisible();
  state.delay = 300; state.unauthorized = true;
  await page.getByRole("button", { name: "导出 DOCX", exact: true }).click();
  await expect.poll(() => state.requests.length).toBe(2);
  await page.evaluate(() => localStorage.setItem("trustedKnowledge.apiKey", "new-valid-session"));
  await expect(page.locator(".office-screen")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("trustedKnowledge.apiKey"))).toBe("new-valid-session");
});

test("real browser IR → bounded Python worker → native PPTX/DOCX, including Mermaid and math", async ({ page, context }, testInfo) => {
  test.setTimeout(120_000);
  const state = { requests: [] as any[], downloads: 0, external: [] as string[], real: true };
  await routeApp(context, state);
  const content = "# 集成验证\n\n这是 **原文**，保留 $E=mc^2$。\n\n![系统图片](/api/media/abcdefghijklmnopqrstuvwx12345678/content)\n\n## 表格\n\n| ID | 内容 |\n| --- | --- |\n| 1 | 保留 |\n\n## 流程\n\n```mermaid\nflowchart LR\n A[输入] --> B[输出]\n```\n\n$$\\frac{1}{2}$$\n\n```python\n    keep_indent = True\n```\n\n全文结束标记。";
  await openOffice(page, content);
  await expect.poll(async () => await page.locator(".office-canvas").count() ? "ready" : await page.getByRole("alert").textContent({ timeout: 100 }).catch(() => "pending"), { timeout: 70_000 }).toBe("ready");
  expect(state.requests[0].source.assets.length).toBe(4);
  expect(state.requests[0].source.assets.every((asset: any) => asset.data.startsWith("iVBOR"))).toBe(true);
  const margins = await page.evaluate(async assets => {
    const results = [];
    for (const asset of assets.filter((item: any) => item.kind === "formula")) {
      const image = new Image(); image.src = `data:image/png;base64,${asset.data}`; await image.decode();
      const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext("2d")!; context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      let left = image.width, right = -1, top = image.height, bottom = -1;
      for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
        const i = (y * image.width + x) * 4;
        if (data[i] < 180 && data[i + 1] < 180 && data[i + 2] < 180 && data[i + 3] > 128) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
      }
      results.push([left, image.width - 1 - right, top, image.height - 1 - bottom, right - left + 1, bottom - top + 1]);
    }
    return results;
  }, state.requests[0].source.assets);
  expect(margins).toHaveLength(2);
  for (const sides of margins) for (const margin of sides) expect(margin).toBeGreaterThanOrEqual(2);
  await page.screenshot({ path: testInfo.outputPath("real-template.png") });
  for (const format of ["PPTX", "DOCX"]) {
    const pending = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByRole("button", { name: `导出 ${format}`, exact: true }).click();
    const download = await pending;
    await download.saveAs(testInfo.outputPath(`actual.${format.toLowerCase()}`));
    const bytes = await readFile(testInfo.outputPath(`actual.${format.toLowerCase()}`));
    expect(bytes.subarray(0, 2).toString()).toBe("PK");
    await expect(page.getByRole("button", { name: `导出 ${format}`, exact: true })).toBeEnabled();
  }
  expect(state.external).toEqual([]);
});

for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
  for (const theme of ["dark", "light"]) {
    test(`pure presentation AIBS ${size.width}x${size.height} ${theme}`, async ({ page, context }, testInfo) => {
      const state = { requests: [] as any[], downloads: 0, external: [] as string[] };
      await routeApp(context, state);
      await page.setViewportSize(size);
      await openOffice(page);
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await expect(page.locator(".office-canvas")).toBeVisible();
      await expect(page.locator(".office-canvas")).not.toContainText("wmf");
      await reachable(page);
      await mockPresentationFullscreen(page, "denied");
      await page.locator(".office-screen").press("End");
      await expect(page.locator(".office-canvas")).toContainText("第二页");
      await page.getByRole("button", { name: "幻灯片全屏", exact: true }).click();
      await expect(page.locator(".office-screen")).toHaveClass(/slide-presenting/);
      await expect(page.locator(".office-toolbar")).toBeHidden();
      await expect(page.locator(".office-status")).toBeHidden();
      await expect(page.locator(".slide-presentation-count")).toHaveText("2 / 2");
      await presentationLayout(page);
      await page.screenshot({ path: testInfo.outputPath("pure-aibs.png") });
      const dimensions = await page.locator(".office-canvas").boundingBox();
      await page.mouse.move(1, 1);
      await expect(page.locator(".slide-presentation-controls")).toHaveAttribute("data-visible", "false", { timeout: 6000 });
      expect(await page.locator(".office-canvas").boundingBox()).toEqual(dimensions);
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "上一页", exact: true })).toBeFocused();
      await page.getByRole("button", { name: "目录", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "模板目录", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "返回放映", exact: true }).press("Escape");
      await expect(page.locator(".office-screen")).toHaveClass(/slide-presenting/);
      await page.mouse.move(size.width / 2, size.height - 8);
      await page.getByRole("button", { name: "展开本页", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "本页详细内容", exact: true })).toContainText("第二页");
      await page.getByRole("button", { name: "返回放映", exact: true }).click();
      await page.locator(".office-screen").press("Home");
      await expect(page.locator(".slide-presentation-count")).toHaveText("1 / 2");
      await page.locator(".office-screen").press("ArrowRight");
      await expect(page.locator(".slide-presentation-count")).toHaveText("2 / 2");
      // Keyboard navigation does not reveal the floating toolbar.
      await page.mouse.move(size.width / 2, size.height - 8);
      await expect(page.locator(".slide-presentation-controls")).toHaveAttribute("data-visible", "true");
      await page.getByRole("button", { name: "退出放映", exact: true }).click();
      await expect(page.locator(".office-screen")).not.toHaveClass(/slide-presenting/);
      await expect(page.locator(".office-canvas")).toContainText("第二页");
      await reachable(page);
      expect(state.requests).toHaveLength(1); // No rebuild/re-export for a display-only change.
      await mockPresentationFullscreen(page);
      await page.getByRole("button", { name: "幻灯片全屏", exact: true }).click();
      await page.evaluate(() => document.exitFullscreen());
      await expect(page.locator(".office-screen")).not.toHaveClass(/slide-presenting/);
      await expect(page.getByRole("button", { name: "返回编辑", exact: true })).toBeVisible();
    });
  }
}

test("AIBS tree cards, prose panels and multiline rails fit the fixed canvas", async ({ page, context }) => {
  await routeApp(context, { requests: [], downloads: 0, external: [], real: true });
  const prose = "建立统一知识治理机制，确保知识内容持续更新并可追溯。".repeat(4);
  const markdown =
    ["# 排版", "## 分组", "1. 资料\n    - 文档\n    - 图片\n2. 应用\n    - 检索\n    - 推荐",
     "## 四级标题", "#### 数据基础能力", "- 采集\n- 清洗\n- 标准化", "#### 智能服务能力", "- 检索\n- 问答\n- 分析",
     "## 长文", prose, prose, "## 卡片", "- " + prose + "\n- 检索\n- 推荐"].join("\n\n");
  await openOffice(page, markdown);
  const canvas = page.locator(".office-canvas");
  await expect(canvas).toBeVisible({ timeout: 30000 });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(dark => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, width === 390);
    for (const [i, role] of ["tree-title", "tree-title", "prose-lead", "list-body"].entries()) {
      await page.getByLabel("跳转页码").fill(String(i + 2));
      await page.getByLabel("跳转页码").press("Enter");
      await expect(canvas.locator(`[data-office-object$=":${role}"]`).first()).toBeVisible();
      if (i === 1) {
        await expect(canvas.locator('[data-office-object$=":tree-title"]')).toHaveText(["数据基础能力", "智能服务能力"]);
        await expect(canvas.locator('[data-office-object$=":tree-branch"]')).toHaveCount(6);
      }
      await expect(canvas).not.toContainText("•");
      expect(await canvas.locator(".office-canvas-text").evaluateAll(nodes =>
        nodes.every(n => n.scrollHeight <= n.clientHeight && n.scrollWidth <= n.clientWidth))).toBeTruthy();
      await reachable(page);
    }
  }
});

test("Attention formula preserves the equals sign and final V", async ({ page, context }, testInfo) => {
  const state = { requests: [] as any[], downloads: 0, external: [] as string[], real: true };
  await routeApp(context, state);
  await openOffice(page, String.raw`# 公式

$$
\operatorname{Attention}(Q,K,V)=
\operatorname{softmax}
\left(
\frac{QK^{T}}{\sqrt{d_k}}
\right)V
$$

## 行内公式

- 当 $s \geq 0.9$ 时，判定为高度相关。
- 当 $s < 0.7$ 时，建议补充条件。`);
  await expect(page.locator(".office-canvas")).toBeVisible({ timeout: 15000 });
  const asset = state.requests[0].source.assets[0];
  await writeFile(testInfo.outputPath("attention.png"), Buffer.from(asset.data, "base64"));
  const ink = await page.evaluate(async data => {
    const image = new Image();
    image.src = "data:image/png;base64," + data;
    await image.decode();
    const canvas = document.createElement("canvas");
    const w = canvas.width = image.width, h = canvas.height = image.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, w, h).data;
    const columns = Array.from({ length: w }, () => [] as number[]);
    for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) {
      if (pixels[4 * (y * w + x)] < 140) columns[x].push(y);
    }
    // The isolated equals sign must have two thin strokes, not the softmax glyphs.
    const center = columns.slice(Math.floor(w * .47), Math.ceil(w * .52));
    const rows = new Set(center.flat());
    return {
      strokes: [...rows].filter(y => !rows.has(y - 1)).length,
      gaps: [center.slice(0, 3), center.slice(-3)].every(side => side.flat().length === 0),
      trailingInk: columns.slice(Math.floor(w * .935)).flat().length,
      margin: columns.slice(-6).flat().length,
    };
  }, asset.data);
  expect(ink.strokes).toBe(2);
  expect(ink.gaps).toBeTruthy();
  expect(ink.trailingInk).toBeGreaterThan(50);
  expect(ink.margin).toBe(0);
  await page.getByLabel("跳转页码").fill("3");
  await page.getByLabel("跳转页码").press("Enter");
  await expect(page.locator(".office-canvas")).toContainText("高度相关");
  expect(await page.locator(".office-canvas-text").evaluateAll(nodes =>
    nodes.every(n => n.scrollHeight <= n.clientHeight + 1 && n.scrollWidth <= n.clientWidth + 1))).toBeTruthy();
});

test("AIBS measured grids, compact groups and split punctuation", async ({ page, context }) => {
  await routeApp(context, { requests: [], downloads: 0, external: [], real: true });
  const list = (n: number) => Array.from({ length: n }, (_, i) => "- 企业知识管理能力" + (i + 1)).join("\n");
  await openOffice(page, [
    "# 排版", "## 关键词", "- 可信\n- 智能\n- 融合", "## 网格", list(6), "## 分组", list(5),
    "## 观点", "- **提升效率**：通过智能问答提高工作效率。\n- **风险控制:** 保留原始资料及证据。",
  ].join("\n\n"));
  const canvas = page.locator(".office-canvas");
  await expect(canvas).toBeVisible({ timeout: 15000 });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(dark => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, width === 390);
    for (const [i, role] of ["list-keyword", "list-grid", "list-compact", "compare-title"].entries()) {
      await page.getByLabel("跳转页码").fill(String(i + 2));
      await page.getByLabel("跳转页码").press("Enter");
      const items = canvas.locator(`[data-office-object$=":${role}"]`);
      await expect(items).toHaveCount([3, 6, 5, 2][i]);
      if (i === 1) expect(await items.evaluateAll(nodes => new Set(nodes.map(n => n.getBoundingClientRect().x)).size)).toBe(3);
      if (i === 3) await expect(canvas).not.toContainText(/[:：]/);
      expect(await canvas.locator(".office-canvas-text").evaluateAll(nodes =>
        nodes.every(n => n.scrollHeight <= n.clientHeight && n.scrollWidth <= n.clientWidth))).toBeTruthy();
      await reachable(page);
    }
  }
  await page.getByRole("button", { name: "展开本页" }).click();
  await expect(page.locator(".office-page-text")).toContainText("提升效率：通过智能问答");
  await expect(page.locator(".office-page-text")).toContainText("风险控制: 保留");
});

test("unclosed speaker notes cannot hide the rest of the document", async ({ page, context }) => {
  const state = { requests: [], downloads: 0, external: [] };
  await routeApp(context, state);
  await openOffice(page, "# 方案\n\n```notes\n补充说明\n\n## 正文\n重要结论");
  await expect(page.getByRole("alert")).toContainText("演讲者备注缺少结束围栏");
  expect(state.requests).toHaveLength(0);
});

test("AIBS speaker notes stay with the page, separate from Mermaid and outside the canvas", async ({ page, context }) => {
  await routeApp(context, { requests: [], downloads: 0, external: [], real: true });
  await openOffice(page, [
    "# 备注演示", "## 测试结果", "结论：仅验证单用户场景。",
    "```notes\n讲解背景 <b>原文</b>\n分两步说明\n```",
    "```mermaid\nflowchart LR\n A --> B\n```", "```notes\n补充图示说明\n```",
    "## 下一主题", "仅有正文",
  ].join("\n\n"));
  const canvas = page.locator(".office-canvas");
  await expect(canvas).toBeVisible({ timeout: 20000 });
  await page.getByLabel("跳转页码").fill("2");
  await page.getByLabel("跳转页码").press("Enter");
  await expect(canvas.locator('[data-office-object$=":takeaway"]')).toContainText("仅验证单用户");
  await expect(canvas).not.toContainText("讲解背景");
  const detail = page.getByRole("button", { name: "展开本页", exact: true });
  for (const [width, height] of [[1440, 900], [390, 844], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(dark => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, width === 390);
    await reachable(page);
    await expect(detail).toHaveAttribute("data-has-notes", "true");
    await detail.click();
    const notes = page.locator(".office-speaker-notes");
    await expect(notes.locator("p")).toHaveText(["讲解背景 <b>原文</b>\n分两步说明", "补充图示说明"]);
    await expect(notes.locator("b")).toHaveCount(0);
    await notes.locator("summary").click();
    await expect(notes.locator("p").first()).toBeHidden();
    await page.locator(".office-page-text summary").filter({ hasText: "Mermaid 源码" }).click();
    await expect(page.locator(".office-page-text pre")).toContainText("A --> B");
    expect(await page.locator(".office-page-text").evaluate(n => n.scrollWidth <= n.clientWidth)).toBeTruthy();
    await page.getByRole("button", { name: "返回放映" }).click();
  }
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(canvas).toContainText("仅有正文");
  await expect(detail).toHaveAttribute("data-has-notes", "false");
});

test("long SQL scrolls on one slide, copies the full source and switches to paged export", async ({ page, context }, testInfo) => {
  test.setTimeout(100000);
  const state = { real: true, requests: [] as any[], downloads: 0, external: [] as string[] };
  await routeApp(context, state);
  await context.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async (text: string) => { (window as any).copied = text; } },
  }));
  const sql = ["-- <b>原文</b>", "", ...Array.from({ length: 80 }, (_, i) =>
    `    SELECT ${i} AS item FROM orders;`), "-- " + "x".repeat(220), "\t-- 完整结尾"].join("\n");
  await openOffice(page, [
    "# 演示", "## 查询", "以下是示例。", "```sql\n" + sql + "\n```", "结论：保留当前页。",
    "```notes\n先解释查询。\n```", "## 下个主题", "后续正文",
  ].join("\n\n"));
  const canvas = page.locator(".office-canvas");
  await expect(canvas).toBeVisible({ timeout: 15000 });
  await page.getByLabel("跳转页码").fill("2");
  await page.getByLabel("跳转页码").press("Enter");
  const view = canvas.locator(".office-code-scroll");
  await expect(view).toBeVisible();
  expect(await view.locator("code").textContent()).toBe(sql);
  await expect(view.locator(".hljs-keyword").first()).toHaveText("SELECT");
  await expect(view.locator("b")).toHaveCount(0);
  await expect(canvas).toContainText("共 84 行");
  await expect(canvas).toContainText("结论：保留当前页");
  await expect(page.locator(".slide-page-picker")).toContainText("/ 3");
  await canvas.screenshot({ path: testInfo.outputPath("long-sql.png") });
  await canvas.getByRole("button", { name: "复制完整代码" }).click();
  expect(await page.evaluate(() => (window as any).copied)).toEqual(sql);
  await view.hover();
  await page.mouse.wheel(0, 360);
  await expect.poll(() => view.evaluate(e => e.scrollTop)).toBeGreaterThan(0);
  await view.focus();
  await page.keyboard.press("PageDown");
  await page.waitForTimeout(300);
  const offset = await view.evaluate(e => e.scrollTop);
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(canvas).toContainText("后续正文");
  await page.getByRole("button", { name: "上一页", exact: true }).click();
  await expect.poll(() => view.evaluate(e => e.scrollTop)).toBe(offset);
  await page.getByRole("button", { name: "展开本页", exact: true }).click();
  expect(await page.locator(".office-page-text code").textContent()).toBe(sql);
  await expect(page.locator(".office-page-text")).not.toContainText("Mermaid");
  await expect(page.locator(".office-speaker-notes")).toContainText("先解释查询");
  await page.getByRole("button", { name: "返回放映" }).click();
  await mockPresentationFullscreen(page, "denied");
  await page.getByRole("button", { name: "幻灯片全屏", exact: true }).click();
  for (const [width, height] of [[1440, 900], [320, 568], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(dark => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, width === 320);
    await canvas.getByRole("button", { name: "放大代码" }).click();
    const modal = page.getByRole("dialog", { name: "代码专注模式" });
    await expect(modal).toBeVisible();
    await modal.getByRole("button", { name: "增大代码字号" }).click();
    await expect(modal.locator(".office-code-scroll")).toHaveCSS("font-size", "22px");
    await modal.getByRole("button", { name: "减小代码字号" }).click();
    expect(await modal.evaluate(e => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight)).toBeTruthy();
    await modal.locator(".office-code-scroll").evaluate(e => { e.scrollLeft = e.scrollWidth; e.scrollTop = e.scrollHeight; });
    await expect(modal.locator("footer")).toContainText("–84 行");
    await modal.screenshot({ path: testInfo.outputPath("focused-" + width + ".png") });
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(page.locator(".office-screen")).toHaveClass(/slide-presenting/);
    await expect(canvas).toContainText("结论：保留当前页");
  }
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "导出设置" }).click();
  await page.getByLabel("长代码展示方式").selectOption("aibs-v1-paged-code");
  await page.getByRole("button", { name: "应用设置并预览" }).click();
  await expect(canvas).toContainText("SELECT", { timeout: 15000 });
  await expect(view).toHaveCount(0);
  await expect(page.locator(".slide-page-picker")).not.toContainText("/ 3");
  expect(state.requests.at(-1).template).toBe("aibs-v1-paged-code");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出 PPTX", exact: true }).click();
  await download;
  expect(state.requests.at(-1).template).toBe("aibs-v1-paged-code");
});

test("explicit columns isolate code scroll, preserve literal directives and stack zoomable images", async ({ page, context }) => {
  await routeApp(context, { requests: [], downloads: 0, external: [], real: true });
  const sql = "SELECT 1;\n".repeat(48) + "<!-- column -->";
  const picture = "/api/media/abcdefghijklmnopqrstuvwx12345678/content";
  await openOffice(page, [
    "# 对比", "## 两组查询", "<!-- columns -->", "#### 之前", "```sql\n" + sql + "\n```",
    "<!-- column -->", "#### 之后", "```sql\n" + sql + "\n```", "<!-- endcolumns -->",
    "## 运行结果", "<!-- columns: 55/45 -->", "```sql\nSELECT 1;\n```", "<!-- column -->",
    `![结果一](${picture})`, `![结果二](${picture})`, "<!-- endcolumns -->", "```notes\n保留备注\n```",
  ].join("\n\n"));
  const canvas = page.locator(".office-canvas");
  await expect(canvas).toBeVisible({ timeout: 20000 });
  await expect(page.locator(".slide-page-picker")).toContainText("/ 3");
  const next = page.getByRole("button", { name: "下一页", exact: true });
  await page.getByLabel("跳转页码").fill("2");
  await page.getByLabel("跳转页码").press("Enter");
  const views = canvas.locator(".office-code-scroll");
  await expect(views).toHaveCount(2);
  expect(await views.first().locator("code").textContent()).toBe(sql);
  await views.first().evaluate(e => e.scrollTop = 90);
  expect(await views.nth(1).evaluate(e => e.scrollTop)).toBe(0);
  expect(await views.first().evaluate(e => e.scrollTop)).toBe(90);
  await next.click();
  await expect(views).toHaveCount(1);
  const pictures = canvas.locator(".office-column-image");
  await expect(pictures).toHaveCount(2);
  for (const [width, height] of [[1440, 900], [390, 844], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(dark => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, width === 390);
    await reachable(page);
    await pictures.first().click();
    await expect(page.getByRole("dialog", { name: "图片放大" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".office-image-dialog[open]")).toHaveCount(0);
    await expect(canvas).toBeVisible();
  }
  await page.getByRole("button", { name: "展开本页", exact: true }).click();
  await expect(page.locator(".office-speaker-notes")).toContainText("保留备注");
  await page.locator(".office-page-text .office-column-image").last().click();
  await page.getByRole("button", { name: "关闭图片" }).click();
});

test("layout picker keeps selections and AIBS flows a full-width takeaway under both windows", async ({ page, context }) => {
  await routeApp(context, { requests: [], downloads: 0, external: [], real: true });
  await page.goto("http://office.test/?layoutPicker");
  const field = page.getByLabel("测试正文");
  const picker = page.getByRole("combobox", { name: "插入布局" });
  const selected = () => field.evaluate((n: HTMLTextAreaElement) => n.value.slice(n.selectionStart, n.selectionEnd));
  for (const [width, height] of [[1440, 900], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(dark => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, width === 320);
    await expect(picker).toBeInViewport();
    for (const preset of ["50/50", "60/40", "40/60", "result", "compare"]) {
      await field.fill("");
      await picker.selectOption(preset);
      await expect.poll(selected).toBe(preset.includes("/") ? "左栏内容" : "左侧代码");
      expect(await field.inputValue()).toContain(preset === "50/50" || preset === "compare" ? "<!-- columns -->" : `<!-- columns: ${preset === "result" ? "55/45" : preset} -->`);
      await expect(picker).toHaveValue("");
    }
  }
  const left = "```sql\n" + "SELECT 1;\n".repeat(36) + "```";
  const prefix = "# 演示\n\n## 对照\n\n两组查询。\n\n";
  await field.fill(prefix + left + "\n\n**结论**：结果一致。");
  await field.evaluate((n: HTMLTextAreaElement, range) => n.setSelectionRange(range[0], range[1]), [prefix.length, prefix.length + left.length]);
  await picker.selectOption("compare");
  await expect.poll(selected).toBe("右侧代码");
  await page.keyboard.insertText("SELECT 1;");
  expect(await field.inputValue()).toContain("<!-- columns -->\n\n" + left + "\n\n<!-- column -->");
  await page.getByRole("button", { name: "导出", exact: true }).click();
  const canvas = page.locator(".office-canvas");
  await expect(canvas).toBeVisible({ timeout: 15000 });
  await page.getByLabel("跳转页码").fill("2");
  await page.getByLabel("跳转页码").press("Enter");
  await expect(page.locator(".slide-page-picker")).toContainText("/ 2");
  await expect(canvas.locator(".office-code")).toHaveCount(2);
  await expect(canvas.locator('[data-office-object$=":takeaway"]')).toContainText("结果一致");
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
    await reachable(page);
    // ResizeObserver updates the canvas scale asynchronously. Compare both boxes in the same frame.
    const { takeaway, right } = await canvas.evaluate(node => ({
      takeaway: node.querySelector('[data-office-object$=":takeaway"]')!.getBoundingClientRect().toJSON(),
      right: Array.from(node.querySelectorAll(".office-code")).at(-1)!.getBoundingClientRect().toJSON(),
    }));
    expect(takeaway.y).toBeGreaterThan(right.y + right.height);
    expect(takeaway.width).toBeGreaterThan(right.width * 1.9);
  }
});

test("tree captions and two-shot SQL demos use their own safe regions", async ({ page, context }, testInfo) => {
  await routeApp(context, { requests: [], downloads: 0, external: [], real: true });
  const pics = await page.evaluate(() => [780, 640].map((height, i) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1000; canvas.height = height;
    const c = canvas.getContext("2d")!;
    c.fillStyle = i ? "#e9f1ef" : "#f4f1ed"; c.fillRect(0, 0, 1000, height);
    c.fillStyle = "#312d2a"; c.font = "bold 48px sans-serif";
    c.fillText(i ? "Query results" : "SQL", 60, 90);
    return canvas.toDataURL().split(",")[1];
  }));
  await page.route("**/api/media/*/content", route => route.fulfill({
    contentType: "image/png", body: Buffer.from(pics[route.request().url().includes("/api/media/b") ? 1 : 0], "base64"),
  }));
  const tree = [
    "报废事件", "├─ 执行于 → 工序步骤 12 → 归属 → 工作中心", "└─ 影响 → 单片",
    "          ├─ AVI 汇总 → 设备（汇总来源）", "          ├─ AVI A 面 → 设备（明细来源）",
    "          └─ AVI B 面 → 设备（明细来源）",
  ].join("\n");
  await openOffice(page, [
    "# 示例", "## 关系边与检测记录不能直接比较", "同时展示制造与检测两条分支。", "```text\n" + tree + "\n```",
    "- 制造、检测和设备分别对应三组关系。\n- 汇总与明细的来源不同。\n- 应在同一层级比较记录。",
    "## SQL和查询效果对比", "### Nvidia Auto Ontology", "<!-- columns: 40/60 -->",
    "```sql\n" + "SELECT id FROM results;\n".repeat(66) + "```", "<!-- column -->",
    "![查询](/api/media/abcdefghijklmnopqrstuvwx12345678/content)",
    "![结果](/api/media/bbcdefghijklmnopqrstuvwx12345678/content)", "<!-- endcolumns -->",
  ].join("\n\n"));
  const canvas = page.locator(".office-canvas");
  await expect(canvas).toBeVisible({ timeout: 15000 });
  await expect(page.locator(".slide-page-picker")).toContainText("/ 3");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(dark => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, width === 390);
    await page.getByLabel("跳转页码").fill("2");
    await page.getByLabel("跳转页码").press("Enter");
    const note = canvas.locator('[data-office-object$=":explanation"]');
    const snippet = canvas.locator('[data-office-object$=":snippet"]');
    await expect(note).toHaveCSS("align-items", "center");
    expect(await snippet.textContent()).toBe(tree);
    expect(await snippet.evaluate(n => n.scrollWidth <= n.clientWidth && n.scrollHeight <= n.clientHeight)).toBe(true);
    await expect(canvas.locator(".office-code")).toHaveCount(0);
    if (width === 1440) await canvas.screenshot({ path: testInfo.outputPath("tree-card.png") });
    await page.getByRole("button", { name: "下一页", exact: true }).click();
    const images = canvas.locator(".office-column-image");
    await expect(images).toHaveCount(2);
    const title = await canvas.locator(".office-canvas-text").first().boundingBox();
    const first = await images.first().boundingBox(), second = await images.last().boundingBox();
    const box = await canvas.boundingBox();
    expect(first!.x).toBeGreaterThan(title!.x + title!.width);
    expect(first!.y - box!.y).toBeLessThan(box!.height * .08);
    expect(first!.width).toBeGreaterThan(box!.width * .31);
    expect(second!.y).toBeGreaterThan(first!.y + first!.height);
    expect(second!.y + second!.height).toBeLessThan(box!.y + box!.height * .89);
    await reachable(page);
    if (width === 1440) await canvas.screenshot({ path: testInfo.outputPath("two-shot.png") });
  }
});

test("single-page picker, adaptive table with takeaway, and one full-width column image", async ({ page, context }) => {
  const state = { requests: [] as any[], downloads: 0, external: [] as string[], real: true };
  await routeApp(context, state);
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 794; canvas.height = 548;
    return canvas.toDataURL().split(",")[1];
  });
  await page.route("**/api/media/*/content", route => route.fulfill({ contentType: "image/png", body: Buffer.from(png, "base64") }));
  await page.goto("http://office.test/?layoutPicker");
  const field = page.getByLabel("测试正文");
  const table = ["## 任务与建议", "|业务任务|入口选项|复核建议|", "|---|---|---|",
    ...[[8,10,21],[11,10,18],[7,14,13],[12,14,18]].map(row => "|" + row.map(n => "文".repeat(n)).join("|") + "|"),
    "", "结论：" + "复核建议。".repeat(10)].join("\n");
  const demo = ["## SQL和查询效果对比", "### OntoForge", "<!-- columns: 40/60 -->",
    "```sql\n<!-- page -->\n" + "SELECT 1;\n".repeat(60) + "```", "<!-- column -->",
    "![查询](/api/media/abcdefghijklmnopqrstuvwx12345678/content)", "<!-- endcolumns -->"].join("\n\n");
  const before = "# 演示\n\n" + table + "\n\n";
  await field.fill(before + demo);
  await field.evaluate((n: HTMLTextAreaElement, offset) => n.setSelectionRange(offset, n.value.length), before.length);
  await page.getByLabel("插入布局").selectOption("page");
  await expect(field).toHaveValue(before + "<!-- page -->\n\n" + demo + "\n\n<!-- endpage -->");
  await page.getByRole("button", { name: "导出", exact: true }).click();
  const canvas = page.locator(".office-canvas");
  await expect(canvas).toBeVisible({ timeout: 15000 });
  await expect(page.locator(".slide-page-picker")).toContainText("/ 3");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(dark => document.documentElement.dataset.theme = dark ? "dark" : "light", width === 390);
    await page.getByLabel("跳转页码").fill("2");
    await page.getByLabel("跳转页码").press("Enter");
    const tableNode = canvas.locator("table");
    await expect(tableNode.locator("tr")).toHaveCount(5);
    await expect(tableNode.locator("td").first()).toHaveCSS("vertical-align", "middle");
    const tableBox = await tableNode.boundingBox();
    const takeaway = await canvas.locator('[data-office-object$=":takeaway"]').boundingBox();
    expect(takeaway!.y).toBeGreaterThan(tableBox!.y + tableBox!.height);
    await page.getByRole("button", { name: "下一页", exact: true }).click();
    const img = await canvas.locator(".office-column-image").boundingBox();
    const code = await canvas.locator(".office-code").boundingBox();
    expect(img!.width / code!.width).toBeCloseTo(1.5, 2);
    expect(img!.y).toBeLessThan(code!.y);
    await expect(canvas.locator(".office-code code")).toContainText("<!-- page -->");
    await reachable(page);
  }
});

test("oversized page reports source lines and offers a retry", async ({ page, context }) => {
  await routeApp(context, { requests: [], downloads: 0, external: [], real: true });
  await openOffice(page, ["# 标题", "<!-- page -->", "## 测试", "长内容".repeat(500), "<!-- endpage -->"].join("\n\n"));
  await expect(page.getByRole("alert")).toContainText("第 3～9 行", { timeout: 15000 });
  await expect(page.getByRole("button", { name: "重新预览" })).toBeEnabled();
});
