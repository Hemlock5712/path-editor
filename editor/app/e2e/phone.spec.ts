// Every page at a phone's size, with fingers.

import { expect, test, type Page } from "@playwright/test";
import { pointOnField } from "./ui.ts";

test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });

async function start(page: Page) {
  await page.addInitScript(() => localStorage.setItem("pathEditor.quickStartSeen", "1"));
  await page.goto("/");
  await expect(page.getByTestId("field")).toBeVisible();
}

/** Fingers put down, moved together in steps or held until the menu opens, and lifted. Each goes from a place to a place. */
async function fingers(page: Page, moves: readonly { from: { x: number; y: number }; to: { x: number; y: number } }[], hold = false) {
  const cdp = await page.context().newCDPSession(page);
  const at = (f: number) => moves.map(({ from, to }, id) => ({ id, x: from.x + f * (to.x - from.x), y: from.y + f * (to.y - from.y) }));
  for (let n = 1; n <= moves.length; n++) await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0).slice(0, n) });
  for (let i = 1; i <= 8 && !hold; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i / 8) });
  if (hold) await expect(page.locator(".context-menu")).toBeVisible();
  for (let n = moves.length - 1; n >= 0; n--) await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: at(1).slice(0, n) });
  await cdp.detach();
}

/** What hangs over the window's side where nothing scrolls to it. */
const outside = (page: Page) =>
  page.evaluate(() => {
    const scrolls = (e: Element | null): boolean => e !== null && (["auto", "scroll"].includes(getComputedStyle(e).overflowX) || scrolls(e.parentElement));
    return [
      ...(document.documentElement.scrollWidth > innerWidth ? ["the page"] : []),
      ...[...document.querySelectorAll("button, a, input, h1, h2, p")].flatMap((e) => {
        const r = e.getBoundingClientRect();
        if (r.width === 0 || (r.left >= -1 && r.right <= innerWidth + 1) || e.closest(".sr-only") || scrolls(e.parentElement)) return [];
        return [e.textContent?.trim() || e.getAttribute("aria-label") || e.tagName];
      }),
    ];
  });

const points = (page: Page) => page.locator(".mark-point");

test("nothing is off the side of any page", async ({ page }) => {
  await start(page);
  for (const id of ["page-editor", "page-plan", "page-telemetry", "settings"]) {
    await page.getByTestId(id).tap();
    await expect(page.getByTestId(id)).toHaveAttribute("aria-selected", "true");
    expect(await outside(page), id).toEqual([]);
  }
  await page.getByTestId("page-telemetry").tap();
  await page.getByTestId("review-example").tap();
  await expect(page.getByTestId("review-cycle").first()).toBeVisible({ timeout: 30_000 });
  expect(await outside(page), "a match").toEqual([]);
  for (const menu of ["path-menu", "project-menu"]) {
    await page.getByTestId(menu).tap();
    await expect(page.locator(".popover")).toBeVisible();
    expect(await outside(page), menu).toEqual([]);
    await page.keyboard.press("Escape");
  }
});

// the second is beside the lower shot, which a finger's reach would take in Select
test("a path is drawn with taps, and its card and lists come up under the field", async ({ page }) => {
  await start(page);
  await page.getByTestId("tool-draw").tap();
  for (const [x, y] of [[-6.5, 1.5], [-5.5, -1], [-6.5, -2.5]] as const) {
    const at = await pointOnField(page, x, y);
    await page.touchscreen.tap(at.x, at.y);
    await page.waitForTimeout(450); // not a double tap
  }
  await expect(points(page)).toHaveCount(3);
  await points(page).nth(1).tap();
  const card = (await page.getByTestId("inspector").boundingBox())!;
  const field = (await page.getByTestId("field").boundingBox())!;
  expect([card.x, card.width, Math.round(card.y + card.height)]).toEqual([0, 390, 780]);
  expect(card.y).toBeGreaterThan(field.y + 0.6 * field.height);
  await page.getByTestId("inspector-back").tap();
  await page.getByTestId("lists-edge").tap();
  await expect(page.locator(".lists")).toBeVisible();
  expect((await page.getByTestId("field").boundingBox())!.height).toBeGreaterThan(200);
});

test("two fingers zoom and move the field, and change nothing on it", async ({ page }) => {
  await start(page);
  await page.getByTestId("tool-draw").tap();
  const [a, b] = [await pointOnField(page, -2, 0), await pointOnField(page, 2, 0)];
  const far = (p: { x: number; y: number }, x: number) => ({ x: p.x + x, y: p.y + 40 });
  await fingers(page, [{ from: a, to: far(a, -40) }, { from: b, to: far(b, 40) }]);
  // what was under each finger still is
  const [a2, b2] = [await pointOnField(page, -2, 0), await pointOnField(page, 2, 0)];
  for (const [got, want] of [[a2, far(a, -40)], [b2, far(b, 40)]] as const) {
    expect(Math.abs(got.x - want.x)).toBeLessThan(3);
    expect(Math.abs(got.y - want.y)).toBeLessThan(3);
  }
  await expect(points(page)).toHaveCount(0);
});

test("a finger held on the field opens its menu, and moves nothing", async ({ page }) => {
  await start(page);
  await page.getByTestId("tool-select").tap();
  const at = await pointOnField(page, -6.5, 1.5);
  await fingers(page, [{ from: at, to: at }], true);
  await page.locator(".context-menu").getByText("Place the start here").tap();
  const to = await pointOnField(page, -6.5, -2);
  await fingers(page, [{ from: to, to }], true);
  await page.locator(".context-menu").getByText("Place the end here").tap();
  await expect(points(page)).toHaveCount(2);
  // one finger drags a point
  const end = await pointOnField(page, -5.5, -3);
  await fingers(page, [{ from: to, to: end }]);
  await fingers(page, [{ from: end, to: end }], true);
  await expect(page.locator(".context-menu")).toContainText("Delete");
});
