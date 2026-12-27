// Plan: finding cycles and autos on the page alone, and with Claude's server (editor/mcp, built) on the other end.

import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const SLOW = { timeout: 45_000 };

async function openPlan(page: Page, port?: number) {
  await page.addInitScript((p) => {
    localStorage.setItem("pathEditor.quickStartSeen", "1");
    if (p) localStorage.setItem("pathEditor.claudePort", String(p));
  }, port);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByTestId("page-plan").click();
  await expect(page.getByTestId("plan-find")).toBeVisible();
}
/** Leaves only these spots ticked. */
async function only(page: Page, ...names: string[]) {
  for (const box of await page.locator(".plan-spot input").all()) {
    const name = (await box.locator("xpath=..").innerText()).trim().toLowerCase();
    await box.setChecked(names.includes(name));
  }
}
const items = (page: Page) => page.locator(".plan-item");
const seconds = async (page: Page) => Number.parseFloat(await items(page).first().locator("b").innerText());

test("finds the fastest cycle, says when it is out of date, and adds its paths beside yours", async ({ page }) => {
  await openPlan(page);
  await only(page, "upper shot", "upper middle");
  await page.getByTestId("plan-find").click();
  await expect(items(page)).toHaveCount(1, SLOW);
  const first = await seconds(page);
  await expect(page.getByTestId("plan-old")).toHaveCount(0);

  await page.getByTestId("plan-pickup-seconds").fill("3");
  await page.getByTestId("plan-pickup-seconds").press("Enter");
  await expect(page.getByTestId("plan-old")).toBeVisible();
  await page.getByTestId("plan-find").click();
  await expect(page.getByTestId("plan-old")).toHaveCount(0, SLOW);
  expect(await seconds(page)).toBeCloseTo(first + 2, 1);

  // twice: the second plan's paths get their own names
  await page.getByTestId("plan-add").click();
  await expect(page.getByTestId("plan-add")).toBeDisabled();
  await page.getByTestId("plan-find").click();
  await expect(page.getByTestId("plan-add")).toBeEnabled(SLOW);
  await page.getByTestId("plan-add").click();
  await page.getByRole("button", { name: "Open the first" }).last().click();
  await expect(page.getByTestId("path-menu")).toContainText("UpperShotToUpperMiddle2");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("path-menu")).toContainText("Path1");
});

test("fits an auto in the time, and a dragged spot moves", async ({ page }) => {
  await openPlan(page);
  await page.getByRole("radio", { name: "Fastest auto" }).click();
  await only(page, "lower shot", "depot");
  await page.getByTestId("plan-limit").fill("12");
  await page.getByTestId("plan-limit").press("Enter");
  await page.getByTestId("plan-find").click();
  await expect(page.getByTestId("plan-trips")).toContainText("2 pickups", SLOW);
  expect(await seconds(page)).toBeLessThanOrEqual(12);
  await expect(page.locator(".plan-stops")).toHaveText("lower shot → depot → lower shot → depot → lower shot");

  await page.getByRole("button", { name: "Place depot" }).click();
  const x = page.getByTestId("plan-x");
  const before = await x.inputValue();
  // drag it from where the drawing has it: found by trying the picture, as a person would by eye
  const canvas = page.locator(".plan-field canvas").first();
  const box = (await canvas.boundingBox())!;
  let at: [number, number] | null = null;
  for (let px = 20; px < box.width && !at; px += 14)
    for (let py = 60; py < box.height && !at; py += 14) {
      await page.mouse.move(box.x + px, box.y + py);
      if ((await canvas.evaluate((c) => c.style.cursor)) === "grab") at = [box.x + px, box.y + py];
    }
  expect(at).not.toBeNull();
  await page.mouse.down();
  await page.mouse.move(at![0] - 30, at![1] - 20, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByText("moved", { exact: true })).toHaveCount(1);
  await page.getByTestId("plan-put-back").click();
  await expect(page.getByText("moved", { exact: true })).toHaveCount(0);
  expect(before).not.toBe("");
});

