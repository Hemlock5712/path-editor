// Plan: what Claude plans, shown on the page, with Claude's server (editor/mcp, built) on the other end.

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import mcp from "../../mcp/package.json" with { type: "json" };
import { writeRobot } from "../src/io/robotField.ts";
import { DEFAULT_ROBOT_SETTINGS } from "../src/model/project.ts";
import { PROTOCOL } from "../src/plan/board.ts";

const SLOW = { timeout: 45_000 };

async function openPlan(page: Page, port?: number) {
  await page.addInitScript((p) => {
    localStorage.setItem("pathEditor.quickStartSeen", "1");
    if (p) localStorage.setItem("pathEditor.claudePort", String(p));
  }, port);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByTestId("page-plan").click();
  await expect(page.getByTestId("plan-claude")).toBeVisible();
}
async function connected(page: Page, claude: any, port: number) {
  await openPlan(page, port);
  await page.getByTestId("plan-claude").click();
  await expect(page.getByTestId("plan-claude")).toContainText("Claude connected", SLOW);
  // Claude has the page a moment later
  await expect(async () => expect((await claude.call("see_plan_page")).text).not.toContain("No Plan page")).toPass(SLOW);
}
const items = (page: Page) => page.locator(".plan-item");
const MIDDLE = { score: ["upper shot", "lower shot"], pickup: ["upper middle"] };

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

test("without Claude it says how to get it, and what to ask", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openPlan(page, 9);
  await expect(page.getByRole("link", { name: "Add Myelin to Claude" })).toHaveAttribute("href", "https://paths.frc5712.com/myelin.mcpb");
  await page.getByRole("button", { name: /Which MK4i gearing/ }).click();
  await expect(page.getByLabel("Copied")).toHaveCount(1);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Which MK4i gearing is best for us?");
  await page.getByTestId("plan-claude").click();
  await expect(page.getByTestId("plan-claude-message")).toContainText("Couldn't find Claude", SLOW);
  await expect(page.getByTestId("plan-claude")).toBeEnabled();
});

for (const [older, theirs, says] of [
  ["Claude's copy", PROTOCOL - 1, "Myelin in Claude is out of date. Add it to Claude again."],
  ["the page", PROTOCOL + 1, "This page is out of date. Reload it."],
] as const) {
  test(`says so when ${older} is the old one`, async ({ page }) => {
    const other = createServer((_, a) => {
      a.writeHead(200, { "content-type": "text/event-stream", "access-control-allow-origin": "*" });
      a.write(`event: hello\ndata: ${theirs}\n\n`);
    });
    await new Promise<void>((up) => other.listen(0, "127.0.0.1", up));
    try {
      await openPlan(page, (other.address() as AddressInfo).port);
      await page.getByTestId("plan-claude").click();
      await expect(page.getByTestId("plan-claude-message")).toHaveText(says);
      await expect(page.getByRole("link", { name: "Add Myelin to Claude" })).toBeVisible();
    } finally {
      other.closeAllConnections();
      other.close();
    }
  });
}

for (const [copy, version, old] of [
  ["an older one", "0.0.9", true],
  ["one from before it said its version", null, true],
  ["this one", mcp.version, false],
  ["a newer one", "99.0.0", false],
] as const) {
  test(`connected to ${copy}, it ${old ? "links to" : "doesn't mention"} a newer Myelin for Claude`, async ({ page }) => {
    const other = createServer((q, a) => {
      a.writeHead(q.url === "/events" ? 200 : 204, { "content-type": "text/event-stream", "access-control-allow-origin": "*", "access-control-allow-headers": "*" });
      if (q.url !== "/events") return void a.end();
      if (version) a.write(`event: version\ndata: ${JSON.stringify(version)}\n\n`);
      a.write(`event: hello\ndata: ${PROTOCOL}\n\n`);
    });
    await new Promise<void>((up) => other.listen(0, "127.0.0.1", up));
    try {
      await openPlan(page, (other.address() as AddressInfo).port);
      await page.getByTestId("plan-claude").click();
      await expect(page.getByTestId("plan-claude")).toHaveText("Claude connected");
      if (old) await expect(page.getByTestId("plan-claude-old").getByRole("link", { name: "Download it" })).toHaveAttribute("href", "https://paths.frc5712.com/myelin.mcpb");
      else await expect(page.getByTestId("plan-claude-old")).toHaveCount(0);
    } finally {
      other.closeAllConnections();
      other.close();
    }
  });
}

test("shows what-ifs side by side, says why, and plays the one picked", async ({ page }, info) => {
  await withClaude(info.workerIndex, async (claude, port) => {
    await connected(page, claude, port);
    const told = await claude.call("compare_what_ifs", {
      ...MIDDLE,
      pickup: ["upper middle", "depot"],
      what_ifs: [{ name: "Upper bump blocked", blocked: ["upper bump"] }, { name: "Tall and heavy", robot: { height_inches: 30, weight_pounds: 150 } }],
    });
    expect(told.text).toMatch(/on their Plan page/);
    const table = page.getByTestId("plan-compare");
    await expect(table.locator("tbody tr")).toHaveCount(3, SLOW);
    await expect(table.locator("thead th")).toHaveText(["upper middle", "depot", "All of them"]);
    await expect(table.getByRole("rowheader", { name: /Tall and heavy/ })).toContainText("30 in tall, 150 lb");
    await expect(page.getByTestId("plan-findings")).toContainText("Quickest: As it is.");
    const blocked = table.getByRole("row", { name: /Upper bump blocked/ }).getByRole("button").first();
    await blocked.click();
    await expect(blocked).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("plan-findings")).toContainText("Goes by the upper trench, not the upper bump");
    await expect(page.getByTestId("plan-add")).toHaveCount(0);
    await page.screenshot({ path: "test-results/plan-what-ifs.png" });
    await page.getByRole("radio", { name: "3D" }).click();
    await expect(page.locator(".plan-field .run-canvas canvas")).toBeVisible();
    await expect(async () => expect((await claude.call("see_plan_page")).text).toMatch(/On show: Upper bump blocked, upper middle/)).toPass(SLOW);
  });
});

