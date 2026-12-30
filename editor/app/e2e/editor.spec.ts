// End to end in a real browser: open a (mocked) robot project folder, add waypoints and a named
// event on the canvas, save, reload, open the folder again, and save the path afresh: the file must
// come back byte for byte. The mock folder lives in localStorage, so it survives the reload.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { makePathSpec, makeWaypoint, writePath } from "../../core/src/index.ts";
import { closeCard, clickIn, folderFile, inMenu, installMockFolder, openList, openMore } from "./ui.ts";

const PATH_FILE = "src/main/deploy/paths/Path1.path.json";

/** Canvas pixels for a field point on the red view at the default zoom (the FieldView maths). */
async function fieldPoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const box = (await page.getByTestId("field").boundingBox())!;
  // through the view the field was last drawn with
  const [px, py] = await page.evaluate(
    ([fx, fy]) => (window as unknown as { pathEditorTest: { toCanvas(x: number, y: number): [number, number] } }).pathEditorTest.toCanvas(fx!, fy!),
    [x, y],
  );
  return { x: box.x + px, y: box.y + py };
}

async function clickField(page: Page, x: number, y: number): Promise<void> {
  const p = await fieldPoint(page, x, y);
  await page.mouse.click(p.x, p.y);
}

/** Waits for the field to stop moving (the layout settles just after load), so field points land where asked. */
async function fieldSettled(page: Page): Promise<void> {
  let last = "";
  await expect
    .poll(async () => {
      const box = JSON.stringify(await page.getByTestId("field").boundingBox());
      const same = box === last;
      last = box;
      // (a browser just started can take a while to draw it the first time)
      return same && (await page.evaluate(() => (window as unknown as { pathEditorTest: { toCanvas(x: number, y: number): unknown } }).pathEditorTest.toCanvas(0, 0))) !== null;
    }, { intervals: [150] })
    .toBe(true);
}

/** Double-clicks a field point, with Shift so it snaps to the 5 cm grid (exactly where asked). */
async function dblField(page: Page, x: number, y: number): Promise<void> {
  await closeCard(page);
  const p = await fieldPoint(page, x, y);
  await page.keyboard.down("Shift");
  await page.mouse.dblclick(p.x, p.y);
  await page.keyboard.up("Shift");
}

/** How many waypoints the active path has, as the Waypoints card lists them (a path being drawn too). */
async function listedWaypoints(page: Page): Promise<number> {
  await openCard(page, "Waypoints");
  return page.getByRole("list", { name: "Waypoints" }).getByRole("listitem").count();
}

/** Clicks a field point, with Shift so it snaps to the 5 cm grid (exactly where asked). */
async function shiftClickField(page: Page, x: number, y: number): Promise<void> {
  const p = await fieldPoint(page, x, y);
  await page.keyboard.down("Shift");
  await page.mouse.click(p.x, p.y);
  await page.keyboard.up("Shift");
}

/**
 * On a new, empty path (it opens in Draw): click a start at (-6.5, -1.5) and an end 2.5 m on (both facing 0),
 * then Enter: back in Select, with the end still selected.
 */
async function drawStarter(page: Page): Promise<void> {
  await expect(page.getByTestId("tool-draw")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("canvas-hint")).toContainText("Click the field to place the start");
  await fieldSettled(page);
  await shiftClickField(page, -6.5, -1.5);
  await expect(page.getByTestId("canvas-hint")).toContainText("Click the field to place the end");
  await shiftClickField(page, -4, -1.5);
  await expect(page.getByTestId("path-stats")).toContainText("top speed");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("tool-select")).toHaveAttribute("aria-checked", "true");
}

async function dragField(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const a = await fieldPoint(page, from.x, from.y);
  const b = await fieldPoint(page, to.x, to.y);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
}

interface Poses {
  waypoints: { x: number; y: number; heading: number; set: boolean; knobX: number; knobY: number }[];
  targets: { s: number; x: number; y: number; heading: number; knobX: number; knobY: number }[];
  plan: { s: number; x: number; y: number; heading: number; travel: number }[];
  collisions: { sFrom: number; sTo: number; message: string }[];
  clearanceMeters: number;
}

/** The active path's robots and plan, once the plan matches the document (the app's test hook). */
function poses(page: Page): Promise<Poses> {
  return page.evaluate(() => (window as unknown as { pathEditorTest: { poses(): Promise<Poses> } }).pathEditorTest.poses());
}