test("without Claude on this computer it says so, and still plans", async ({ page }) => {
  await openPlan(page, 9);
  await page.getByTestId("plan-claude").click();
  await expect(page.getByTestId("plan-claude-message")).toContainText("Couldn't find Claude", SLOW);
  await expect(page.getByTestId("plan-find")).toBeEnabled();
});

const SERVER = fileURLToPath(new URL("../../mcp/dist/myelin-mcp.mjs", import.meta.url));
/** Runs with Claude's server up, and no Claude app. */
async function withClaude(index: number, run: (claude: any, port: number) => Promise<void>) {
  test.skip(!existsSync(SERVER), "build editor/mcp first: npm --prefix editor/mcp run build");
  // by a name TypeScript doesn't follow: the editor builds without editor/mcp's packages
  const helper = "../../mcp/test/claude.ts";
  const { startClaude } = await import(helper);
  const home = await mkdtemp(join(tmpdir(), "myelin-plan-"));
  const port = 20_000 + ((process.pid + index) % 20_000);
  const claude = await startClaude({ home, cwd: home, port });
  try {
    await run(claude, port);
  } finally {
    await claude.close();
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

test("Claude plans with what is on the page, and it shows up live", async ({ page }, info) => {
  await withClaude(info.workerIndex, async (claude, port) => {
    await openPlan(page, port);
    await only(page, "upper shot", "upper middle");
    await page.getByTestId("plan-gear").fill("5.5");
    await page.getByTestId("plan-gear").press("Enter");
    await page.getByTestId("plan-claude").click();
    await expect(page.getByTestId("plan-claude")).toContainText("Claude connected", SLOW);
    await expect(async () => expect((await claude.call("see_plan_page")).text).toMatch(/5\.50:1/)).toPass(SLOW);
    expect((await claude.call("find_cycles", { score_seconds: 2 })).text).toMatch(/on their Plan page/);
    await expect(items(page)).toHaveCount(1, SLOW);
    await expect(page.locator(".plan-answer")).toContainText("Found by Claude");
    await expect(page.locator(".plan-answer")).toContainText("bounces there is a guess");
    await expect(page.getByTestId("plan-old")).toHaveCount(0);
    await expect(page.getByTestId("plan-score-seconds")).toHaveValue("2");
    await claude.call("describe_robot", { height_inches: 21 });
    await expect(page.getByTestId("plan-height")).toHaveValue("21", SLOW);
    // back by itself after a reload
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("page-plan").click();
    await expect(page.getByTestId("plan-claude")).toContainText("Claude connected", SLOW);
    await expect(items(page)).toHaveCount(1, SLOW);
    await claude.close();
    await expect(page.getByTestId("plan-claude")).toContainText(/Reconnecting|Connect to Claude/, SLOW);
  });
});

test("from the https site it connects once the browser is allowed to reach this computer", async ({ page, context, browser, baseURL }, info) => {
  const site = "https://paths.frc5712.com";
  // every request to the site is answered by this run's own preview server, as in https.spec.ts
  await page.route(`${site}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    await route.fulfill({ response: await route.fetch({ url: `${baseURL}${path === "/" || !extname(path) ? "/" : path}` }) });
  });
  await withClaude(info.workerIndex, async (_, port) => {
    await page.addInitScript((p) => {
      localStorage.setItem("pathEditor.quickStartSeen", "1");
      localStorage.setItem("pathEditor.claudePort", String(p));
    }, port);
    const { targetInfo } = (await (await context.newCDPSession(page)).send("Target.getTargetInfo")) as { targetInfo: { browserContextId: string } };
    const cdp = await browser.newBrowserCDPSession();
    const allow = (setting: "denied" | "granted") => cdp.send("Browser.setPermission", { permission: { name: "loopback-network" }, setting, origin: site, browserContextId: targetInfo.browserContextId });
    await allow("denied");
    await page.goto(`${site}/`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("page-plan").click(SLOW);
    await page.getByTestId("plan-claude").click();
    await expect(page.getByTestId("plan-claude-message")).toContainText("Allow it in the site settings", SLOW);
    await allow("granted");
    await page.getByTestId("plan-claude").click();
    await expect(page.getByTestId("plan-claude")).toContainText("Claude connected", SLOW);
  });
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
