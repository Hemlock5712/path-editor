// Regressions from the quality pass: things a new student ran into.

import { expect, test, type Page } from "@playwright/test";
import { openList } from "./ui.ts";

const doc = (page: Page) =>
  page.evaluate(() => (window as unknown as { pathEditorTest: { doc(): { file: { waypoints: { x: number; y: number; headingDegrees?: number }[] } | null; selection: unknown } } }).pathEditorTest.doc());

async function fieldPoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const box = (await page.getByTestId("field").boundingBox())!;
  // through the view the field was last drawn with
  const [px, py] = await page.evaluate(
    ([fx, fy]) => (window as unknown as { pathEditorTest: { toCanvas(x: number, y: number): [number, number] } }).pathEditorTest.toCanvas(fx!, fy!),
    [x, y],
  );
  return { x: box.x + px, y: box.y + py };
}

async function dblField(page: Page, x: number, y: number): Promise<void> {
  const p = await fieldPoint(page, x, y);
  await page.keyboard.down("Shift");
  await page.mouse.dblclick(p.x, p.y);
  await page.keyboard.up("Shift");
}

async function draw(page: Page, points: [number, number][]): Promise<void> {
  await page.goto("/");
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
  for (const [x, y] of points) await dblField(page, x, y);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pathEditor.quickStartSeen", "1"));
});

test("a loop auto: double-clicking the start's robot puts the end there", async ({ page }) => {
  await draw(page, [
    [-6, -2],
    [-2, -2.5],
    [-1, 1.5],
    [-5, 2],
    [-6, -2],
  ]);
  const ws = (await doc(page)).file!.waypoints;
  expect(ws.map((w) => [w.x, w.y])).toEqual([
    [-6, -2],
    [-2, -2.5],
    [-1, 1.5],
    [-5, 2],
    [-6, -2],
  ]);
});

test("Tab moves on from the field: it steps through the waypoints, then leaves (no keyboard trap)", async ({ page }) => {
  await draw(page, [
    [-6, -2],
    [-3, -2],
  ]);
  const field = page.getByTestId("field");
  await field.focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  expect((await doc(page)).selection).toEqual({ kind: "waypoint", index: 0 });
  await page.keyboard.press("Tab");
  expect((await doc(page)).selection).toEqual({ kind: "waypoint", index: 1 });
  await page.keyboard.press("Tab");
  // past the last waypoint the focus moves on
  await expect(field).not.toBeFocused();
  expect((await doc(page)).selection).toBeNull();
});

test("a typed heading of 190° is kept as -170°", async ({ page }) => {
  await draw(page, [
    [-6, -2],
    [-3, -2],
  ]);
  await page.getByRole("button", { name: /^Point 1,/ }).click(); // its dot on the timeline
  const heading = page.getByTestId("waypoint-heading");
  await heading.fill("190");
  await heading.press("Enter");
  await expect(heading).toHaveValue("-170");
  expect((await doc(page)).file!.waypoints[1]!.headingDegrees).toBeCloseTo(-170, 6);
});

test("two waypoints on the same spot: the plan says it can't, and offers to delete one", async ({ page }) => {
  await draw(page, [
    [-6, -2],
    [-4, -2],
    [-2, -2],
  ]);
  await page.keyboard.press("Escape");
  await openList(page, "path");
  await page.getByRole("list", { name: "Waypoints" }).getByRole("listitem").nth(1).getByRole("button").first().click();
  const x = page.getByRole("group", { name: "Waypoint 1", exact: true }).getByLabel("Across", { exact: true });
  await x.fill("-2");
  await x.press("Enter");
  await expect(page.getByTestId("path-stats")).toContainText("can't plan");
  await page.getByTestId("checks-badge").click();
  await expect(page.locator(".checks-popover")).toContainText("waypoints 1 and 2 are at the same place");
  await page.getByTestId("fix-same-place").click();
  await expect(page.getByTestId("path-stats")).toContainText("top speed");
  expect((await doc(page)).file!.waypoints).toHaveLength(2);
});

test("a tooltip by the window's edge stays inside it", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("settings").hover();
  const tip = page.getByRole("tooltip");
  await expect(tip).toBeVisible();
  const box = (await tip.boundingBox())!;
  const width = await page.evaluate(() => window.innerWidth);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
});