/** The document as the app's test hook reports it (just what these tests read). */
function doc(page: Page): Promise<{ selection: unknown }> {
  return page.evaluate(() => (window as unknown as { pathEditorTest: { doc(): { selection: unknown } } }).pathEditorTest.doc());
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** How many waypoints the active path has, once the plan has caught up. */
async function waypointCount(page: Page): Promise<number> {
  return (await poses(page)).waypoints.length;
}

/** The lists panel's tab for each section. */
const SECTION_TABS: Record<string, string> = {
  Waypoints: "path",
  "Global constraints": "path",
  "Start and end state": "path",
  "Rotation targets": "heading",
  "Point-towards zones": "heading",
  "Event markers": "events",
  "Constraint zones": "zones",
  "Named points": "points",
  "Optimiser settings": "optimise",
  "Sim preview": "optimise",
};

/** Closes the item's card and shows the lists panel on the tab with one of its sections. */
async function openCard(page: Page, title: string): Promise<void> {
  const back = page.getByTestId("inspector-back");
  if (await back.isVisible()) await back.click();
  await openList(page, SECTION_TABS[title]!);
}
const DEG = Math.PI / 180;

// The quick start shows on a first run; the tests that aren't about it start with it dismissed
test.beforeEach(async ({ page }, info) => {
  if (!info.title.includes("first run")) await page.addInitScript(() => localStorage.setItem("pathEditor.quickStartSeen", "1"));
});

test("add waypoints and an event, save, reload, and get the same file back", async ({ page }) => {
  await page.addInitScript(installMockFolder);
  await page.goto("/");
  await page.evaluate(() => localStorage.removeItem("mockFolder"));

  // an empty robot project folder: the editor starts a path in it
  await clickIn(page, "project-menu", "open-folder");
  await expect(page.getByTestId("status")).toContainText("No path files");
  await expect(page.getByTestId("project-name")).toContainText("robot-project");

  // the new path is empty: two double-clicks make a straight run along y = -1.5 from x = -6.5 to -4
  await drawStarter(page);
  // an event on it: M (marker), click the path, name it
  await page.keyboard.press("m");
  await clickField(page, -5.25, -1.5);
  await page.getByTestId("flow-name").fill("intakeDown");
  await page.getByTestId("flow-name").press("Enter");
  await expect(page.getByTestId("event-name-0")).toHaveValue("intakeDown");

  // two more waypoints: select the end, then each double-click adds one after the selected point
  await page.keyboard.press("v");
  await clickField(page, -4, -1.5);
  await dblField(page, -2.0, 1.0);
  await dblField(page, 1.0, -0.5);
  await expect.poll(() => waypointCount(page)).toBe(4);
  await expect(page.getByTestId("path-stats")).toContainText(" s");

  // undo and redo the last waypoint: the document comes back the same
  await page.keyboard.press("Control+z");
  await expect.poll(() => waypointCount(page)).toBe(3);
  await page.keyboard.press("Control+y");
  await expect.poll(() => waypointCount(page)).toBe(4);

  await page.getByTestId("save").click();
  await expect(page.getByTestId("status")).toContainText("Saved to robot-project");
  const saved = (await folderFile(page, PATH_FILE))!;
  expect(saved).toContain('"schema": 5');
  expect(saved).toContain('"headingMode": "hold"');
  expect(saved).toContain('{ "name": "intakeDown", "atWaypoint": 0.5 }');
  expect(saved.match(/"x":/g)).toHaveLength(4);
  const names = await folderFile(page, "src/main/java/frc/robot/PathEditorNames.java");
  expect(names).toContain(`PATH1("Path1")`);
  expect(names).toContain(`INTAKE_DOWN("intakeDown")`);
  expect(await folderFile(page, "src/main/deploy/paths/.pathproject.json")).toContain('"name": "Path1"');

  // reload, open the folder again: the path and its event are back
  await page.reload();
  await clickIn(page, "project-menu", "open-folder");
  await expect(page.getByTestId("status")).toContainText("Opened robot-project: 1 path");
  expect(await listedWaypoints(page)).toBe(4);
  await openCard(page, "Event markers");
  await page.getByTestId("event-item-0").click();
  await expect(page.getByTestId("event-name-0")).toHaveValue("intakeDown");

  // the blue view only changes the picture, never the file
  await page.keyboard.press("a");
  await expect(page.getByTestId("view-menu")).toHaveText("Blue view");

  // delete the file and save: the editor writes it again from what it loaded
  await page.evaluate((p) => {
    const files = JSON.parse(localStorage.getItem("mockFolder")!) as Record<string, string>;
    delete files[p];
    localStorage.setItem("mockFolder", JSON.stringify(files));
  }, PATH_FILE);
  await page.keyboard.press("Control+s");
  // two files: the path, and the sidecar, which keeps the blue view (editor-only, not in the path)
  await expect(page.getByTestId("status")).toContainText("2 written");
  expect(await folderFile(page, PATH_FILE)).toBe(saved);
  expect(await folderFile(page, "src/main/deploy/paths/.pathproject.json")).toContain('"alliance": "blue"');
});

test("Joe's auto: the cusp at its end is an error on the field, and resetting the curve ends the sim cleanly", async ({ page }) => {
  // the file as Joe had it, in a robot project folder
  const text = readFileSync(join(import.meta.dirname, "..", "test", "fixtures", "joe_cusp.path.json"), "utf8");
  await page.addInitScript(installMockFolder);
  await page.addInitScript((t) => {
    if (!localStorage.getItem("mockFolder")) localStorage.setItem("mockFolder", JSON.stringify({ "src/main/deploy/paths/JoeAuto.path.json": t }));
  }, text);
  await page.goto("/");
  await clickIn(page, "project-menu", "open-folder");
  await expect(page.getByTestId("status")).toContainText("Opened robot-project: 1 path");
  await expect(page.getByTestId("checks-badge")).toHaveClass(/error/);
  // the sim: the robot runs past the end and comes back
  type Sim = { finishSeconds: number; x: number[]; y: number[] } | null;
  const sim = (): Promise<Sim> => page.evaluate(() => (window as unknown as { pathEditorTest: { doc(): { sim: Sim } } }).pathEditorTest.doc().sim);
  // (the file is schema 3, which reads as red's with the same numbers)
  const goal = [-3.91553, 3.39881];
  const along = [-1, 0.022]; // the way it arrives (from waypoint 3), near enough -x
  const overshoot = (r: NonNullable<Sim>) => Math.max(...r.x.map((x, i) => (x - goal[0]!) * along[0]! + (r.y[i]! - goal[1]!) * along[1]!));
  await clickIn(page, "view-menu", "sim-toggle");
  await expect.poll(async () => (await sim()) !== null, { timeout: 30_000 }).toBe(true);
  const before = (await sim())!;
  expect(overshoot(before)).toBeGreaterThan(0.08);
  await page.getByTestId("checks-badge").click();
  const checks = page.getByTestId("checks");
  await expect(checks).toContainText(/The path reverses direction at s = 11\.6\d m \(a cusp\): the robot will overshoot and come back\./);
  await page.screenshot({ path: "test-results/cusp-before.png" });
  // the fix: waypoint 4's curve back to automatic
  await checks.getByRole("button", { name: "Reset waypoint 4's curve to auto" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("checks-badge")).not.toHaveClass(/error/);
  await expect.poll(async () => {
    const r = await sim();
    return r ? overshoot(r) : 1;
  }, { timeout: 30_000 }).toBeLessThan(0.03);
  expect(Number.isFinite((await sim())!.finishSeconds)).toBe(true);
  await page.mouse.move(2, 2);
  await page.screenshot({ path: "test-results/cusp-after.png" });
});

test("the layout holds at 1280 px and the checks see an obstacle", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(1280);
  await drawStarter(page);
  // draw an obstacle across the path: the bumper check reports the hit
  await page.keyboard.press("o");
  for (const [x, y] of [
    [-5.5, -1.5],
    [-5.0, -1.5],
    [-5.0, -0.5],
  ]) {
    await clickField(page, x!, y!);
  }
  await page.keyboard.press("Enter");
  // the checks are a badge on the field; its popover lists them
  await expect(page.getByTestId("checks-badge")).toContainText(/\d+ problem/);
  await page.getByTestId("checks-badge").click();
  await expect(page.getByTestId("checks")).toContainText(/Bumpers hit obstacle \d+/);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("checks-badge")).toContainText("No problems");
});

/** The plan's total time as the Path panel shows it ("…, 4.38 s, top …"). */
async function planSeconds(page: Page): Promise<number> {
  const text = (await page.getByTestId("path-stats").textContent()) ?? "";
  return Number(/([\d.]+) s/.exec(text)![1]);
}

