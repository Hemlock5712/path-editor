// Draw's 3D view in the built app: the simulated robot drives the path in 3D with no models on hand, a picked
// AdvantageScope folder replaces the plain robot and is remembered, and its parts are there to move.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { boxGlb } from "../test/tinyGlb.ts";

async function drawPath(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem("pathEditor.quickStartSeen", "1"));
  await page.goto("/");
  await expect(page.getByTestId("path-stats")).toContainText("no path yet");
  await page.waitForFunction(() => (window as unknown as { pathEditorTest?: { toCanvas(x: number, y: number): unknown } }).pathEditorTest?.toCanvas(0, 0));
  const box = (await page.getByTestId("field").boundingBox())!;
  for (const [x, y] of [[-6, 1.5], [-1.5, 1.5]]) {
    const [px, py] = await page.evaluate(([a, b]) => (window as unknown as { pathEditorTest: { toCanvas(x: number, y: number): [number, number] } }).pathEditorTest.toCanvas(a!, b!), [x, y]);
    await page.mouse.dblclick(box.x + px, box.y + py);
  }
  await page.keyboard.press("Escape");
}

test("plays the simulated run to its end, and leaves the editor's playback as it was", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await drawPath(page);
  await page.getByTestId("view-3d").click();
  const timeline = page.getByTestId("run-timeline");
  await expect(timeline).toBeVisible();
  // it says 1 until the run has been simulated
  await expect.poll(async () => Number(await timeline.getAttribute("aria-valuemax"))).toBeGreaterThan(1);
  const end = Number(await timeline.getAttribute("aria-valuemax"));
  for (const camera of ["Field", "Top", "Driver", "Follow"]) await page.getByRole("radio", { name: camera }).click();
  // the button's names as they change: without a graphics card the run can be over before a look at it
  const names = await page.getByTestId("run-play").evaluateHandle((button) => {
    const seen: string[] = [];
    new MutationObserver(() => seen.push(button.getAttribute("aria-label")!)).observe(button, { attributeFilter: ["aria-label"] });
    return seen;
  });
  await page.getByTestId("run-play").click();
  await expect(timeline).toHaveAttribute("aria-valuenow", String(end), { timeout: 15_000 });
  await expect.poll(() => names.jsonValue()).toEqual(["Pause", "Play"]);
  await page.getByTestId("view-2d").click();
  await expect(page.getByTestId("path-stats")).toBeVisible();
  expect(errors).toEqual([]);
});

test("shows the run for either alliance, with the driver behind that alliance's wall", async ({ page }, info) => {
  await drawPath(page);
  await page.getByTestId("view-3d").click();
  await page.getByRole("radio", { name: "Driver" }).click();
  const blue = page.getByRole("radio", { name: "Blue" });
  await expect(blue).toHaveAttribute("aria-checked", "false");
  await expect(page.getByRole("radio", { name: "Driver" })).toHaveAttribute("data-tip", "From behind the red wall");
  await page.waitForTimeout(1500);
  await page.screenshot({ path: info.outputPath("driver-red.png") });
  await page.keyboard.press("a");
  await expect(blue).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("radio", { name: "Driver" })).toHaveAttribute("data-tip", "From behind the blue wall");
  await page.waitForTimeout(500);
  const stations = page.getByRole("radiogroup", { name: "Driver station" });
  for (const n of ["1", "2", "3"]) {
    await stations.getByRole("radio", { name: n }).click();
    await expect(stations.getByRole("radio", { name: n })).toHaveAttribute("aria-checked", "true");
    await page.waitForTimeout(300);
    await page.screenshot({ path: info.outputPath(`driver-blue-${n}.png`) });
  }
  await page.getByRole("radio", { name: "Top" }).click();
  await expect(stations).toHaveCount(0);
  await page.waitForTimeout(500);
  await page.screenshot({ path: info.outputPath("top-blue.png") });
  // it is the editor's own switch
  await page.getByTestId("view-2d").click();
  await expect(page.getByTestId("view-menu")).toContainText("Blue view");
});

test("drives over the bump, says what it did, and can be told not to", async ({ page }) => {
  await drawPath(page); // straight across the red bump
  await page.getByTestId("view-3d").click();
  await page.getByTestId("run-models").click();
  await expect(page.getByTestId("run-bump-words")).toContainText("than on a flat floor");
  await expect(page.getByTestId("run-bump")).toBeVisible();
  await page.getByTestId("run-bumps").click();
  await expect(page.getByTestId("run-bump-words")).toHaveCount(0);
  await expect(page.getByTestId("run-bump")).toHaveCount(0);
});

test("says so when there is no path to drive", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pathEditor.quickStartSeen", "1"));
  await page.goto("/");
  await page.getByTestId("view-3d").click();
  await expect(page.getByText("This path has nothing to drive yet.")).toBeVisible();
});

