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
import { DEFAULT_FIELD, DEFAULT_ROBOT_SETTINGS } from "../src/model/project.ts";
import { PROTOCOL } from "../src/plan/board.ts";
import { fetchEvent } from "../src/plan/visionScout.ts";

const SLOW = { timeout: 45_000 };

async function openPlan(page: Page, port?: number) {
  await page.addInitScript((p) => {
    localStorage.setItem("pathEditor.quickStartSeen", "1");
    if (p) localStorage.setItem("pathEditor.claudePort", String(p));
  }, port);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByTestId("page-plan").click();
  await expect(page.getByTestId("claude")).toBeVisible();
}
/** Opens what is behind the Claude button. */
const openClaude = (page: Page) => page.getByTestId("claude").click();
async function connected(page: Page, claude: any, port: number) {
  await openPlan(page, port);
  await openClaude(page);
  await page.getByTestId("plan-claude").click();
  await expect(page.getByTestId("plan-claude")).toContainText("Claude connected", SLOW);
  await page.keyboard.press("Escape");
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
  await page.getByRole("button", { name: /Which MK4i gearing/ }).click();
  await expect(page.getByLabel("Copied")).toHaveCount(1);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Which MK4i gearing is best for us?");
  await openClaude(page);
  await expect(page.getByRole("link", { name: "Add Myelin to Claude" })).toHaveAttribute("href", "https://paths.frc5712.com/myelin.mcpb");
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
      await openClaude(page);
      await page.getByTestId("plan-claude").click();
      await expect(page.getByTestId("plan-claude-message")).toHaveText(says);
      await expect(page.getByRole("link", { name: "Add Myelin to Claude" })).toBeVisible();
    } finally {
      other.closeAllConnections();
      other.close();
    }
  });
}