test("Optimise path shortens a weave by reshaping its curve; the waypoints stay put; applying it is one undo step", async ({ page }) => {
  await page.goto("/");
  await fieldSettled(page);
  // a weave across the middle of the field, clear of the hubs
  for (const [x, y] of [
    [-2.5, -2],
    [-1.5, 1],
    [0, -2],
    [1.5, 1.5],
    [2.5, -1],
  ]) {
    await dblField(page, x!, y!);
  }
  await page.keyboard.press("Escape"); // nothing selected: the inspector shows the path overview
  await expect.poll(() => waypointCount(page)).toBe(5);
  const before = await planSeconds(page);
  const drawn = (await poses(page)).waypoints.map((w) => [w.x, w.y, w.heading, w.set]);

  // the Path panel's Optimise path, with its default budget; the new shape shows dashed until applied
  await expect(page.getByTestId("optimise-path")).toHaveAttribute("data-tip", /^Reshape the curve at 5 waypoints .*Waypoints and headings stay where they are/);
  await page.getByTestId("optimise-path").click();
  await expect(page.getByTestId("optimise-apply")).toBeVisible({ timeout: 20_000 });
  // the plan's time gives way to the result; the path itself waits for Apply
  await expect(page.getByTestId("optimise-status")).toContainText(`${before} s →`);
  expect((await poses(page)).waypoints.map((w) => [w.x, w.y, w.heading, w.set])).toEqual(drawn);
  await expect(page.getByTestId("optimise-status")).toContainText("faster");
  await page.getByTestId("optimise-apply").click();
  await expect.poll(() => planSeconds(page)).toBeLessThan(before * 0.98);
  // the curve changed, not the poses
  expect((await poses(page)).waypoints.map((w) => [w.x, w.y, w.heading, w.set])).toEqual(drawn);

  await page.keyboard.press("Control+z");
  await expect.poll(() => planSeconds(page)).toBe(before);
});

/** Whether the field canvas shows the collision red (#ef4444) within a few pixels of a field point. */
async function redNear(page: Page, x: number, y: number): Promise<boolean> {
  const p = await fieldPoint(page, x, y);
  return page.evaluate(
    ({ px, py }) => {
      const c = document.querySelector<HTMLCanvasElement>('[data-testid="field"]')!;
      const r = c.getBoundingClientRect();
      const k = c.width / r.width;
      const d = c.getContext("2d")!.getImageData(Math.round((px - r.left) * k) - 3, Math.round((py - r.top) * k) - 3, 7, 7).data;
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i]! - 0xef) < 14 && Math.abs(d[i + 1]! - 0x44) < 20 && Math.abs(d[i + 2]! - 0x44) < 20) return true;
      return false;
    },
    { px: p.x, py: p.y },
  );
}

test("the lines off a selected point bend the path from either side, and Optimise path keeps the one you set", async ({ page }) => {
  await page.goto("/");
  await fieldSettled(page);
  for (const [x, y] of [
    [-2, -2],
    [0, 0],
    [2, -2],
  ]) {
    await dblField(page, x!, y!);
  }
  await page.keyboard.press("Enter"); // back in Select
  await clickField(page, 0, 0);
  const file = async () =>
    (await page.evaluate(() => (window as unknown as { pathEditorTest: { doc(): { file: { waypoints: Record<string, number>[] } } } }).pathEditorTest.doc())).file.waypoints;
  await expect.poll(async () => (await file()).length).toBe(3);
  expect((await file())[1]).not.toHaveProperty("tangentDegrees");

  // the square behind the point: 1 m back along the way it is driven. Pull it round to 45° and further out
  const p = await poses(page);
  const mid = p.waypoints[1]!;
  const travel = p.plan.reduce((b, q) => (Math.hypot(q.x - mid.x, q.y - mid.y) < Math.hypot(b.x - mid.x, b.y - mid.y) ? q : b)).travel;
  await dragField(
    page,
    { x: mid.x - Math.cos(travel), y: mid.y - Math.sin(travel) },
    { x: mid.x - 1.3 * Math.cos(45 * DEG), y: mid.y - 1.3 * Math.sin(45 * DEG) },
  );
  const bent = (await file())[1]!;
  expect(bent.tangentDegrees).toBeCloseTo(45, 3);
  expect(bent.tangentScale).toBeCloseTo(1.3, 1);
  expect([bent.x, bent.y]).toEqual([mid.x, mid.y]);

  await expect(page.getByTestId("optimise-path")).toHaveAttribute("data-tip", /at 2 waypoints .*keeping the 1 you shaped by hand/);
  await page.getByTestId("optimise-path").click();
  await expect(page.getByTestId("optimise-apply")).toBeVisible({ timeout: 20_000 });
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await expect(page.getByTestId("optimise-apply")).toBeEnabled();
  await page.getByTestId("optimise-apply").click();
  const after = await file();
  expect(after[1]).toEqual(bent);
  expect(after[0]).toHaveProperty("tangentDegrees");
});

test("a path through the hub turns red and the hub with it; one press of Optimise finds a way round", async ({ page }) => {
  await page.goto("/");
  await drawStarter(page);
  await expect(page.getByTestId("checks-badge")).toContainText("No problems"); // the starter clears the hub
  // across the red hub (2026 field, x < 0): the new middle point sits over the hub's centre
  await dblField(page, -3.645, 0.3);
  await dblField(page, -0.5, 0);
  await page.keyboard.press("Escape");
  let p = await poses(page);
  expect(p.collisions.length).toBeGreaterThan(0);
  expect(p.collisions[0]!.message).toContain("red hub");
  await expect(page.getByTestId("checks-badge")).toHaveClass(/error/);
  await expect(page.getByTestId("optimise-clearance")).toContainText("hit the red hub");
  // the colliding stretch is drawn red on the path
  const hit = p.collisions[0]!;
  const at = (s: number) => p.plan.reduce((best, q) => (Math.abs(q.s - s) < Math.abs(best.s - s) ? q : best));
  const marks = [0.2, 0.35, 0.8].map((f) => at(hit.sFrom + f * (hit.sTo - hit.sFrom)));
  const red = await Promise.all(marks.map((q) => redNear(page, q.x, q.y)));
  expect(red.filter(Boolean).length).toBeGreaterThanOrEqual(2);
  await page.screenshot({ path: "test-results/obstacles-before.png" });

  // no curve through a point inside the hub is clear: it routes round it by itself
  await page.getByTestId("optimise-path").click();
  await expect(page.getByTestId("optimise-apply")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("optimise-status")).toContainText("Clears obstacles by");
  await page.getByTestId("optimise-apply").click();
  await expect.poll(async () => (await poses(page)).collisions.length).toBe(0);
  p = await poses(page);
  expect(p.clearanceMeters).toBeGreaterThanOrEqual(0.05 - 1e-9);
  await expect(page.getByTestId("optimise-clearance")).toContainText("Clears obstacles by");
  expect((await Promise.all(marks.map((q) => redNear(page, q.x, q.y)))).some(Boolean)).toBe(false);
  await page.screenshot({ path: "test-results/obstacles-after.png" });
});