test("shows every ratio of a module, with its top speed", async ({ page }, info) => {
  await withClaude(info.workerIndex, async (claude, port) => {
    await connected(page, claude, port);
    const told = await claude.call("compare_what_ifs", { module: "x2", score: ["lower shot"], pickup: ["outpost", "middle"] });
    expect(told.text).toMatch(/^Quickest: |^Too close to call/);
    const table = page.getByTestId("plan-compare");
    await expect(table.locator("tbody tr")).toHaveCount(13, SLOW);
    await expect(table.locator("thead th").last()).toHaveText("Top speed");
    // the field keeps its room, and the table scrolls
    expect((await page.locator(".plan-field canvas").first().boundingBox())!.height).toBeGreaterThan(200);
    await page.screenshot({ path: "test-results/plan-gearing.png" });
  });
});

test("adds a plan's paths beside yours, and says when the robot changed since", async ({ page }, info) => {
  await withClaude(info.workerIndex, async (claude, port) => {
    await connected(page, claude, port);
    const cycle = { score: ["upper shot"], pickup: ["upper middle"] };
    await claude.call("find_cycles", { ...cycle, score_seconds: 2 });
    await expect(items(page)).toHaveCount(1, SLOW);
    await expect(page.locator(".plan-side")).toContainText("the bounce on the bump is a guess");
    await expect(page.getByTestId("plan-old")).toHaveCount(0);
    await page.getByTestId("plan-add").click();
    await expect(page.getByTestId("plan-add")).toBeDisabled();
    // the second plan's paths get their own names
    await claude.call("find_cycles", cycle);
    await expect(page.getByTestId("plan-add")).toBeEnabled(SLOW);
    await page.getByTestId("plan-add").click();
    await page.screenshot({ path: "test-results/plan-cycle.png" });
    await page.getByRole("button", { name: "Open the first" }).last().click();
    await expect(page.getByTestId("path-menu")).toContainText("UpperShotToUpperMiddle2");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await expect(page.getByTestId("path-menu")).toContainText("Path1");

    // what Claude is told of the robot shows, and can be put back
    await page.getByTestId("page-plan").click();
    await claude.call("describe_robot", { height_inches: 21 });
    await expect(page.getByTestId("plan-robot")).toContainText("21 in tall", SLOW);
    await expect(page.getByTestId("plan-old")).toBeVisible();
    await page.getByTestId("plan-robot-back").click();
    await expect(page.getByTestId("plan-robot")).not.toContainText("in tall");
    await expect(page.getByTestId("plan-old")).toHaveCount(0);
    await expect(async () => expect((await claude.call("see_plan_page")).text).not.toMatch(/in tall/)).toPass(SLOW);

    // back by itself after a reload
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("page-plan").click();
    await expect(page.getByTestId("plan-claude")).toContainText("Claude connected", SLOW);
    await expect(items(page)).toHaveCount(1, SLOW);
    await claude.close();
    await expect(page.getByTestId("plan-claude")).toContainText(/Reconnecting|Connect to Claude/, SLOW);
  });
});

test("with no project open here, it shows the robot of the one Claude has", async ({ page }, info) => {
  await withClaude(info.workerIndex, async (claude, port, home) => {
    const project = join(home, "Practice");
    const paths = join(project, "src/main/deploy/paths");
    await mkdir(paths, { recursive: true });
    await writeFile(join(project, "build.gradle"), "");
    await writeFile(join(paths, "robot.json"), writeRobot({ ...DEFAULT_ROBOT_SETTINGS, config: { ...DEFAULT_ROBOT_SETTINGS.config, driveGearRatio: 7.25 } }));
    await claude.call("open_project", { folder: project });
    // found before the page is there, as in Joe's first try
    expect((await claude.call("find_route", { limit_seconds: 7 })).text).toMatch(/7\.25:1/);
    await openPlan(page, port);
    await expect(page.getByTestId("plan-robot")).toContainText("6.75:1");
    await page.getByTestId("plan-claude").click();
    await expect(page.getByTestId("plan-robot")).toContainText("7.25:1", SLOW);
    await expect(page.getByTestId("plan-robot")).toContainText("Practice");
    await expect(items(page).first()).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("plan-old")).toHaveCount(0);
    // still out of date after a reload
    await claude.call("describe_robot", { weight_pounds: 100 });
    await expect(page.getByTestId("plan-old")).toBeVisible(SLOW);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("page-plan").click();
    await expect(page.getByTestId("plan-old")).toBeVisible(SLOW);
  });
});

test("fits a narrow window, with Claude below the field", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 760 });
  await openPlan(page);
  const [field, side] = [await page.getByTestId("plan-field").boundingBox(), await page.locator(".plan-side").boundingBox()];
  expect(field!.y + field!.height).toBeLessThanOrEqual(side!.y + 1);
  expect(await page.evaluate(() => document.querySelector(".plan-page")!.scrollWidth - document.querySelector(".plan-page")!.clientWidth)).toBe(0);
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