for (const [copy, version, update, says] of [
  ["an older one", "0.0.9", null, "links to"],
  ["one from before it said its version", null, null, "links to"],
  ["an older one that has fetched the newer", "0.0.9", "ready", "asks for a restart for"],
  ["an older one that will fetch the newer", "0.0.9", "auto", "doesn't mention"],
  ["an older one that couldn't fetch the newer", "0.0.9", "failed", "links to"],
  ["this one", mcp.version, null, "doesn't mention"],
  ["a newer one", "99.0.0", null, "doesn't mention"],
] as const) {
  test(`connected to ${copy}, it ${says} a newer Myelin for Claude`, async ({ page }) => {
    const other = createServer((q, a) => {
      a.writeHead(q.url === "/events" ? 200 : 204, { "content-type": "text/event-stream", "access-control-allow-origin": "*", "access-control-allow-headers": "*" });
      if (q.url !== "/events") return void a.end();
      if (version) a.write(`event: version\ndata: ${JSON.stringify(version)}\n\n`);
      if (update) a.write(`event: update\ndata: ${JSON.stringify(update)}\n\n`);
      a.write(`event: hello\ndata: ${PROTOCOL}\n\n`);
    });
    await new Promise<void>((up) => other.listen(0, "127.0.0.1", up));
    try {
      await openPlan(page, (other.address() as AddressInfo).port);
      await openClaude(page);
      await page.getByTestId("plan-claude").click();
      await expect(page.getByTestId("plan-claude")).toHaveText("Claude connected");
      const link = page.getByRole("link", { name: "Update Myelin in Claude" });
      if (says === "links to") await expect(link).toHaveAttribute("href", "https://paths.frc5712.com/myelin.mcpb");
      else await expect(link).toHaveCount(0);
      await expect(page.getByTestId("plan-claude-restart")).toHaveCount(says === "asks for a restart for" ? 1 : 0);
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
      what_ifs: [{ name: "Upper bump blocked", blocked: ["upper bump"] }, { name: "Tall and heavy", robot: { fits_trench: false, weight_pounds: 150 } }],
    });
    expect(told.text).toMatch(/on their Plan page/);
    const table = page.getByTestId("plan-compare");
    await expect(table.locator("tbody tr")).toHaveCount(3, SLOW);
    await expect(table.locator("thead th")).toHaveText(["upper middle", "depot", "All of them"]);
    await expect(table.getByRole("rowheader", { name: /Tall and heavy/ })).toContainText("too tall for the trench, 150 lb");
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
    await page.getByTestId("my-robot").click();
    await claude.call("describe_robot", { weight_pounds: 101, holds: 30 });
    await expect(page.getByTestId("plan-robot")).toContainText("101 lb", SLOW);
    await expect(page.getByTestId("plan-sheet-holds")).toHaveValue("30");
    await expect(page.getByTestId("plan-old")).toBeVisible();
    await page.getByTestId("plan-robot-back").click();
    await expect(page.getByTestId("plan-robot")).not.toContainText("101 lb");
    // what it holds stays, and the plan was made without it
    await expect(page.getByTestId("plan-old")).toBeVisible();
    await expect(async () => expect((await claude.call("see_plan_page")).text).not.toMatch(/101 lb/)).toPass(SLOW);

    // the year's questions are answered here too, stay when the rest is undone, and a cleared one is blank again
    await expect(page.getByTestId("plan-sheet-holds")).toHaveValue("30");
    await page.getByTestId("plan-sheet-scoresPerSecond").fill("10");
    await page.getByTestId("plan-sheet-scoresPerSecond").press("Enter");
    await page.getByTestId("plan-sheet").getByText("Yes", { exact: true }).click();
    await page.getByTestId("plan-sheet").screenshot({ path: "test-results/plan-sheet.png" });
    await page.getByTestId("plan-sheet-holds").fill("");
    await page.getByTestId("plan-sheet-holds").press("Enter");
    await expect(async () => expect((await claude.call("see_plan_page")).text).toMatch(/kept for next time: Fuel it shoots a second: 10; Fits under the trench: yes\. Blank.*"Fuel it holds"/)).toPass(SLOW);

    // back by itself after a reload
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("page-plan").click();
    await expect(page.getByTestId("claude")).toContainText("Claude, connected", SLOW);
    await expect(items(page)).toHaveCount(1, SLOW);
    await claude.close();
    await expect(page.getByTestId("claude")).not.toContainText(", connected", SLOW);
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
    await page.getByTestId("my-robot").click();
    await expect(page.getByTestId("plan-robot")).toContainText("6.75:1");
    await openClaude(page);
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

/** A place on the whole field as it is shown while spots are changed, in the window's pixels. */
async function onField(page: Page, x: number, y: number) {
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const box = (await page.locator(".plan-field canvas").first().boundingBox())!;
  const [wide, high] = [box.width - 60, box.height - 70];
  const scale = Math.min(wide / 16.54, high / 8.07);
  return { x: box.x + 30 + wide / 2 + x * scale, y: box.y + 58 + high / 2 - y * scale };
}

test("plays teams' own autos together, as tracked", async ({ page }, info) => {
  await withClaude(info.workerIndex, async (claude, port) => {
    await connected(page, claude, port);
    const auto = (y: number, x: number) => [[0, -4.7, y, 0.4], [2, x, y, 0.4], [20, x, y, 0.4]];
    await claude.call("compare_autos", { robots: [{ teams: ["99901"], path: auto(3.4, 0), fuel: 30 }, { teams: ["99902"], path: auto(-3.4, 0), fuel: 20 }, { teams: ["99903"], path: auto(0, -6), fuel: 8 }] });
    await expect(items(page)).toHaveCount(1, SLOW);
    await expect(items(page)).toContainText("99901, 99902, 99903");
    await expect(items(page)).toContainText("58 fuel");
    await expect(page.getByTestId("plan-add")).toHaveCount(0);
    await expect(page.locator(".plan-side")).toContainText("As tracked from match video");
    await page.screenshot({ path: "test-results/plan-together.png" });
  });
});

test("adds, moves, turns and removes spots on the field, and keeps them", async ({ page }) => {
  await openPlan(page, 9);
  await page.getByTestId("my-robot").click();
  const card = page.getByTestId("spot-card");
  const press = async (x: number, y: number) => {
    const at = await onField(page, x, y);
    await page.mouse.click(at.x, at.y);
  };
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2);
    await page.mouse.move(to.x, to.y);
    await page.mouse.up();
  };
  await press(-6, 0);
  await expect(card).toBeVisible();
  await expect(page.getByTestId("spot-name")).toBeFocused();
  await page.getByTestId("spot-name").fill("Steal 1");
  await page.keyboard.press("Enter");
  await expect(card.getByRole("radio", { name: "Pickup" })).toHaveAttribute("aria-checked", "true");
  await card.getByRole("radio", { name: "Scoring" }).click();

  await drag(await onField(page, -6, 0), await onField(page, -5, 1));
  const [x, y, turn] = ["X", "Y", "Rotation"].map((name) => card.getByRole("textbox", { name, exact: true })) as [any, any, any];
  await expect(async () => expect(Math.abs(Number(await x.inputValue()) + 5)).toBeLessThan(0.05)).toPass();
  await expect(async () => expect(Math.abs(Number(await y.inputValue()) - 1)).toBeLessThan(0.05)).toPass();
  // the handle is ahead of the robot, which faces right
  const spot = await onField(page, -5, 1);
  await drag({ x: spot.x + 45, y: spot.y }, { x: spot.x, y: spot.y - 60 });
  await expect(turn).toHaveValue("90");
  await page.screenshot({ path: "test-results/plan-spot.png" });

  // each of its numbers from another point
  await card.getByRole("button", { name: "Y from another point" }).click();
  await page.screenshot({ path: "test-results/plan-spot-from.png" });
  await page.getByRole("menuitem", { name: /^outpost/ }).click();
  await expect(y).toHaveValue("-3.3");
  await card.getByRole("button", { name: "Rotation from another point" }).click();
  await page.getByRole("menuitem", { name: /^blue depot/ }).click();
  await expect(turn).toHaveValue("0");

  // a press beside the card closes it and adds nothing
  await press(3, 1);
  await expect(card).toBeHidden();

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByTestId("page-plan").click();
  await page.getByTestId("my-robot").click();
  const now = await onField(page, Number(-5), -3.3);
  await page.mouse.click(now.x, now.y);
  await expect(page.getByTestId("spot-name")).toHaveValue("Steal 1");
  await expect(card.getByRole("radio", { name: "Scoring" })).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("spot-delete").click();
  await expect(card).toBeHidden();
  await page.keyboard.press("Control+z");
  await page.mouse.click(now.x, now.y);
  await expect(page.getByTestId("spot-name")).toHaveValue("Steal 1");
});