test("Optimise path routes round the red hub with the robot's planner, shows it dashed, and applies as one undo step", async ({ page }) => {
  await page.goto("/");
  await drawStarter(page);
  await page.keyboard.press("Escape");
  await page.getByTestId("tool-select").click();
  await clickField(page, -4, -1.5);
  await dblField(page, -3.65, 0.3);
  await dblField(page, -0.5, 0);
  await page.keyboard.press("Escape");
  expect((await poses(page)).collisions.length).toBeGreaterThan(0);
  const drawn = (await poses(page)).waypoints;

  await page.getByTestId("optimise-path").click();
  await expect(page.getByTestId("optimise-apply")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("route-note")).toContainText(/Adds \d+ points? \(replacing 1 pass-through point\)/);
  const added = Number(/Adds (\d+)/.exec((await page.getByTestId("route-note").textContent())!)![1]);
  // nothing changes until Apply: the route is the dashed ghost
  expect((await poses(page)).waypoints).toHaveLength(4);
  await page.mouse.move(2, 2);
  await page.screenshot({ path: "test-results/route-ghost.png" });
  await page.getByTestId("optimise-apply").click();
  await expect.poll(async () => (await poses(page)).waypoints.length).toBe(4 - 1 + added);
  const p = await poses(page);
  expect(p.collisions).toEqual([]);
  expect(p.clearanceMeters).toBeGreaterThanOrEqual(0.05 - 1e-9);
  // the ends and the waypoint before the hub stay put; the route's points pass through
  expect([p.waypoints[0], p.waypoints[1], p.waypoints.at(-1)].map((w) => [w!.x, w!.y])).toEqual(
    [drawn[0], drawn[1], drawn[3]].map((w) => [w!.x, w!.y]),
  );
  expect(p.waypoints.slice(2, -1).every((w) => !w.set)).toBe(true);
  await page.screenshot({ path: "test-results/route-after.png" });

  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await poses(page)).waypoints.length).toBe(4);
  expect((await poses(page)).collisions.length).toBeGreaterThan(0);
});

const rotationTargets = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { pathEditorTest: { doc(): { file: { rotationTargets: unknown[] } } } }).pathEditorTest.doc().file.rotationTargets.length,
  );

/** Opens a project whose robot has a mechanism out 1 m past its front bumper, with one path between two poses (degrees). */
async function openLongRobot(page: Page, start: [number, number, number], end: [number, number, number]) {
  const at = ([x, y, heading]: [number, number, number]) => makeWaypoint(x, y, Number.NaN, 1, (heading * Math.PI) / 180);
  const spec = makePathSpec({ waypoints: [at(start), at(end)], maxMetersPerSecond: 4, maxMetersPerSecondSquared: 6, startFootprint: "out" });
  const robot = JSON.stringify({ bumperLengthMeters: 0.85, bumperWidthMeters: 0.85, footprints: [{ name: "out", frontMeters: 1 }] });
  await page.addInitScript(installMockFolder);
  await page.goto("/");
  await page.evaluate(
    ([t, r]) => localStorage.setItem("mockFolder", JSON.stringify({ "src/main/deploy/paths/Long.path.json": t, "src/main/deploy/paths/robot.json": r })),
    [writePath(spec), robot] as const,
  );
  await page.reload();
  await clickIn(page, "project-menu", "open-folder");
  await expect(page.getByTestId("status")).toContainText("Opened robot-project: 1 path");
}

test("Optimise path turns a long robot to get it through the gap beside the hub, and the turns become headings on the path", async ({ page }) => {
  await openLongRobot(page, [-6.2, -1.55, 90], [-1, -1.55, 90]);
  await page.getByTestId("optimise-path").click();
  await expect(page.getByTestId("optimise-apply")).toHaveText("Apply", { timeout: 30_000 });
  await expect(page.getByTestId("route-note")).toContainText(/Adds .*\d+ headings? so the robot fits/);
  const headings = Number(/(\d+) heading/.exec((await page.getByTestId("route-note").textContent())!)![1]);
  await page.mouse.move(2, 2);
  await page.screenshot({ path: "test-results/route-headings.png" });
  await page.getByTestId("optimise-apply").click();
  await expect.poll(() => rotationTargets(page)).toBe(headings);
  expect((await poses(page)).clearanceMeters).toBeGreaterThanOrEqual(0.05 - 1e-9);
});

test("Optimise path moves a point that is too close by itself; locked, it says that is what's in the way", async ({ page }) => {
  await page.goto("/");
  await fieldSettled(page);
  // the start's bumpers end up 3.9 cm from the top wall
  await dblField(page, -3.82, 3.2);
  await dblField(page, -0.55, 2.63);
  await dblField(page, -0.47, 0.53);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Point 0,/ }).click();
  const up = page.getByTestId("inspector").getByLabel("Up", { exact: true });
  await up.fill("3.571");
  await up.press("Enter");
  await expect(page.getByTestId("optimise-clearance")).toContainText("the wall");
  const drawn = (await poses(page)).waypoints;

  await openMore(page);
  await page.getByTestId("waypoint-lock").click();
  await page.getByTestId("optimise-path").click();
  await expect(page.getByTestId("optimise-status")).toContainText("Point 0 is 3.9 cm from the wall and needs 5 cm. Unlock it or move it.", { timeout: 30_000 });
  await page.screenshot({ path: "test-results/wall-locked.png" });
  await page.getByTestId("optimise-discard").click();
  await page.keyboard.press("Control+z");

  await page.getByTestId("optimise-path").click();
  await expect(page.getByTestId("optimise-apply")).toHaveText("Apply", { timeout: 30_000 });
  await expect(page.getByTestId("route-note")).toContainText(/Moves point 0 \d(\.\d)? cm clear of the wall\./);
  await page.screenshot({ path: "test-results/wall-moved.png" });
  await page.getByTestId("optimise-apply").click();
  await expect.poll(async () => (await poses(page)).collisions.length).toBe(0);
  const p = await poses(page);
  expect(p.clearanceMeters).toBeGreaterThanOrEqual(0.05 - 1e-9);
  expect(p.waypoints[0]!.y).toBeLessThan(3.571);
  expect(p.waypoints[0]!.y).toBeGreaterThan(3.53);
  expect(p.waypoints.slice(1).map((w) => [w.x, w.y])).toEqual(drawn.slice(1).map((w) => [w.x, w.y]));
});

