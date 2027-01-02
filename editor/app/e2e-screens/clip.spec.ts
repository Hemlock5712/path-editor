// The documentation site's how-to clips: the real editor, used at a pace a reader can follow, with a cursor drawn in
// because a recording has none. Each starts once its project is open. Saved to docs/public/clips/.
//
//   npx playwright test --config playwright.screens.config.ts clip.spec

import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { pointOnField } from "../e2e/ui.ts";
import { CLOSE, DIR, FILES, open, THROUGH_HUB } from "./docsProject.ts";

const OUT = join(import.meta.dirname, "..", "..", "..", "docs", "public", "clips");
const SIZE = { width: 1120, height: 700 };

test.use({ viewport: SIZE });
test.describe.configure({ mode: "parallel", timeout: 60_000 });

/** A cursor that follows the mouse, and a ring at each press. */
function drawCursor(): void {
  const cursor = document.createElement("div");
  cursor.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l15 11-6.6 1.1L8.8 20z" fill="#fff" stroke="#000" stroke-width="1.4"/></svg>';
  cursor.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;margin:-2px 0 0 -4px";
  // (a dialog is drawn over everything but another popover)
  cursor.popover = "manual";
  Object.assign(cursor.style, { border: "0", padding: "0", background: "none", overflow: "visible" });
  document.body.append(cursor);
  cursor.showPopover();
  addEventListener("pointermove", (e) => (cursor.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`), true);
  addEventListener(
    "pointerdown",
    () => {
      cursor.hidePopover(); // back on top
      cursor.showPopover();
      const ring = document.createElement("div");
      ring.style.cssText = "position:absolute;left:-12px;top:-12px;width:32px;height:32px;border:3px solid #ffb454;border-radius:50%";
      cursor.append(ring);
      ring.animate([{ transform: "scale(.3)", opacity: 1 }, { transform: "scale(1.3)", opacity: 0 }], 450).onfinish = () => ring.remove();
    },
    true,
  );
}

let at = { x: SIZE.width / 2, y: SIZE.height / 2 };
async function glide(page: Page, to: { x: number; y: number }): Promise<void> {
  const from = at;
  const steps = 24;
  for (let i = 1; i <= steps; i++) {
    const t = (1 - Math.cos((Math.PI * i) / steps)) / 2;
    await page.mouse.move(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t);
    await page.waitForTimeout(14);
  }
  at = to;
  await page.waitForTimeout(180);
}
async function press(page: Page, to: { x: number; y: number }): Promise<void> {
  await glide(page, to);
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
  await page.waitForTimeout(450);
}
const onField = async (page: Page, x: number, y: number) => press(page, await pointOnField(page, x, y));
async function on(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  const b = (await target.boundingBox())!;
  await press(page, { x: b.x + b.width / 2, y: b.y + b.height / 2 });
}
const tool = (page: Page, id: string) => on(page, page.getByTestId(id));
async function type(page: Page, text: string): Promise<void> {
  await page.keyboard.press("Control+a");
  await page.keyboard.type(text, { delay: 130 });
  await page.waitForTimeout(500);
}

async function record(page: Page, name: string, act: () => Promise<void>): Promise<void> {
  await page.evaluate(drawCursor);
  at = { x: SIZE.width / 2, y: SIZE.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.screencast.start({ path: join(OUT, `${name}.webm`), size: SIZE });
  await page.waitForTimeout(500);
  await act();
  await page.waitForTimeout(1800); // the result, before it loops
  await page.screencast.stop();
}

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
