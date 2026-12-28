// Review: a match opens from its log, says where the time went, and a cycle opens and closes again.

import { expect, test, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";

const SLOW = { timeout: 30_000 };

async function review(page: Page) {
  await page.addInitScript(() => localStorage.setItem("pathEditor.quickStartSeen", "1"));
  await page.goto("/");
  await page.getByTestId("page-telemetry").click();
}

const title = (page: Page) => page.getByTestId("review-title");
const cycles = (page: Page) => page.getByTestId("review-cycle");

test("a match says where its time went, and there are three ways back from a cycle", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await review(page);
  await page.getByTestId("review-example").click();
  await expect(title(page)).toHaveText(/^\d+\.\d\ss lost, enough for \d more cycles$/, SLOW);
  const whole = await title(page).textContent();
  await expect(cycles(page)).toHaveCount(14);
  await expect(page.getByTestId("review-loss")).toHaveCount(3);
  await expect(page.getByTestId("review-loss").first()).toContainText("Waiting at Upper shot");
  await expect(page.getByTestId("review-loss").first()).toContainText("Shooter/AtSpeed turned true");
  await page.screenshot({ path: info.outputPath("match.png") });

  // a loss dims the cycles it wasn't in; Escape lets go of it
  await page.getByTestId("review-loss").first().click();
  await expect(page.locator(".review-cell.other")).toHaveCount(10);
  await page.keyboard.press("Escape");
  await expect(page.locator(".review-cell.other")).toHaveCount(0);

  // one cycle: its steps, and the graph of what lost it the most
  await cycles(page).nth(4).click();
  await expect(title(page)).toHaveText(/^Cycle 3: /);
  await expect(page.getByTestId("review-step")).toHaveCount(4);
  await expect(page.getByTestId("review-graph")).toContainText("Shooter/SpeedRpm");
  await page.keyboard.press("ArrowRight");
  await expect(title(page)).toHaveText(/^Cycle 4: /);
  await expect(page.getByTestId("review-graph")).toContainText("Robot speed");

  // back: the button by the title, the first of the cycles, and Escape
  for (const back of [() => page.getByTestId("review-back").click(), () => page.getByTestId("review-whole").click(), () => page.keyboard.press("Escape")]) {
    await cycles(page).nth(6).click();
    await expect(page.getByTestId("review-back")).toBeVisible();
    await back();
    await expect(title(page)).toHaveText(whole!);
    await expect(page.getByTestId("review-back")).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test("a cycle plays, and any logged value can be graphed with it", async ({ page }, info) => {
  await review(page);
  await page.getByTestId("review-example").click();
  await cycles(page).nth(5).click(SLOW);
  await page.getByTestId("review-step").nth(2).click();
  const clock = page.getByTestId("review-clock");
  const before = await clock.textContent();
  await page.getByTestId("review-play").click();
  await expect(clock).not.toHaveText(before!);
  await page.waitForTimeout(700);
  await page.getByTestId("review-play").click();
  await page.screenshot({ path: info.outputPath("cycle.png") });

  await page.getByTestId("review-add").click();
  await page.getByTestId("review-find").fill("battery");
  await page.screenshot({ path: info.outputPath("find.png") });
  // in the box, Escape and the arrows are the box's
  await page.getByTestId("review-find").press("ArrowLeft");
  await expect(title(page)).toHaveText(/^Cycle 4: /);
  await page.getByTestId("review-find").press("Enter");
  await expect(page.getByTestId("review-graph")).toHaveCount(2);
  await page.getByRole("button", { name: "Remove SystemStats/BatteryVoltage" }).click();
  await expect(page.getByTestId("review-graph")).toHaveCount(1);
});

test("the cycles are one row that scrolls, and the one on show is always in it", async ({ page }) => {
  await review(page);
  await page.getByTestId("review-example").click();
  await expect(cycles(page)).toHaveCount(14, SLOW);
  const row = page.getByTestId("review-row");
  const left = () => row.evaluate((e) => Math.round(e.scrollLeft));
  const tops = await cycles(page).evaluateAll((all) => new Set(all.map((c) => c.getBoundingClientRect().top)).size);
  expect(tops).toBe(1);

  // the wheel, and the buttons at its ends
  await expect(page.getByTestId("review-earlier")).toHaveCount(0);
  await row.hover();
  await page.mouse.wheel(0, 5000);
  await expect(page.getByTestId("review-later")).toHaveCount(0);
  await page.getByTestId("review-earlier").click();
  await expect(page.getByTestId("review-later")).toBeVisible();

  // the arrow keys take the row, and the focus, along; the whole match stays where it is
  await row.evaluate((e) => e.scrollTo({ left: 0, behavior: "instant" }));
  await cycles(page).first().click();
  for (let i = 0; i < 13; i++) await page.keyboard.press("ArrowRight");
  await expect(title(page)).toHaveText(/^Cycle 12: /);
  await expect(cycles(page).last()).toBeFocused();
  await expect(cycles(page).last()).toBeInViewport({ ratio: 0.99 });
  expect(await left()).toBeGreaterThan(300);
  await expect(page.getByTestId("review-whole")).toBeInViewport({ ratio: 0.99 });
});

test("a log opens from a file, a file that isn't one says so, and the live robot is a button away", async ({ page }, info) => {
  await review(page);
  const bad = info.outputPath("notes.wpilog");
  writeFileSync(bad, "not a log");
  await page.getByTestId("review-file").setInputFiles(bad);
  await expect(page.getByText("This isn't a robot log")).toBeVisible();
  await expect(page.getByTestId("review-example")).toBeVisible();

  // dropped on the page
  const bytes = [...readFileSync("test/fixtures/sample.wpilogxz")];
  const data = await page.evaluateHandle((b) => {
    const d = new DataTransfer();
    d.items.add(new File([new Uint8Array(b)], "sample.wpilogxz"));
    return d;
  }, bytes);
  await page.locator(".review-page").dispatchEvent("drop", { dataTransfer: data });
  await expect(page.getByTestId("review-none")).toBeVisible(SLOW);
  await page.screenshot({ path: info.outputPath("none.png") });

  await page.getByTestId("review-live").click();
  await expect(page.getByTestId("live-target")).toBeVisible();
  await page.screenshot({ path: info.outputPath("live.png") });
  await page.getByTestId("live-back").click();
  await expect(page.getByTestId("review-match")).toHaveCount(1);
  await page.getByRole("button", { name: /^Close / }).click();
  await expect(page.getByTestId("review-example")).toBeVisible();
});