test("leaving with unsaved changes asks first", async ({ page }) => {
  await draw(page, [
    [-6, -2],
    [-3, -2],
  ]);
  let asked = "";
  page.once("dialog", async (d) => {
    asked = d.type();
    await d.dismiss();
  });
  await page.reload({ timeout: 3000 }).catch(() => undefined);
  expect(asked).toBe("beforeunload");
});

const click = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ places: boolean; hint: string | null }>((done) =>
        // two frames: the field has been drawn with the pointer where it is now
        requestAnimationFrame(() => requestAnimationFrame(() => done((window as unknown as { pathEditorTest: { click(): { places: boolean; hint: string | null } } }).pathEditorTest.click()))),
      ),
  );
const selected = async (page: Page) => (await doc(page)).selection;

test("Draw: over a robot the ghost goes and a label says the click selects; it does what it said", async ({ page }) => {
  await draw(page, [
    [-6, -2],
    [-3, -2],
    [0, 1],
  ]);
  const empty = await fieldPoint(page, 3, -2);
  await page.mouse.move(empty.x, empty.y);
  expect(await click(page)).toEqual({ places: true, hint: null });
  await page.screenshot({ path: "test-results/pick-place.png" });

  const start = await fieldPoint(page, -6, -2);
  for (const off of [0, 15]) {
    await page.mouse.move(start.x + off, start.y);
    expect(await click(page)).toEqual({ places: false, hint: "Select 0" });
  }
  await expect(page.getByTestId("field")).toHaveCSS("cursor", "pointer");
  await page.screenshot({ path: "test-results/pick-select.png" });
  await page.mouse.click(start.x, start.y);
  expect(await selected(page)).toEqual({ kind: "waypoint", index: 0 });
  // now selected, and the pointer hasn't moved: still no ghost
  expect(await click(page)).toEqual({ places: false, hint: null });
  expect((await doc(page)).file!.waypoints).toHaveLength(3);
  await page.mouse.move(empty.x, empty.y);
  expect((await click(page)).places).toBe(true);
  await page.screenshot({ path: "test-results/pick-between.png" });
});

