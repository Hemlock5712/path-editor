// The documentation site's how-to clips: the real editor, used at a pace a reader can follow, with a cursor drawn in
// because a recording has none. Each starts once its project is open. Saved to docs/public/clips/.
//
//   npx playwright test --config playwright.screens.config.ts clip.spec

import { expect, test, type Page } from "@playwright/test";
import { pointOnField } from "../e2e/ui.ts";
import { CLOSE, DIR, FILES, open, THROUGH_HUB } from "./docsProject.ts";
import { SIZE, glide, on, press, record, tool, type } from "./recorder.ts";

test.use({ viewport: SIZE });
test.describe.configure({ mode: "parallel", timeout: 60_000 });

const onField = async (page: Page, x: number, y: number) => press(page, await pointOnField(page, x, y));

test("draw a path and play it", async ({ page }) => {
  await open(page, {}, null, {});
  await record(page, "draw-path", async () => {
    await tool(page, "tool-draw");
    for (const [x, y] of [[-5.8, -2.2], [-4.6, -3.3], [-2.7, -3.3], [-0.8, -2.2]] as const) await onField(page, x, y);
    await page.keyboard.press("Escape");
    await tool(page, "play");
    await page.waitForTimeout(1900);
  });
});

test("move a point", async ({ page }) => {
  await open(page, CLOSE);
  await record(page, "move-point", async () => {
    await glide(page, await pointOnField(page, -0.8, -2.2));
    await page.mouse.down();
    await glide(page, await pointOnField(page, -1.6, -1.2));
    await page.mouse.up();
    await page.waitForTimeout(500);
  });
});

test("add a heading", async ({ page }) => {
  await open(page, CLOSE);
  await record(page, "heading", async () => {
    await tool(page, "flow-rotation");
    await onField(page, -3.65, -3.43);
    await page.getByTestId("flow-heading").focus();
    await type(page, "90");
    await on(page, page.getByTestId("flow-done"));
    await tool(page, "play");
    await page.waitForTimeout(2200);
  });
});

test("aim at a spot", async ({ page }) => {
  await open(page, CLOSE);
  await record(page, "aim-at", async () => {
    await tool(page, "flow-face");
    await onField(page, -2.2, -3.05);
    await onField(page, -1.1, -2.4);
    await onField(page, -3.645, 0);
    await tool(page, "play");
    await page.waitForTimeout(2600);
  });
});

test("add a slow zone", async ({ page }) => {
  await open(page, CLOSE);
  await record(page, "slow-zone", async () => {
    await tool(page, "flow-constraint");
    await onField(page, -4.6, -3.3);
    await onField(page, -2.7, -3.3);
    await page.getByTestId("flow-speed").focus();
    await type(page, "2");
    await on(page, page.getByTestId("flow-form").getByRole("button", { name: "Add zone" }));
  });
});

test("add an event", async ({ page }) => {
  await open(page, CLOSE);
  await record(page, "event", async () => {
    await tool(page, "flow-event");
    await onField(page, -4.6, -3.3);
    await page.getByTestId("flow-name").focus();
    await type(page, "spinUp");
    await on(page, page.getByTestId("flow-form").getByRole("button", { name: "Add event" }));
  });
});

test("name a spot", async ({ page }) => {
  await open(page, { zoom: 1.4, centerX: -4, centerY: 0 });
  await record(page, "named-point", async () => {
    await tool(page, "flow-point");
    await onField(page, -5.6, 1.2);
    await page.getByTestId("flow-name").focus();
    await type(page, "Upper shot");
    await on(page, page.getByTestId("flow-form").getByRole("button").last());
  });
});

test("go round an obstacle", async ({ page }) => {
  await open(page, { zoom: 1.5, centerX: -4, centerY: 0 }, "ThroughHub", THROUGH_HUB);
  await record(page, "optimise", async () => {
    await tool(page, "optimise-path");
    await expect(page.getByTestId("optimise-apply")).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1200);
    await tool(page, "optimise-apply");
  });
});

test("build an auto", async ({ page }) => {
  const { [`${DIR}/TwoShots.auto.json`]: _made, ...paths } = FILES;
  await open(page, {}, "ToMiddle", paths);
  await record(page, "auto", async () => {
    await tool(page, "path-menu");
    await tool(page, "new-auto");
    if ((await page.getByTestId("path-menu").getAttribute("aria-expanded")) === "true") await page.keyboard.press("Escape");
    await tool(page, "auto-add");
    await tool(page, "auto-add-MiddleToScore");
    await tool(page, "auto-add");
    await on(page, page.getByTestId("auto-new-command"));
    await type(page, "shoot");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(700);
    await on(page, page.getByTestId("auto-page").getByRole("button", { name: "Play", exact: true }));
    await page.waitForTimeout(5200);
  });
});

test("drive it in 3D", async ({ page }) => {
  await open(page, CLOSE);
  await page.getByTestId("view-3d").click();
  await expect(page.getByTestId("run-timeline")).toBeVisible({ timeout: 30_000 });
  await page.mouse.move(SIZE.width / 2, 300);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -120); // closer, to see its wheels
  await page.waitForTimeout(3000); // the field's picture
  await record(page, "drive-3d", async () => {
    await tool(page, "run-play");
    await page.waitForTimeout(700);
  });
});
