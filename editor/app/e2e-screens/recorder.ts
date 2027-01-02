// Records the documentation site's clips: a cursor drawn in, because a recording has none, and moves at a pace a reader can follow.

import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";

const OUT = join(import.meta.dirname, "..", "..", "..", "docs", "public", "clips");
export const SIZE = { width: 1120, height: 700 };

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
export async function glide(page: Page, to: { x: number; y: number }): Promise<void> {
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
export async function press(page: Page, to: { x: number; y: number }): Promise<void> {
  await glide(page, to);
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
  await page.waitForTimeout(450);
}
export async function on(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  const b = (await target.boundingBox())!;
  await press(page, { x: b.x + b.width / 2, y: b.y + b.height / 2 });
}
export const tool = (page: Page, id: string) => on(page, page.getByTestId(id));
export async function type(page: Page, text: string): Promise<void> {
  await page.keyboard.press("Control+a");
  await page.keyboard.type(text, { delay: 130 });
  await page.waitForTimeout(500);
}

export async function record(page: Page, name: string, act: () => Promise<void>): Promise<void> {
  await page.evaluate(drawCursor);
  at = { x: SIZE.width / 2, y: SIZE.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.screencast.start({ path: join(OUT, `${name}.webm`), size: SIZE });
  await page.waitForTimeout(500);
  await act();
  await page.waitForTimeout(1800); // the result, before it loops
  await page.screencast.stop();
}
