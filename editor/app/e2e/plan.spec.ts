// Plan: finding cycles and autos on the page alone, and with Claude's server (editor/mcp, built) on the other end.

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { writeRobot } from "../src/io/robotField.ts";
import { DEFAULT_ROBOT_SETTINGS } from "../src/model/project.ts";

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

test("compares what-ifs side by side, says why, and plays the one picked", async ({ page }) => {
  await openPlan(page);
  await page.getByRole("radio", { name: "What if" }).click();
  await only(page, "upper shot", "lower shot", "upper middle", "depot");
  await page.getByTestId("plan-find").click();
  await expect(page.locator(".plan-problem")).toContainText("Add a what-if");

  await page.getByTestId("whatif-block").click();
  await expect(page.locator(".whatif")).toHaveCount(4);
  await page.getByRole("button", { name: "Remove Upper trench blocked" }).click();
  await page.getByRole("button", { name: "Remove Lower trench blocked" }).click();
  await page.getByTestId("whatif-add").click();
  await page.getByTestId("whatif-name").fill("Tall and heavy");
  await page.getByTestId("whatif-name").press("Enter");
  for (const [field, value] of [["heightInches", "30"], ["weightPounds", "150"]] as const) {
    await page.getByTestId(`whatif-${field}`).fill(value);
    await page.getByTestId(`whatif-${field}`).press("Enter");
  }
  await expect(page.locator(".whatif.open small").first()).toHaveText("30 in tall, 150 lb");
  await page.getByTestId("plan-find").click();

  const table = page.getByTestId("plan-compare");
  await expect(table.locator("thead th")).toHaveCount(4, SLOW);
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await expect(page.getByTestId("plan-findings")).toContainText('slower than "As it is"');
  const blocked = table.getByRole("row", { name: /upper middle/ }).getByRole("button");
  await blocked.nth(1).click();
  await expect(blocked.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(table.locator(".v-why")).toContainText("goes by the upper trench, not the upper bump");
  await expect(page.getByTestId("plan-add")).toHaveCount(0);
  await page.getByRole("radio", { name: "3D" }).click();
  await expect(page.locator(".plan-field .run-canvas canvas")).toBeVisible();

  // changed: out of date, and still there after a reload
  await expect(page.getByTestId("plan-old")).toHaveCount(0);
  await page.getByRole("button", { name: "Remove Tall and heavy" }).click();
  await expect(page.getByTestId("plan-old")).toBeVisible();
  await page.reload();
  await page.getByTestId("page-plan").click();
  await expect(page.locator(".whatif")).toHaveCount(2);
});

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

test("compares the ratios of a module, and plans with the one picked", async ({ page }) => {
  await openPlan(page);
  await page.getByRole("radio", { name: "Gearing" }).click();
  await only(page, "lower shot", "outpost");
  await page.getByTestId("plan-module").click();
  await page.getByRole("option", { name: "SDS MK5n" }).click();
  await page.getByTestId("plan-find").click();
  await expect(items(page)).toHaveCount(3, SLOW);
  await expect(page.getByTestId("plan-verdict")).toContainText("is quickest");
  await expect(page.getByTestId("plan-gear-numbers")).toContainText("Top speed reached");
  await expect(page.getByTestId("plan-add")).toHaveCount(0);

  // taking one doesn't put the comparison out of date; another module does
  await items(page).filter({ hasText: "R2, 6.03:1" }).click();
  await page.getByTestId("plan-use-gear").click();
  await expect(page.getByTestId("plan-gear")).toHaveValue("6.03");
  await expect(items(page).filter({ hasText: "R2" })).toContainText("In your robot");
  await expect(page.getByTestId("plan-old")).toHaveCount(0);
  await page.getByTestId("plan-module").click();
  await page.getByRole("option", { name: "Other: type the ratios" }).click();
  await expect(page.getByTestId("plan-old")).toBeVisible();
  await page.getByTestId("plan-find").click();
  await expect(page.locator(".plan-problem")).toContainText("Type at least one gear ratio");
  await page.getByTestId("plan-ratios").fill("7, 5.5");
  await page.getByTestId("plan-ratios").press("Enter");
  await page.getByTestId("plan-find").click();
  await expect(items(page)).toHaveCount(2, SLOW);
  await expect(items(page).first()).toContainText("5.50:1");
});

test("a comparison of Claude's shows on the page, with its module", async ({ page }, info) => {
  await withClaude(info.workerIndex, async (claude, port) => {
    await openPlan(page, port);
    await only(page, "lower shot", "outpost");
    await page.getByTestId("plan-claude").click();
    await expect(page.getByTestId("plan-claude")).toContainText("Claude connected", SLOW);
    await expect(async () => expect((await claude.call("see_plan_page")).text).toMatch(/Picks up at: "outpost"\./)).toPass(SLOW);
    const told = await claude.call("compare_gearing", { module: "x2" });
    expect(told.text).toMatch(/is quickest/);
    await expect(items(page)).toHaveCount(12, SLOW);
    await expect(page.getByRole("radio", { name: "Gearing" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("plan-module")).toContainText("WCP Swerve X2");
    await expect(page.locator(".plan-answer")).toContainText("Found by Claude");
    await expect(page.getByTestId("plan-old")).toHaveCount(0);
  });
});

test("in a narrow window nothing covers the questions", async ({ page }) => {
  await page.setViewportSize({ width: 1010, height: 760 });
  await openPlan(page);
  const [gearing, claude] = [await page.getByRole("radio", { name: "Gearing" }).boundingBox(), await page.getByTestId("plan-claude").boundingBox()];
  expect(gearing!.x + gearing!.width <= claude!.x || gearing!.y + gearing!.height <= claude!.y).toBe(true);
});

test("without Claude on this computer it says so, and still plans", async ({ page }) => {
  await openPlan(page, 9);
  await page.getByTestId("plan-claude").click();
  await expect(page.getByTestId("plan-claude-message")).toContainText("Couldn't find Claude", SLOW);
  await expect(page.getByTestId("plan-find")).toBeEnabled();
});

test("Claude's what-ifs are the page's: its list, its table, and a change to try next", async ({ page }, info) => {
  await withClaude(info.workerIndex, async (claude, port) => {
    await openPlan(page, port);
    await only(page, "upper shot", "lower shot", "upper middle");
    await page.getByTestId("plan-claude").click();
    await expect(page.getByTestId("plan-claude")).toContainText("Claude connected", SLOW);
    await expect(async () => expect((await claude.call("see_plan_page")).text).toMatch(/Picks up at: "upper middle"\./)).toPass(SLOW);
    const told = await claude.call("compare_what_ifs", { what_ifs: [{ name: "Upper bump blocked", blocked: ["upper bump"] }, { name: "Big and heavy", robot: { length_inches: 37, weight_pounds: 150 } }] });
    expect(told.text).toMatch(/on their Plan page/);
    await expect(page.getByTestId("plan-compare").locator("thead th")).toHaveCount(3, SLOW);
    await expect(page.getByRole("radio", { name: "What if" })).toHaveAttribute("aria-checked", "true");
    await expect(page.locator(".whatif")).toHaveCount(2);
    await expect(page.locator(".whatif").nth(1)).toContainText("37 x 37 in with bumpers, 150 lb");
    await expect(page.locator(".plan-answer")).toContainText("Found by Claude");
    await expect(page.getByTestId("plan-old")).toHaveCount(0);
    // the robot itself is as it was
    await expect(page.getByTestId("plan-weight")).toHaveValue("132");
    await page.locator(".whatif-name").first().click();
    await page.getByTestId("whatif-heightInches").fill("30");
    await page.getByTestId("whatif-heightInches").press("Enter");
    await expect(page.getByTestId("plan-old")).toBeVisible();
    await expect(async () => expect((await claude.call("see_plan_page")).text).toMatch(/"Upper bump blocked" \(30 in tall, a robot parked at upper bump\)/)).toPass(SLOW);
  });
});

const SERVER = fileURLToPath(new URL("../../mcp/dist/myelin-mcp.mjs", import.meta.url));
/** Runs with Claude's server up, and no Claude app. */
async function withClaude(index: number, run: (claude: any, port: number, home: string) => Promise<void>) {
  test.skip(!existsSync(SERVER), "build editor/mcp first: npm --prefix editor/mcp run build");
  // by a name TypeScript doesn't follow: the editor builds without editor/mcp's packages
  const helper = "../../mcp/test/claude.ts";
  const { startClaude } = await import(helper);
  const home = await mkdtemp(join(tmpdir(), "myelin-plan-"));
  const port = 20_000 + ((process.pid + index) % 20_000);
  const claude = await startClaude({ home, cwd: home, port });
  try {
    await run(claude, port, home);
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

test("with no project open here, the page plans with the robot of the one Claude has", async ({ page }, info) => {
  await withClaude(info.workerIndex, async (claude, port, home) => {
    const project = join(home, "Practice");
    const paths = join(project, "src/main/deploy/paths");
    await mkdir(paths, { recursive: true });
    await writeFile(join(project, "build.gradle"), "");
    await writeFile(join(paths, "robot.json"), writeRobot({ ...DEFAULT_ROBOT_SETTINGS, config: { ...DEFAULT_ROBOT_SETTINGS.config, driveGearRatio: 7.25 } }));
    await claude.call("open_project", { folder: project });
    // found before the page is there, as in Joe's first try
    const found = (await claude.call("find_route", { limit_seconds: 7 })).text;
    expect(found).toMatch(/7\.25:1/);
    await openPlan(page, port);
    await expect(page.getByTestId("plan-gear")).toHaveValue("6.75");
    await page.getByTestId("plan-claude").click();
    await expect(page.getByTestId("plan-gear")).toHaveValue("7.25", SLOW);
    await expect(page.locator(".plan-settings")).toContainText("From Practice, open in Claude");
    await expect(page.getByRole("radio", { name: "Fastest auto" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("plan-old")).toHaveCount(0);

    // found here it is the same answer; changed here, Claude has the change over its project's robot
    await page.getByTestId("plan-limit").fill("7");
    await page.getByTestId("plan-limit").press("Enter");
    const claudes = await seconds(page);
    await page.getByTestId("plan-find").click();
    await expect(page.locator(".plan-answer")).not.toContainText("Found by Claude", SLOW);
    expect(await seconds(page)).toBe(claudes);
    await page.getByTestId("plan-weight").fill("100");
    await page.getByTestId("plan-weight").press("Enter");
    await expect(async () => expect((await claude.call("see_plan_page")).text).toMatch(/Practice.*100 lb, .*7\.25:1/)).toPass(SLOW);

    // still out of date after a reload
    await claude.call("find_route", { limit_seconds: 7 });
    await expect(page.locator(".plan-answer")).toContainText("Found by Claude", SLOW);
    await page.getByTestId("plan-pickup-seconds").fill("2");
    await page.getByTestId("plan-pickup-seconds").press("Enter");
    await expect(page.getByTestId("plan-old")).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("page-plan").click();
    await expect(page.getByTestId("plan-old")).toBeVisible(SLOW);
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