test("a two-point path into the wall: Optimise is on, reshapes the curve clear of it, and undo brings the hit back", async ({ page }) => {
  await page.goto("/");
  await fieldSettled(page);
  // an empty project: two double-clicks along the near wall, the start facing 0°
  await dblField(page, -2.5, -3.45);
  await dblField(page, 1.5, -3.45);
  // turn the end to face 90°: halfway round, the bumpers' corner reaches the wall
  let p = await poses(page);
  const end = p.waypoints[1]!;
  await dragField(page, { x: end.knobX, y: end.knobY }, { x: end.x, y: end.y + 1 });
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await poses(page)).collisions.map((c) => c.message).join()).toContain("field wall");
  await expect(page.getByTestId("checks-badge")).toHaveClass(/error/);
  p = await poses(page);
  const drawn = p.waypoints.map((w) => [w.x, w.y, w.heading, w.set]);
  expect(drawn.map((w) => w[3])).toEqual([true, true]);

  const optimise = page.getByTestId("optimise-path");
  await expect(optimise).toBeEnabled();
  await expect(optimise).toHaveAttribute("data-tip", /^Reshape the curve at 2 waypoints/);
  await page.screenshot({ path: "test-results/wall-before.png" });
  await optimise.click();
  await expect(page.getByTestId("optimise-apply")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("optimise-apply").click();
  await expect.poll(async () => (await poses(page)).collisions.length).toBe(0);
  await expect(page.getByTestId("checks-badge")).not.toHaveClass(/error/);
  await page.getByTestId("checks-badge").click();
  await expect(page.getByTestId("checks")).not.toContainText("wall");
  await page.keyboard.press("Escape");
  // the same poses: only the curve (and so the speeds) changed
  expect((await poses(page)).waypoints.map((w) => [w.x, w.y, w.heading, w.set])).toEqual(drawn);
  await page.screenshot({ path: "test-results/wall-after.png" });

  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await poses(page)).collisions.map((c) => c.message).join()).toContain("field wall");
});

test("Draw: each click adds a point after the selected one, or to the end; Enter, Esc and right-click finish", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("path-stats")).toContainText("no path yet");
  // a new project opens in Draw: four clicks, four points, the newest selected each time
  await expect(page.getByTestId("tool-draw")).toHaveAttribute("aria-checked", "true");
  await fieldSettled(page);
  for (const [x, y] of [
    [-6.5, -1.5],
    [-4, -1.5],
    [-2, 1.5],
    [1, 0.5],
  ]) {
    await shiftClickField(page, x!, y!);
  }
  expect(await waypointCount(page)).toBe(4);
  expect((await doc(page)).selection).toEqual({ kind: "waypoint", index: 3 });
  // a double-click is one click, not two points
  await dblField(page, 3, 1);
  expect(await waypointCount(page)).toBe(5);
  // each point is its own undo step
  await page.keyboard.press("Control+z");
  expect(await waypointCount(page)).toBe(4);
  // a drag on the empty field moves the view, and adds nothing
  const before = await fieldPoint(page, 0, -3);
  await page.mouse.move(before.x, before.y);
  await page.mouse.down();
  await page.mouse.move(before.x + 60, before.y, { steps: 6 });
  await page.waitForTimeout(150); // held still, so letting go doesn't glide on
  await page.mouse.up();
  await expect.poll(async () => (await fieldPoint(page, 0, -3)).x - before.x).toBeGreaterThan(50);
  expect(await waypointCount(page)).toBe(4);
  // clicking a robot builds from it: the next point goes in between it and the one after
  await clickField(page, -6.5, -1.5);
  await shiftClickField(page, -5.5, 2);
  expect((await doc(page)).selection).toEqual({ kind: "waypoint", index: 1 });
  // undone or deleted, the next one still goes there
  await page.keyboard.press("Control+z");
  expect((await doc(page)).selection).toEqual({ kind: "waypoint", index: 0 });
  await shiftClickField(page, -5, 2.5);
  await page.keyboard.press("Delete");
  expect((await doc(page)).selection).toEqual({ kind: "waypoint", index: 0 });
  await shiftClickField(page, -5.5, 0.5);
  const p = await poses(page);
  expect(p.waypoints.map((w) => [Math.round(w.x * 10) / 10, Math.round(w.y * 10) / 10])).toEqual([
    [-6.5, -1.5],
    [-5.5, 0.5],
    [-4, -1.5],
    [-2, 1.5],
    [1, 0.5],
  ]);
  // with nothing selected, on the end
  await page.keyboard.press("Escape");
  await page.keyboard.press("w");
  await shiftClickField(page, 3, -0.5);
  expect((await doc(page)).selection).toEqual({ kind: "waypoint", index: 5 });
  await page.keyboard.press("Control+z");
  // Esc finishes (Select, nothing selected); W draws again; right-click on the field finishes too
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("tool-select")).toHaveAttribute("aria-checked", "true");
  expect((await doc(page)).selection).toBeNull();
  await page.keyboard.press("w");
  await expect(page.getByTestId("tool-draw")).toHaveAttribute("aria-checked", "true");
  const empty = await fieldPoint(page, 6, -3);
  await page.mouse.click(empty.x, empty.y, { button: "right" });
  await expect(page.getByTestId("tool-select")).toHaveAttribute("aria-checked", "true");
  expect(await waypointCount(page)).toBe(5);
  // a new path opens in Draw, its start where the last one ended
  await clickIn(page, "path-menu", "new-path");
  await expect(page.getByTestId("tool-draw")).toHaveAttribute("aria-checked", "true");
});

test("every point can be deleted, down to an empty field; saving removes the file, and undo brings the path back", async ({ page }) => {
  await page.addInitScript(installMockFolder);
  await page.goto("/");
  await drawStarter(page);
  await page.getByTestId("save").click();
  await expect(page.getByTestId("status")).toContainText("Saved to robot-project");
  expect(await folderFile(page, PATH_FILE)).toBeDefined();

  // the end, with the Delete key
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("status")).toContainText("Path1 needs a start and an end to be a path");
  await expect(page.getByTestId("canvas-hint")).toContainText("Double-click the field to place the end");
  await expect(page.getByTestId("path-stats")).toContainText("no path yet");
  // the start, from its menu
  const start = await fieldPoint(page, -6.5, -1.5);
  await page.mouse.click(start.x, start.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Delete waypoint" }).click();
  expect(await waypointCount(page)).toBe(0);
  await expect(page.getByTestId("canvas-hint")).toContainText("Double-click the field to place the start");
  await page.screenshot({ path: "test-results/deleted.png" });
  await page.getByTestId("save").click();
  await expect(page.getByTestId("status")).toContainText("1 removed");
  expect(await folderFile(page, PATH_FILE)).toBeUndefined();

  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  expect(await waypointCount(page)).toBe(2);
  // the card's button does it too
  await clickField(page, -4, -1.5);
  await page.getByTestId("delete-item").click();
  expect(await waypointCount(page)).toBe(1);
  // and it draws again from what is left
  await dblField(page, -3, -1);
  expect(await waypointCount(page)).toBe(2);
  await expect(page.getByTestId("path-stats")).toContainText("top speed");
});