test("the tools: all of them by name, dragged into another order that is remembered, and reset", async ({ page }) => {
  await page.goto("/");
  const names = () => page.getByRole("radiogroup", { name: "Tool", exact: true }).getByRole("radio").allTextContents();
  const ours = ["Select", "Draw", "Named Point", "Event", "Obstacle", "Slow Zone", "Heading", "Aim At", "Measure"];
  await expect.poll(names).toEqual(ours);
  // all of them fit without scrolling
  const measure = (await page.getByTestId("tool-measure").boundingBox())!;
  const rail = (await page.getByRole("toolbar", { name: "Tools" }).boundingBox())!;
  expect(measure.y + measure.height).toBeLessThanOrEqual(rail.y + rail.height);
  const event = (await page.getByTestId("flow-event").boundingBox())!;
  await page.mouse.move(measure.x + 30, measure.y + 30);
  await page.mouse.down();
  await page.mouse.move(event.x + 30, event.y + 30, { steps: 8 });
  await page.screenshot({ path: "test-results/tools-dragging.png" });
  await page.mouse.up();
  const mine = ["Select", "Draw", "Named Point", "Measure", "Event", "Obstacle", "Slow Zone", "Heading", "Aim At"];
  expect(await names()).toEqual(mine);
  // the drag picked nothing; a click still does
  await expect(page.getByTestId("tool-draw")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("tool-measure").click();
  await expect(page.getByTestId("tool-measure")).toHaveAttribute("aria-checked", "true");
  await page.reload();
  await expect.poll(names).toEqual(mine);
  // from the keyboard, and Esc drops a drag where it started
  await page.getByTestId("tool-measure").focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Alt+ArrowUp");
  expect((await names())[0]).toBe("Measure");
  await page.mouse.move(event.x + 30, event.y + 30);
  await page.mouse.down();
  await page.mouse.move(measure.x + 30, measure.y + 30, { steps: 4 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect((await names())[0]).toBe("Measure");
  await page.getByTestId("tool-draw").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Reset the order" }).click();
  expect(await names()).toEqual(ours);
});

test("points on top of each other: the label names them, and clicks go through them without moving any", async ({ page }) => {
  await draw(page, [
    [-6, -2],
    [-2, -2.5],
    [-1, 1.5],
    [-6, -2],
  ]);
  const before = (await doc(page)).file!.waypoints;
  expect(before).toHaveLength(4);
  const pile = await fieldPoint(page, -6, -2);
  const other = await fieldPoint(page, -2, -2.5);
  await page.mouse.click(other.x, other.y);
  await page.waitForTimeout(700); // apart from a double-click
  await page.mouse.move(pile.x + 3, pile.y);
  expect(await click(page)).toEqual({ places: false, hint: "Select 3 (0 is here too)" });
  await page.screenshot({ path: "test-results/pick-pile.png" });
  await page.mouse.click(pile.x, pile.y);
  expect(await selected(page)).toEqual({ kind: "waypoint", index: 3 });
  await page.waitForTimeout(700);
  // quick clicks go through the pile too
  for (const index of [0, 3, 0]) {
    expect((await click(page)).hint).toBe(`Click for ${index} (0, 3 are here)`);
    await page.mouse.click(pile.x, pile.y);
    expect(await selected(page)).toEqual({ kind: "waypoint", index });
  }
  expect((await doc(page)).file!.waypoints).toEqual(before);

  // the selected one is the one that drags, and only it
  const away = await fieldPoint(page, -5, -3); // clear of the spots a drag snaps to
  await page.mouse.move(pile.x, pile.y);
  await page.mouse.down();
  await page.mouse.move(away.x, away.y, { steps: 5 });
  await page.mouse.up();
  const after = (await doc(page)).file!.waypoints;
  expect([after[3]!.x, after[3]!.y]).toEqual([-6, -2]);
  expect(after[0]!.x).toBeCloseTo(-5, 1);
});

test("points close together: the label's point is the one a click selects, all the way across", async ({ page }) => {
  await draw(page, [
    [-6, -2],
    [-2, -2],
    [2, 1],
  ]);
  // bring the end within 8 px of point 1
  const one = await fieldPoint(page, -2, -2);
  const end = await fieldPoint(page, 2, 1);
  await page.mouse.move(end.x, end.y);
  await page.mouse.down();
  await page.mouse.move(one.x + 8, one.y, { steps: 5 });
  await page.mouse.up();
  const start = await fieldPoint(page, -6, -2);
  const seen: number[] = [];
  for (let x = -8; x <= 16; x += 3) {
    await page.waitForTimeout(650);
    await page.mouse.click(start.x, start.y);
    await page.waitForTimeout(650);
    await page.mouse.move(one.x + x, one.y);
    const said = await click(page);
    expect(said.places).toBe(false);
    await page.mouse.click(one.x + x, one.y);
    const got = ((await selected(page)) as { index: number }).index;
    expect(said.hint).toBe(`Select ${got}`);
    seen.push(got);
  }
  // one change of mind on the way across, no flicker
  expect(seen).toEqual([...seen].sort());
  expect(new Set(seen)).toEqual(new Set([1, 2]));
  expect((await doc(page)).file!.waypoints).toHaveLength(3);
});

test("the lists start open; the button on their side collapses them and brings them back, and it's remembered", async ({ page }) => {
  // what every browser that used the editor before had saved, whether or not the lists were ever touched
  await page.addInitScript(() => {
    if (!localStorage.getItem("pathEditor.layout")) localStorage.setItem("pathEditor.layout", JSON.stringify({ listsOpen: false }));
  });
  await page.goto("/");
  const lists = page.getByRole("complementary", { name: "Lists" });
  const edge = page.getByTestId("lists-edge");
  const width = async () => (await page.getByTestId("field").boundingBox())!.width;
  await expect(lists).toBeVisible();
  const narrow = await width();
  // the strip and the corner by the timeline under it are one column, and so is what is written in them
  const left = async (selector: string) => (await page.locator(selector).boundingBox())!.x;
  for (const size of [1100, 1280, 1920]) {
    await page.setViewportSize({ width: size, height: 800 });
    expect(await left(".bottom-side")).toBeCloseTo(await left(".lists-edge"), 0);
    expect(await left("[data-testid=optimise-path]")).toBeCloseTo(await left(".lists h2"), 0);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(width).toBe(narrow);

  await edge.click();
  await expect(lists).toBeHidden();
  await expect(edge).toHaveAttribute("aria-expanded", "false");
  await expect.poll(width).toBeGreaterThan(narrow + 300); // the field takes the room
  await page.reload();
  await expect(edge).toHaveAttribute("aria-expanded", "false");
  await expect(lists).toBeHidden();

  await edge.click();
  await expect(lists).toBeVisible();
  await page.reload();
  await expect(lists).toBeVisible();
});
