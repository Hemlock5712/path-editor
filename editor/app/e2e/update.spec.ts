// A new version of the site reaching the app: opened again, and left open while it comes out. The site here is this build,
// then the same build with its files under new names, as a deploy's are, and served as Vercel does (vercel.json): a file that
// isn't there any more gets the page.

import { cpSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

// the app skips the service worker under automation (navigator.webdriver); this test turns that off
test.use({ launchOptions: { args: ["--disable-blink-features=AutomationControlled"] } });

const DIST = fileURLToPath(new URL("../dist", import.meta.url));
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };

let root = "";
let server: Server;
let site = "";
/** The folder being served. */
let live = "";

function nextVersion(from: string, to: string): void {
  cpSync(from, to, { recursive: true });
  const names = readdirSync(join(to, "assets")).filter((n) => /\.(js|css)$/.test(n));
  const renamed = (n: string) => n.replace(/(\.\w+)$/, "2$1");
  for (const file of [...names.map((n) => join("assets", n)), "index.html", "sw.js", "version.json"]) {
    const path = join(to, file);
    if (!statSync(path, { throwIfNoEntry: false })) continue;
    let text = readFileSync(path, "utf8");
    for (const n of names) text = text.replaceAll(n, renamed(n));
    if (file === "index.html") text = text.replace("<head>", '<head><meta name="version" content="2">');
    if (file === "sw.js") text = text.replace(/path-editor-(\w+)/, "path-editor-$12");
    writeFileSync(path, text);
  }
  for (const n of names) renameSync(join(to, "assets", n), join(to, "assets", renamed(n)));
}

test.beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "myelin-update-"));
  cpSync(DIST, join(root, "1"), { recursive: true });
  nextVersion(join(root, "1"), join(root, "2"));
  live = join(root, "1");
  server = createServer((q, a) => {
    const path = join(live, decodeURIComponent(new URL(q.url!, "http://x").pathname));
    const file = statSync(path, { throwIfNoEntry: false })?.isFile() ? path : join(live, "index.html");
    a.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "public, max-age=0, must-revalidate" }).end(readFileSync(file));
  });
  await new Promise<void>((up) => server.listen(0, "localhost", up));
  site = `http://localhost:${(server.address() as AddressInfo).port}/`;
});
test.afterEach(() => {
  server.closeAllConnections();
  server.close();
  rmSync(root, { recursive: true, force: true });
});

const version = (page: Page) => page.evaluate(() => document.querySelector<HTMLMetaElement>('meta[name="version"]')?.content ?? "1");
async function open(page: Page) {
  await page.addInitScript(() => localStorage.setItem("pathEditor.quickStartSeen", "1"));
  await page.goto(site);
  await expect(page.getByTestId("path-stats")).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
}

/** The worker of the version being served is in charge, with its files stored. */
const settled = (page: Page) => {
  const cache = /path-editor-\w+/.exec(readFileSync(join(live, "sw.js"), "utf8"))![0];
  return expect.poll(() => page.evaluate(async (c) => (await caches.has(c)) && (await navigator.serviceWorker.getRegistration())!.active!.state === "activated" && !(await navigator.serviceWorker.getRegistration())!.installing && (await (await caches.open(c)).keys()).length > 10, cache), { timeout: 20_000 }).toBe(true);
};

test("opening the app again gets the new version, online or not from then on", async ({ page, context }) => {
  await open(page);
  expect(await version(page)).toBe("1");
  await page.close();
  live = join(root, "2");
  const again = await context.newPage();
  await open(again);
  expect(await version(again)).toBe("2");
  await settled(again);
  await context.setOffline(true);
  await again.reload();
  await expect(again.getByTestId("path-stats")).toBeVisible();
  expect(await version(again)).toBe("2");
});

test("an app left open still works after a new version, and has a button to load it", async ({ page, context }) => {
  await open(page);
  await settled(page);
  live = join(root, "2");
  // another window opens the new version, and its worker takes over
  const other = await context.newPage();
  await open(other);
  await settled(other);
  // a page of the app it hadn't loaded yet
  await page.bringToFront();
  await page.getByTestId("page-plan").click();
  await page.getByRole("radio", { name: "3D" }).click();
  await expect(page.locator(".plan-field .run-canvas canvas")).toBeVisible();
  expect(await version(page)).toBe("1");
  // coming back to the window is when it looks
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.screenshot({ path: "test-results/update.png" });
  await page.getByTestId("update").click({ timeout: 10_000 });
  await expect.poll(() => version(page)).toBe("2");
  await expect(page.getByTestId("path-stats")).toBeVisible();
  await expect(page.getByTestId("update")).toHaveCount(0);
});