test("Select: double-click adds a waypoint after the selected one; a single click never adds one", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("path-stats")).toContainText("no path yet");
  // in Select, a single click on an empty path does nothing but select nothing
  await page.keyboard.press("v");
  await clickField(page, -6, -2);
  expect(await listedWaypoints(page)).toBe(0);
  await page.keyboard.press("w");
  await drawStarter(page);
  expect(await listedWaypoints(page)).toBe(2);
  await clickField(page, 0, 2.5);
  expect(await listedWaypoints(page)).toBe(2);
  // with nothing selected a double-click only says how
  await page.keyboard.press("Escape");
  await clickField(page, -4, -1.5); // the end's card
  await clickField(page, 0, 2.5);
  expect(await listedWaypoints(page)).toBe(2);
  await page.waitForTimeout(700); // apart from a double-click
  await dblField(page, 0, 2.5);
  await expect(page.getByTestId("status")).toContainText("Select a waypoint, then double-click to add one after it");
  expect(await listedWaypoints(page)).toBe(2);
  // select the start: double-clicks build forward from it, each new point selected in turn
  await clickField(page, -6.5, -1.5);
  await dblField(page, -5.5, 0.5);
  await dblField(page, -5, 1.5);
  const p = await poses(page);
  expect(p.waypoints).toHaveLength(4);
  expect(p.waypoints.map((w) => [Math.round(w.x * 10) / 10, Math.round(w.y * 10) / 10])).toEqual([
    [-6.5, -1.5],
    [-5.5, 0.5],
    [-5, 1.5],
    [-4, -1.5],
  ]);
  expect(p.waypoints.map((w) => w.set)).toEqual([true, false, false, true]);
});

test("usability, first run: draw a typical swerve auto in about ten actions", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("path-stats")).toContainText("no path yet");
  // a first run shows the quick start; it goes for good once dismissed (not counted: it's a one-off)
  await expect(page.getByTestId("quick-start")).toBeVisible();
  await page.getByTestId("quick-start-dismiss").click();
  await expect(page.getByTestId("quick-start")).toHaveCount(0);
  await fieldSettled(page);

  let actions = 0;
  const act = async (what: () => Promise<void>) => {
    actions++;
    await what();
  };

  // 1. the start pose: click the start line (a new path opens in Draw), and
  // 2. turn it by its knob to face 180° (the 15° snap lands it exactly)
  await expect(page.getByTestId("canvas-hint")).toContainText("Click the field to place the start");
  await act(() => shiftClickField(page, -6, -2));
  let p = await poses(page);
  await act(() => dragField(page, { x: p.waypoints[0]!.knobX, y: p.waypoints[0]!.knobY }, { x: -7, y: -2.02 }));
  // 3-6. four clicks add the end, then a point after it each time (the end so far becomes a pass-through point)
  for (const [x, y] of [
    [-4, -1.5],
    [-2, 1.5],
    [1, 0.5],
    [4, 2],
  ]) {
    await act(() => shiftClickField(page, x!, y!));
  }
  // 7. the scoring pose: turn the end robot's knob to 30°
  p = await poses(page);
  const end = p.waypoints[4]!;
  await act(() => dragField(page, { x: end.knobX, y: end.knobY }, { x: end.x + Math.cos(30 * DEG), y: end.y + Math.sin(30 * DEG) }));
  // 8-10. Heading: R, click the path between the 2nd and 3rd pass-through points, and turn the ghost robot
  // there to 90° by its knob (letting go sets it)
  await act(() => page.keyboard.press("r"));
  p = await poses(page);
  const nearest = (w: { x: number; y: number }) =>
    p.plan.reduce((best, q, i) => (Math.hypot(q.x - w.x, q.y - w.y) < Math.hypot(p.plan[best]!.x - w.x, p.plan[best]!.y - w.y) ? i : best), 0);
  const mid = p.plan[Math.round((nearest(p.waypoints[2]!) + nearest(p.waypoints[3]!)) / 2)]!;
  await act(() => clickField(page, mid.x, mid.y));
  const knob = (await page.evaluate(() => (window as unknown as { pathEditorTest: { doc(): { flow: { knob: [number, number] } } } }).pathEditorTest.doc().flow.knob))!;
  await act(() => dragField(page, { x: knob[0], y: knob[1] }, { x: mid.x, y: mid.y + 1 }));
  await expect.poll(async () => (await poses(page)).targets.length).toBe(1);

  // what was drawn: a start pose, three pass-through points, a scoring pose, one heading change between
  p = await poses(page);
  console.log(`typical swerve auto: ${actions} actions`);
  expect(actions).toBeLessThanOrEqual(10);
  expect(p.waypoints.map((w) => w.set)).toEqual([true, false, false, false, true]);
  expect(Math.abs(wrap(p.waypoints[0]!.heading - Math.PI))).toBeLessThan(1e-9);
  expect(Math.abs(wrap(p.waypoints[4]!.heading - 30 * DEG))).toBeLessThan(1e-9);
  expect(p.targets).toHaveLength(1);
  expect(Math.abs(wrap(p.targets[0]!.heading - 90 * DEG))).toBeLessThan(1e-9);
  await page.keyboard.press("Escape");
  await inMenu(page, "path-menu", () => expect(page.getByTestId("heading-mode")).toHaveAttribute("data-value", "hold"));

  // the robot holds and blends the set headings: it turns 180° → 90° → 30° and no more, wherever the
  // path bends; it never just faces where it's going
  const plan = p.plan;
  expect(Math.abs(wrap(plan[0]!.heading - Math.PI))).toBeLessThan(1 * DEG);
  expect(Math.abs(wrap(plan.at(-1)!.heading - 30 * DEG))).toBeLessThan(1 * DEG);
  let turned = 0;
  for (let i = 1; i < plan.length; i++) turned += Math.abs(wrap(plan[i]!.heading - plan[i - 1]!.heading));
  expect(turned).toBeLessThan((90 + 60 + 2) * DEG);
  const facingTravel = plan.filter((q) => Math.abs(wrap(q.heading - q.travel)) < 10 * DEG).length;
  expect(facingTravel / plan.length).toBeLessThan(0.25);
});

