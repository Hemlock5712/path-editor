// The documentation site's screenshots: the editor itself, with one small project open in all of them, so the names in
// a picture are the names in the code beside it. Saved to docs/src/assets/editor/.
//
//   npx playwright test --config playwright.screens.config.ts docs

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { clickIn, closeCard, openList, pointOnField } from "../e2e/ui.ts";
import { CLOSE, open, THROUGH_HUB, toMiddle } from "./docsProject.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");
const OUT = join(REPO, "docs", "src", "assets", "editor");

test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
test.describe.configure({ mode: "parallel", timeout: 60_000 });

/** The tools and the field, without the lists. */
const FIELD = { x: 0, y: 56, width: 936, height: 564 };
async function shot(page: Page, name: string, clip?: { x: number; y: number; width: number; height: number }): Promise<void> {
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, `${name}.png`), animations: "disabled", ...(clip && { clip }) });
}
const away = (page: Page) => page.mouse.move(640, 2);
async function click(page: Page, x: number, y: number): Promise<void> {
  const p = await pointOnField(page, x, y);
  await page.mouse.click(p.x, p.y);
}
test("a path, its charts, the preview, and blue's view", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("checks-badge")).toHaveText("No problems");
  await away(page);
  await shot(page, "path");
  await clickIn(page, "view-menu", "charts-toggle");
  await away(page);
  await shot(page, "charts");
  await clickIn(page, "view-menu", "charts-toggle");
  await clickIn(page, "view-menu", "alliance");
  await away(page);
  await shot(page, "blue", FIELD);
});

test("a point and an event", async ({ page }) => {
  await open(page, CLOSE);
  await click(page, -2.7, -3.3);
  await away(page);
  await shot(page, "waypoint", FIELD);
  await page.keyboard.press("Escape");
  await closeCard(page);
  await openList(page, "events");
  await page.getByTestId("event-item-0").click();
  await away(page);
  await shot(page, "event");
});

test("the planner's way round an obstacle", async ({ page }) => {
  await open(page, { zoom: 1.5, centerX: -4, centerY: 0 }, "ThroughHub", THROUGH_HUB);
  await page.getByTestId("optimise-path").click();
  await expect(page.getByTestId("optimise-apply")).toBeVisible({ timeout: 30_000 });
  await away(page);
  await shot(page, "route");
});

test("the path menu, an auto and the 3D view", async ({ page }) => {
  await open(page);
  await page.getByTestId("path-menu").click();
  await shot(page, "path-menu", { x: 0, y: 0, width: 936, height: 500 });
  await page.keyboard.press("Escape");
  await clickIn(page, "path-menu", "auto-TwoShots");
  await expect(page.getByTestId("auto-total")).not.toContainText("…");
  await page.getByTestId("auto-step-1").click();
  await away(page);
  await shot(page, "auto");
  await clickIn(page, "path-menu", "tab-ToMiddle");
  await page.getByTestId("view-3d").click();
  await expect(page.getByTestId("run-timeline")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(4000);
  await page.getByTestId("run-play").click();
  await page.waitForTimeout(700);
  await page.getByTestId("run-play").click();
  await away(page);
  await shot(page, "3d");
});

test("the Robot page", async ({ page }) => {
  await open(page);
  await page.getByTestId("settings").click();
  await page.getByRole("group", { name: "Match your robot code" }).or(page.locator('[aria-label="Match your robot code"]')).first().evaluate((e) => e.scrollIntoView({ block: "start" }));
  await away(page);
  await shot(page, "robot");
  for (const name of ["Follower", "Field"]) {
    await page.getByRole("button", { name, exact: true }).or(page.getByRole("tab", { name, exact: true })).first().click();
    await page.getByTestId("settings-page").evaluate((e) => [e, ...e.querySelectorAll("*")].forEach((x) => x.scrollTo(0, 0)));
    await shot(page, `robot-${name.toLowerCase()}`);
  }
});

// The library itself, driving the upper side's ToMiddle on a simulated drivetrain (lib's nt4Server; needs JAVA_HOME), as Review draws it.
test("a run on the Review page", async ({ page }) => {
  test.setTimeout(240_000);
  const file = join(mkdtempSync(join(tmpdir(), "myelin-docs-")), "UpperToMiddle.path.json");
  writeFileSync(file, toMiddle(1)); // the play bar covers the lower side
  const port = 5898;
  const windows = process.platform === "win32";
  const server: ChildProcess = spawn(join(REPO, "lib", windows ? "gradlew.bat" : "gradlew"), ["-p", "lib", "nt4Server", "--no-daemon", "-q", `-Pnt4Port=${port}`, "-Pnt4Seconds=60", `-Pnt4Path=${file}`], { cwd: REPO, shell: windows, detached: !windows });
  try {
    let output = "";
    await new Promise<void>((ready, failed) => {
      const read = (chunk: Buffer) => {
        output += chunk.toString();
        if (output.includes("NT4 READY")) ready();
      };
      server.stdout!.on("data", read);
      server.stderr!.on("data", read);
      server.on("exit", (code) => failed(new Error(`the NT4 server exited (${String(code)}):\n${output}`)));
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => localStorage.setItem("pathEditor.quickStartSeen", "1"));
    await page.goto("/");
    await page.getByTestId("page-telemetry").click();
    await page.getByTestId("review-live").click();
    await page.getByTestId("live-target").click();
    await page.getByRole("option", { name: "Other address" }).click();
    await page.getByTestId("live-address").fill("127.0.0.1");
    await page.getByTestId("live-address").press("Enter");
    await page.getByLabel("Port", { exact: true }).fill(String(port));
    await page.getByLabel("Port", { exact: true }).press("Enter");
    await page.getByTestId("live-connect").click();
    await expect.poll(async () => page.getByTestId("run-item").count(), { timeout: 30_000 }).toBeGreaterThan(1);
    await page.getByTestId("run-item").last().click(); // the first: the later ones begin with a jump back to the start
    await expect(page.getByTestId("summary-events")).toContainText("1/1");
    await page.getByTestId("run-scrub").press("End");
    await away(page);
    await shot(page, "telemetry");
  } finally {
    if (windows) spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"]);
    else if (server.pid && server.exitCode === null) process.kill(-server.pid, "SIGTERM"); // gradle and the server it started
  }
});