test("the page and Claude change the same spots, also over an answer", async ({ page }, info) => {
  await withClaude(info.workerIndex, async (claude, port) => {
    await connected(page, claude, port);
    await claude.call("edit_spots", { changes: [{ name: "Steal 1", for: "pickup", x: 1, y: 1, heading_degrees: 180 }] });
    const card = page.getByTestId("spot-card");
    // they are on the field to talk about, until they are turned off
    await expect(page.getByTestId("points")).toHaveAttribute("aria-pressed", "true", SLOW);
    await page.screenshot({ path: "test-results/plan-points.png" });
    await page.getByTestId("my-robot").click();
    const at = await onField(page, 1, 1);
    await expect(async () => {
      await page.mouse.click(at.x, at.y);
      await expect(page.getByTestId("spot-name")).toHaveValue("Steal 1", { timeout: 500 });
    }).toPass(SLOW);
    await claude.call("find_cycles", { score: ["upper shot"], pickup: ["Steal 1"] });
    await expect(items(page)).toHaveCount(1, SLOW);
    await expect(card).toBeHidden();

    // Edit points brings them back over the answer, and moving the one it goes to makes it old
    await page.getByRole("button", { name: "Edit points" }).click();
    const now = await onField(page, 1, 1); // the timeline has moved it
    await page.mouse.click(now.x, now.y);
    await page.screenshot({ path: "test-results/plan-spots-over.png" });
    await card.getByRole("textbox", { name: "X", exact: true }).fill("1.5");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("plan-old")).toContainText("Steal 1 has moved since", SLOW);
    await expect(async () => expect((await claude.call("look_at_field")).text).toMatch(/"Steal 1" \(pickup\) at 1\.50, 1\.00/)).toPass(SLOW);
    await page.getByRole("button", { name: "Play" }).click();
    await expect(card).toBeHidden();
    await expect(page.getByRole("button", { name: "Edit points" })).toHaveAttribute("aria-pressed", "false");

    // the same spots in Draw, all of them named points
    await page.getByTestId("page-editor").click();
    expect(await page.evaluate(() => (window as any).pathEditorTest.doc().namedPoints.map((p: any) => p.name))).toEqual(["front shot", "lower shot", "upper shot", "outpost", "depot", "lower middle", "upper middle", "middle", "Steal 1"]);
    await page.screenshot({ path: "test-results/draw-spots.png" });
  });
});