test("right-click a waypoint to set its heading; its card has the heading and pass-through", async ({ page }) => {
  await page.goto("/");
  await drawStarter(page);
  await dblField(page, -1, 1);
  await expect(page.getByTestId("tool-select")).toHaveAttribute("aria-checked", "true");
  // the old end is now a pass-through point in the middle
  let p = await poses(page);
  expect(p.waypoints.map((w) => w.set)).toEqual([true, false, true]);
  const mid = await fieldPoint(page, p.waypoints[1]!.x, p.waypoints[1]!.y);
  await page.mouse.click(mid.x, mid.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Set heading…" }).click();
  const heading = page.getByTestId("waypoint-heading");
  await expect(heading).toBeFocused();
  await heading.fill("45");
  await heading.press("Enter");
  await expect(page.getByTestId("waypoint-pass-through")).not.toBeChecked();
  p = await poses(page);
  expect(p.waypoints[1]!.set).toBe(true);
  expect(Math.abs(wrap(p.waypoints[1]!.heading - 45 * DEG))).toBeLessThan(1e-9);
  // and back to pass-through from its card; an end can't be made pass-through
  await page.getByTestId("waypoint-pass-through").click();
  await expect.poll(async () => (await poses(page)).waypoints[1]!.set).toBe(false);
  await page.getByTestId("field").focus();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("waypoint-pass-through")).toBeDisabled();
  // the ? button shows the quick start again
  await clickIn(page, "project-menu", "help");
  await expect(page.getByRole("dialog", { name: "Quick start" })).toContainText("drag the knob on its ring");
});