test("loads a picked robot, moves its parts, and remembers both", async ({ page }, info) => {
  const folder = join(info.outputDir, "Robot_Test");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "config.json"), JSON.stringify({ name: "Test robot", rotations: [], position: [0, 0, 0], components: [{ zeroedRotations: [], zeroedPosition: [0, 0, -0.3] }] }));
  writeFileSync(join(folder, "model.glb"), boxGlb("Chassis", [0.8, 0.8, 0.2], [0, 0, 0.1]));
  writeFileSync(join(folder, "model_0.glb"), boxGlb("Arm.001", [0.5, 0.1, 0.1], [0, 0, 0.3]));

  await drawPath(page);
  await page.getByTestId("view-3d").click();
  await page.getByTestId("run-models").click();
  await expect(page.getByTestId("run-robot")).toContainText("Swerve drive");
  await page.getByLabel("Choose an AdvantageScope model folder").setInputFiles(folder);
  await expect(page.getByTestId("run-robot")).toContainText("Test robot");
  await page.getByTestId("run-add-motion").click();
  await expect(page.getByTestId("run-motion")).toContainText("0: Arm");

  await page.reload();
  await page.getByTestId("view-3d").click();
  await page.getByTestId("run-models").click();
  await expect(page.getByTestId("run-robot")).toContainText("Test robot");
  await expect(page.getByTestId("run-motion")).toHaveCount(1);
});

test("a robot straight from SolidCraft, one .glb: it drives, its front can be turned, and it is remembered", async ({ page }, info) => {
  await drawPath(page);
  await page.getByTestId("view-3d").click();
  await page.getByTestId("run-models").click();
  await page.getByLabel("Choose a robot .glb file").setInputFiles(join(import.meta.dirname, "..", "test", "fixtures", "solidcraft-robot.glb"));
  await expect(page.getByTestId("run-robot")).toContainText("solidcraft-robot");
  await expect(page.getByTestId("run-front")).toContainText("+X");
  await page.waitForTimeout(500);
  await page.screenshot({ path: info.outputPath("front-x.png") });
  await page.getByTestId("run-front").click();
  await page.getByRole("option", { name: "−Y" }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: info.outputPath("front-minus-y.png") });

  await page.reload();
  await page.getByTestId("view-3d").click();
  await page.getByTestId("run-models").click();
  await expect(page.getByTestId("run-robot")).toContainText("solidcraft-robot");
  await expect(page.getByTestId("run-front")).toContainText("−Y");
});

test("a folder with no model in it says so", async ({ page }, info) => {
  const folder = join(info.outputDir, "empty");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "notes.txt"), "nothing");
  await page.goto("/");
  await page.getByTestId("view-3d").click();
  await page.getByTestId("run-models").click();
  await page.getByLabel("Choose an AdvantageScope model folder").setInputFiles(folder);
  await expect(page.getByRole("alert")).toContainText("no AdvantageScope model");
});

test("3D loads in the background: its button fills like a bar and opens when it is ready", async ({ page }) => {
  // hold the field's picture back, as on a slow connection
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/field-2026.png", async (route) => {
    await held;
    await route.continue();
  });
  await drawPath(page);
  await expect(page.getByTestId("view-3d")).toBeDisabled();
  await expect(page.getByRole("progressbar", { name: "Loading the 3D view" })).toBeVisible();
  release();
  await expect(page.getByTestId("view-3d")).toBeEnabled({ timeout: 20_000 });
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Run" })).toHaveCount(0);
  await page.getByTestId("view-3d").click();
  await expect(page.getByTestId("run-canvas")).toBeVisible();
  // editing keys do nothing there, and the switch is where it was
  await page.keyboard.press("Delete");
  await page.getByTestId("view-2d").click();
  await expect(page.getByTestId("path-stats")).toContainText("m/s");
});

test("opens with a plain swerve drive; our robot stays chosen once it is, and the swerve drive can be chosen again", async ({ page }, info) => {
  await drawPath(page);
  const robot = page.getByTestId("run-robot");
  const open = async () => {
    await page.getByTestId("view-3d").click();
    await page.getByTestId("run-models").click();
  };
  const choose = async (name: string) => {
    await robot.click();
    await page.getByRole("option", { name }).click();
    await expect(robot).toContainText(name);
  };
  await open();
  await expect(robot).toContainText("Swerve drive");
  await page.waitForTimeout(500);
  await page.screenshot({ path: info.outputPath("swerve-drive.png") });
  await choose("5712's 2026 robot");
  await page.getByTestId("run-add-motion").click();
  await expect(page.getByTestId("run-motion")).toContainText("0: Dual Wheel Shooter Assembly");
  await page.waitForTimeout(500);
  await page.screenshot({ path: info.outputPath("our-robot.png") });
  await page.reload();
  await open();
  await expect(robot).toContainText("5712's 2026 robot");
  await expect(page.getByTestId("run-motion")).toHaveCount(1);
  await choose("Swerve drive");
  await page.reload();
  await open();
  await expect(robot).toContainText("Swerve drive");
});
