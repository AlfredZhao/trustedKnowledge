import { expect, test } from "@playwright/test";
import { build } from "vite";
import { readFile } from "node:fs/promises";
import path from "node:path";

const output = path.resolve("node_modules/.cache/overview-system-info-build");
const contentTypes: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".svg": "image/svg+xml" };

test.beforeAll(async () => {
  await build({
    logLevel: "error",
    define: {
      "import.meta.env.VITE_APP_VERSION": JSON.stringify("v1.0.7"),
      "import.meta.env.VITE_GIT_COMMIT": JSON.stringify("abcdef1234567890"),
      "import.meta.env.VITE_BUILD_TIME": JSON.stringify("2026-12-04T08:00:00Z"),
      "import.meta.env.VITE_DEPLOYMENT_MODE": JSON.stringify("container"),
    },
    build: { outDir: output, rollupOptions: { input: path.resolve("tests/overview-system-info.html") } },
  });
});

async function serveFixture(page: import("@playwright/test").Page, backendVersion: string) {
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/system/info") {
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          version: backendVersion,
          git_commit: "abcdef1234567890",
          build_time: "2026-12-04T08:00:00Z",
          deployment_mode: "container",
          started_at: "2026-12-04T09:00:00Z",
          uptime_seconds: 7380,
        }),
      });
    }
    if (url.origin !== "http://overview.test") return route.abort();
    const relative = url.pathname === "/" ? "tests/overview-system-info.html" : decodeURIComponent(url.pathname.slice(1));
    const file = path.resolve(output, relative);
    if (!file.startsWith(`${output}${path.sep}`)) return route.abort();
    try { return route.fulfill({ body: await readFile(file), contentType: contentTypes[path.extname(file)] ?? "application/octet-stream" }); }
    catch { return route.fulfill({ status: 404, body: "Not found" }); }
  });
  await page.goto("http://overview.test/");
}

test("shows matching frontend and backend build information", async ({ page }) => {
  await serveFixture(page, "v1.0.7");
  await page.getByRole("button", { name: "v1.0.7" }).click();
  const dialog = page.getByRole("dialog", { name: "系统信息" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("link", { name: /下载 tk/ })).toHaveAttribute("href", "https://github.com/AlfredZhao/trustedKnowledge/releases?q=tk-v");
  await expect(dialog.getByText("前后端版本一致")).toBeVisible();
  await expect(dialog.getByText("v1.0.7")).toHaveCount(3);
  await expect(dialog.getByText("abcdef123456")).toHaveCount(2);
  await expect(dialog.getByText("2 小时 3 分钟")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("warns on version mismatch and remains reachable on mobile light theme", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await serveFixture(page, "v1.0.6");
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await page.getByRole("button", { name: "v1.0.7" }).click();
  const dialog = page.getByRole("dialog", { name: "系统信息" });
  await expect(dialog.getByText("前后端版本不一致")).toBeVisible();
  await expect(dialog.getByText("v1.0.6")).toBeVisible();
  const download = dialog.getByRole("link", { name: /下载 tk/ });
  await download.scrollIntoViewIfNeeded();
  await expect(download).toBeInViewport();
  expect(await download.evaluate(node => node.parentElement!.scrollWidth <= node.parentElement!.clientWidth + 1)).toBe(true);
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await dialog.getByRole("button", { name: "关闭系统信息" }).click();
  await expect(dialog).toBeHidden();
});

test("disables semantic search and explains the missing BGE_BASE model", async ({ page }) => {
  await serveFixture(page, "v1.0.7");

  await expect(page.getByRole("button", { name: "近似检索" })).toBeDisabled();
  await expect(page.getByText(/BGE_BASE 向量模型尚未配置/)).toBeVisible();
  await expect(page.getByRole("button", { name: "关键字" })).toBeEnabled();
});