test("Optimise path never moves a locked waypoint, moves none by default, and Discard keeps the path", async ({ page }) => {
  await page.goto("/");
  await drawStarter(page);
  for (const [x, y] of [
    [-1.5, -0.5],
    [0, -2],
    [1.5, -0.5],
  ]) {
    await dblField(page, x!, y!);
  }
  // lock waypoint 2 from its menu, and give waypoint 3 a heading
  let p = await poses(page);
  const w2 = await fieldPoint(page, p.waypoints[2]!.x, p.waypoints[2]!.y);
  await page.mouse.click(w2.x, w2.y, { button: "right" });
  await page.getByRole("menuitem", { name: /^Lock in place/ }).click();
  await openMore(page);
  await expect(page.getByTestId("waypoint-lock")).toBeChecked();
  const w3 = await fieldPoint(page, p.waypoints[3]!.x, p.waypoints[3]!.y);
  await page.mouse.click(w3.x, w3.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Hold a heading here" }).click();
  await page.keyboard.press("Escape");
  p = await poses(page);
  const before = p.waypoints.map((w) => [w.x, w.y, w.heading, w.set]);

  // by default only the curve changes: Discard leaves everything as it was
  await expect(page.getByTestId("optimise-path")).toHaveAttribute("data-tip", /^Reshape the curve at 5 waypoints/);
  await page.getByTestId("optimise-path").click();
  await expect(page.getByTestId("optimise-discard")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("optimise-discard").click();
  expect((await poses(page)).waypoints.map((w) => [w.x, w.y, w.heading, w.set])).toEqual(before);
  await expect(page.getByTestId("optimise-status")).toHaveCount(0);

  // moving waypoints on: the unlocked interior ones may move (the one with a heading too, keeping it); the locked one never
  await openCard(page, "Optimiser settings");
  await page.getByTestId("optimise-move-waypoints").click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("optimise-path")).toHaveAttribute("data-tip", /move 2 unlocked waypoints within 0.5 m, keeping their headings/);
  await page.getByTestId("optimise-path").click();
  await expect(page.getByTestId("optimise-apply")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("optimise-apply").click();
  await expect.poll(async () => (await poses(page)).waypoints.map((w) => [w.x, w.y])).not.toEqual(before.map((w) => [w[0], w[1]]));
  const after = (await poses(page)).waypoints;
  expect([after[2]!.x, after[2]!.y]).toEqual([before[2]![0], before[2]![1]]); // locked
  expect([after[0]!.x, after[0]!.y, after[4]!.x, after[4]!.y]).toEqual([before[0]![0], before[0]![1], before[4]![0], before[4]![1]]); // the ends
  expect([after[3]!.heading, after[3]!.set]).toEqual([before[3]![2], true]); // its heading kept
});

test("a hand-written robot.json's wheel cap: kept by the top speed slider until it is moved, and flagged when past the top speed", async ({ page }) => {
  // 605.8 rad/s / 7.3636 x 0.05504 m = 4.52812 m/s; 3.50929 m/s is 77.5 % of it, between two whole percents
  const drive = { wheelRadiusMeters: 0.05504, driveGearRatio: 7.3636, motor: { nominalVolts: 12, stallTorqueNewtonMeters: 9.362, stallCurrentAmps: 476.1, freeSpeedRadPerSec: 605.8 } };
  const path = readFileSync(join(import.meta.dirname, "..", "test", "fixtures", "joe_cusp.path.json"), "utf8");
  await page.addInitScript(installMockFolder);
  const open = async (cap: number) => {
    const robot = JSON.stringify({ ...drive, maxWheelMetersPerSecond: cap });
    await page.goto("/");
    await page.evaluate(
      ([t, r]) => localStorage.setItem("mockFolder", JSON.stringify({ "src/main/deploy/paths/JoeAuto.path.json": t, "src/main/deploy/paths/robot.json": r })),
      [path, robot],
    );
    await page.reload();
    await clickIn(page, "project-menu", "open-folder");
    await expect(page.getByTestId("status")).toContainText("Opened robot-project: 1 path");
    await page.getByTestId("settings").click();
    await page.getByTestId("settings-robot").click();
  };
  await open(3.50929);
  const share = page.getByTestId("top-speed-share");
  const working = page.locator(".share-slider").filter({ has: share });
  await expect(working).toContainText("4.53 m/s = 3.51 m/s");
  await share.focus();
  await share.press("Tab");
  await expect(working).toContainText("4.53 m/s = 3.51 m/s");
  await expect(page.getByTestId("top-speed-above")).toHaveCount(0);
  await share.fill("90");
  await share.blur();
  await expect(working).toContainText("4.53 m/s = 4.08 m/s");

  await open(6);
  await expect(page.getByTestId("top-speed-above")).toContainText("caps the wheels at 6 m/s, above the motor's free speed (4.53 m/s)");
});

test("an old robot.json's μ 0.7: the editor offers Spike Grip's 1.5, Settings shows the traction limit live, and the Sim floor caps the chassis", async ({ page }) => {
  const text = readFileSync(join(import.meta.dirname, "..", "test", "fixtures", "joe_cusp.path.json"), "utf8");
  const robot = JSON.stringify({ massKg: 60, frictionCoefficient: 0.7, bumperLengthMeters: 0.85, bumperWidthMeters: 0.85 });
  await page.addInitScript(installMockFolder);
  await page.addInitScript(
    ([t, r]) => {
      if (!localStorage.getItem("mockFolder")) {
        localStorage.setItem("mockFolder", JSON.stringify({ "src/main/deploy/paths/JoeAuto.path.json": t, "src/main/deploy/paths/robot.json": r }));
      }
    },
    [text, robot],
  );
  const shot = async (name: string) => {
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${name}.png`) });
  };
  await page.goto("/");
  await clickIn(page, "project-menu", "open-folder");
  await expect(page.getByTestId("status")).toContainText("Opened robot-project: 1 path");

  // the old planning μ: one click takes the tread's
  await expect(page.getByText("robot.json has μ 0.7")).toBeVisible();
  await shot("traction-toast");
  // Settings keeps the offer after the toast has gone
  await page.getByTestId("settings").click();
  await page.getByTestId("settings-robot").click();
  await expect(page.getByTestId("old-mu-note")).toContainText("μ 0.7 is the old planning default");
  if (process.env.SHOTS) await page.getByRole("group", { name: "Traction" }).or(page.locator('[aria-label="Traction"]')).first().screenshot({ path: join(process.env.SHOTS, "traction-old.png") });
  await page.getByTestId("toast-action").filter({ hasText: "Use 1.5" }).click();
  await expect(page.getByTestId("settings-page")).toBeVisible();
  await expect(page.getByTestId("tread-mu")).toHaveValue("1.5");
  await expect(page.getByTestId("old-mu-note")).toHaveCount(0);
  const limit = page.getByTestId("traction-limit");
  // 90 % of grip or tipping, as AccelerationLimiter
  await expect(limit).toContainText("Traction limit 12.8 m/s², tipping limits first");
  await expect(page.getByTestId("traction-working")).toContainText("= 90 % of the lower of grip");
  await expect(page.getByTestId("com-height")).toHaveValue("0.2");
  await expect(page.getByTestId("tip-distance")).toHaveAttribute("placeholder", "auto (square base)");
  await expect(page.getByTestId("traction-calibrate")).toContainText("luggage scale");
  await expect(page.getByTestId("traction-calibrate")).toContainText("0.29 m on this base");
  if (process.env.SHOTS) await page.locator('[aria-label="Traction"]').screenshot({ path: join(process.env.SHOTS, "traction-settings.png") });

  // the acceleration share: 80 % of tipping, and back to 90 %
  const share = page.getByTestId("traction-share");
  await share.fill("80");
  await share.blur();
  await expect(limit).toContainText("Traction limit 11.4 m/s²");
  await shot("traction-share");
  await share.fill("90");
  await share.blur();
  await expect(limit).toContainText("12.8 m/s², tipping limits first");

  // the Sim preview's floor: no cap until given a μ, then min(μg, g·tip/h) with this robot
  await page.getByTestId("settings-sim").click();
  await expect(page.getByTestId("sim-floor-cap")).toContainText("No floor cap");
  await page.getByTestId("sim-floor-mu").fill("1.5");
  await page.getByTestId("sim-floor-mu").press("Enter");
  await expect(page.getByTestId("sim-floor-cap")).toContainText("Caps the chassis at 14.2 m/s²");
  await expect(page.getByTestId("sim-floor-cap")).toContainText("start slipping at 7.2 m/s²");
  await shot("traction-sim");

  // no tipping limit: grip sets it, live
  await page.getByTestId("settings-robot").click();
  await page.getByTestId("com-height").fill("0");
  await page.getByTestId("com-height").press("Enter");
  await expect(limit).toContainText("Traction limit 13.2 m/s², grip limits first");

  await page.keyboard.press("Control+s");
  await expect(page.getByTestId("status")).toContainText("Saved to robot-project");
  const saved = JSON.parse((await folderFile(page, "src/main/deploy/paths/robot.json"))!) as Record<string, unknown>;
  expect(saved).toMatchObject({ frictionCoefficient: 1.5, centerOfMassHeightMeters: 0, tractionShare: 0.9 });
  expect(saved).not.toHaveProperty("tractionRule");
  expect(saved).not.toHaveProperty("tipDistanceMeters");
});

test("spots made on Plan with no project open go into the one opened, when asked, and Save writes them", async ({ page }) => {
  await page.addInitScript(installMockFolder);
  await page.goto("/");
  await page.getByTestId("page-plan").click();
  const box = (await page.locator(".plan-field canvas").first().boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.6);
  await page.getByTestId("spot-name").fill("Steal 1");
  await page.keyboard.press("Enter");
  // kept here already, so nothing is asked about losing it
  await clickIn(page, "project-menu", "open-folder");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByTestId("save").click();
  await expect(page.getByTestId("status")).toContainText("Saved to robot-project");
  const saved = await page.evaluate(() => JSON.parse(JSON.parse(localStorage.getItem("mockFolder")!)["src/main/deploy/paths/.pathproject.json"]));
  expect(saved.namedPoints.at(-1)).toMatchObject({ name: "Steal 1", kind: "pickup" });
});

test("every point on a new field is in the Named list, and a project without the field's has a button for them", async ({ page }) => {
  await page.addInitScript(installMockFolder);
  await page.addInitScript(() => localStorage.setItem("mockFolder", JSON.stringify({ "src/main/deploy/paths/.pathproject.json": '{ "schema": 3, "paths": [], "namedPoints": [], "settings": {}, "view": {} }' })));
  await page.goto("/");
  const list = page.getByRole("list", { name: "Named points" }).getByRole("listitem");
  await page.getByTestId("inspector-tab-points").click();
  await expect(list).toHaveCount(8);
  await expect(page.getByTestId("add-field-points")).toBeHidden();
  await page.getByRole("button", { name: "Delete point depot" }).click();
  await expect(list).toHaveCount(7);
  await page.screenshot({ path: "test-results/named-points.png" });
  await page.reload();
  await page.getByTestId("inspector-tab-points").click();
  await expect(list).toHaveCount(7);

  await clickIn(page, "project-menu", "open-folder");
  await expect(list).toHaveCount(0);
  await page.getByTestId("add-field-points").click();
  await expect(list).toHaveCount(8);
  await page.keyboard.press("Control+z");
  await expect(list).toHaveCount(0);
});

test("the Docs button opens the documentation in a new tab, and fits beside the pages in a narrow window", async ({ page, context }) => {
  await context.route("https://paths.frc5712.com/**", (route) => route.fulfill({ contentType: "text/html", body: "docs" }));
  await page.goto("/");
  const docs = page.getByTestId("open-docs");
  for (const width of [1280, 860]) {
    await page.setViewportSize({ width, height: 800 });
    const tabs = (await page.getByRole("tablist", { name: "Pages" }).boundingBox())!;
    const undo = (await page.getByTestId("undo").boundingBox())!;
    expect(undo.x).toBeGreaterThanOrEqual(tabs.x + tabs.width);
  }
  const opened = context.waitForEvent("page");
  await docs.click();
  await expect(await opened).toHaveURL("https://paths.frc5712.com/docs/");
});