test("an answer comes up over the match, and both stay to go back to", async ({ page }, info) => {
  await withClaude(info.workerIndex, async (claude, port) => {
    await openPlan(page, port);
    await expect(page.getByTestId("points")).toHaveCount(0);
    await openClaude(page);
    await page.getByTestId("plan-claude").click();
    await expect(page.getByTestId("plan-claude")).toContainText("Claude connected", SLOW);
    await page.keyboard.press("Escape");
    // the points are off until they are asked for
    const points = page.getByTestId("points");
    await expect(points).toHaveAttribute("aria-pressed", "false");
    await claude.call("find_cycles", { score: ["upper shot"], pickup: ["upper middle"] });
    await expect(items(page)).toHaveCount(1, SLOW);
    await points.click();
    await expect(points).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: "test-results/plan-answer-points.png" });
    await page.getByTestId("back-to-match").click();
    await expect(items(page)).toHaveCount(0);
    await expect(page.getByTestId("alliances-event")).toBeVisible();
    await expect(async () => expect((await claude.call("see_plan_page")).text).not.toMatch(/On show: /)).toPass(SLOW);
    await page.getByTestId("show-answer").click();
    await expect(items(page)).toHaveCount(1);
    // a new one comes up by itself
    await page.getByTestId("back-to-match").click();
    await claude.call("find_cycles", { score: ["lower shot"], pickup: ["lower middle"] });
    await expect(items(page)).toHaveCount(1, SLOW);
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
    await openClaude(page);
    await page.getByTestId("plan-claude").click();
    await expect(page.getByTestId("plan-claude-message")).toContainText("Allow it in the site settings", SLOW);
    await allow("granted");
    await page.getByTestId("plan-claude").click();
    await expect(page.getByTestId("plan-claude")).toContainText("Claude connected", SLOW);
  });
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a set of autos from Claude is changed by hand, and Claude sees the change", async ({ page }, info) => {
  await withClaude(info.workerIndex, async (claude, port, home) => {
    // as kept by Claude's side, and as the page downloads it
    const { EVENT_ZIP } = await import("../test/madeUpEvent.ts");
    const headers = { "access-control-allow-origin": "*", "last-modified": "Wed, 30 Dec 2026 03:31:00 GMT" };
    await page.context().route("https://data.frcscout.app/**", (r) => (r.request().url().endsWith(".zip") ? r.fulfill({ headers, body: EVENT_ZIP }) : r.fulfill({ headers, json: { events: {} } })));
    for (const other of ["https://api.frc-colors.com/**", "https://api.statbotics.io/**"]) await page.context().route(other, (r) => r.fulfill({ headers, status: 503 }));
    const event = await fetchEvent("2026fake", DEFAULT_FIELD, null, async () => new Response(new Uint8Array(EVENT_ZIP)));
    await mkdir(join(home, "vision-scout"), { recursive: true });
    await writeFile(join(home, "vision-scout", "2026fake.json"), JSON.stringify(event));
    await connected(page, claude, port);
    expect((await claude.call("compare_autos", { event: "2026fake", robots: [{ teams: [99901], side: "as_run" }, { teams: [99903], side: "other", wait: 2 }] })).isError).toBe(false);
    await page.getByTestId("plan-take-lineup").click();
    await expect(page.getByTestId("wait-99903")).toHaveValue("2", SLOW);
    await page.getByTestId("wait-99903").fill("4");
    await page.keyboard.press("Enter");
    await expect(async () => expect((await claude.call("see_plan_page")).text).toMatch(/alliances at 2026fake: ours 99901 .*99903 .* from the other side after 4 s/)).toPass(SLOW);

    // Claude sets it up and draws, in its own colour; the user's drawing is told to it, and clearing one leaves the other
    const told = await claude.call("set_up_alliances", { part: "teleop", theirs: [{ team: 99902 }], show: "trips", draw: [{ kind: "arrow", points: [[0, 0], [5, 2]], text: "Go this way" }, { kind: "circle", points: [[-5, 1]], from_their_end: true }, { kind: "box", points: [[1, 1], [2, 2]] }] });
    expect(told.text).toMatch(/3 drawings in pink/);
    await expect(page.getByTestId("robot-99902")).toBeVisible(SLOW);
    await expect(page.getByTestId("robot-99903")).toBeVisible();
    await expect(page.getByRole("radio", { name: "Trips" })).toBeChecked();
    await page.getByTestId("pen").click();
    const box = (await page.locator(".v-stage > canvas").boundingBox())!;
    await page.mouse.move(box.x + 200, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 300, box.y + 340, { steps: 5 });
    await page.mouse.up();
    await expect(async () => expect((await claude.call("see_plan_page")).text).toMatch(/theirs 99902 .*teleop, trips, all matches; drawn by the user, .*white \(/)).toPass(SLOW);
    await page.getByTestId("points").click();
    await page.screenshot({ path: "test-results/plan-claude-drew.png" });
    await page.getByTestId("pen-clear-claude").click();
    await expect(page.getByTestId("pen-clear-claude")).toHaveCount(0);
    await expect(page.getByTestId("pen-clear")).toBeVisible();
    // what it asked for isn't done again after a reload
    await page.reload();
    await page.getByTestId("page-plan").click();
    await expect(page.getByTestId("pen-clear")).toBeVisible(SLOW);
    await page.waitForTimeout(1500);
    await expect(page.getByTestId("pen-clear-claude")).toHaveCount(0);
  });
});
