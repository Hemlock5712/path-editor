// Autos, in a real browser: made from the menu, built up from paths and stops, timed, played, saved and opened again.

import { expect, test, type Page } from "@playwright/test";
import { makePathEvent, makePathSpec, makeWaypoint, writePath } from "../../core/src/index.ts";
import { clickIn, closeMenu, folderFile, inMenu, installMockFolder } from "./ui.ts";

const DIR = "src/main/deploy/paths";
const path = (points: [number, number, number?][], events: [string, number][] = []) =>
  writePath(makePathSpec({ waypoints: points.map(([x, y, h]) => makeWaypoint(x, y, Number.NaN, 1, h ?? Number.NaN)), events: events.map(([n, m]) => makePathEvent(n, Number.NaN, m)) }));

/** From in front of the red hub, under the trench to the middle, and back. */
const FILES = {
  [`${DIR}/ToMiddle.path.json`]: path([[-5.8, -2.2, 0], [-4.6, -3.4], [-2.7, -3.4], [-0.8, -2.2, 0]], [["intakeDown", 3.6]]),
  [`${DIR}/MiddleToScore.path.json`]: path([[-0.8, -2.2, 0], [-2.7, -3.4], [-4.6, -3.4], [-5.8, -2.2, 0]], [["spinUp", 2.5]]),
  [`${DIR}/ToDepot.path.json`]: path([[-5.8, -2.2, 0], [-7.2, -1.9, 0]]),
};

const seconds = async (page: Page) => Number.parseFloat((await page.getByTestId("auto-total").textContent())!);

async function start(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem("pathEditor.quickStartSeen", "1"));
  await page.addInitScript((files) => {
    if (!localStorage.getItem("mockFolder")) localStorage.setItem("mockFolder", files);
  }, JSON.stringify(FILES));
  await page.addInitScript(installMockFolder);
  await page.goto("/");
  await clickIn(page, "project-menu", "open-folder").catch(() => undefined);
  await expect(page.getByTestId("project-name")).toHaveText("robot-project");
}

async function add(page: Page, name: string): Promise<void> {
  await page.getByTestId("auto-add").click();
  await page.getByTestId(`auto-add-${name}`).click();
}

async function newCommand(page: Page, name: string): Promise<void> {
  await page.getByTestId("auto-add").click();
  await page.getByTestId("auto-new-command").fill(name);
  await page.keyboard.press("Enter");
}

const steps = (page: Page) => page.getByTestId("auto-steps").locator(".auto-step").evaluateAll((all) => all.map((b) => b.childNodes[1]!.textContent));

test("an auto is built from paths and stops, timed, played, saved and opened again", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await start(page);
  await page.getByTestId("path-menu").click();
  await page.getByTestId("tab-ToMiddle").click();
  await page.getByTestId("new-auto").click();
  await closeMenu(page, "path-menu");
  await expect(page.getByTestId("path-title")).toHaveText("Auto1");
  expect(await steps(page)).toEqual(["ToMiddle"]);

  // a stop for a new command, moved to the start; its time is typed
  await newCommand(page, "shoot");
  expect(await steps(page)).toEqual(["ToMiddle", "shoot"]);
  await page.getByTestId("auto-earlier").click();
  expect(await steps(page)).toEqual(["shoot", "ToMiddle"]);
  await expect(page.getByTestId("auto-total")).not.toContainText("…");
  const before = await seconds(page);
  await page.getByTestId("auto-seconds").fill("1.5");
  await page.keyboard.press("Enter");
  await expect.poll(() => seconds(page)).toBeCloseTo(before + 0.5, 2);

  // what is added goes after the picked step, or at the end
  await page.getByTestId("auto-step-1").click();
  await add(page, "MiddleToScore");
  await add(page, "shoot");
  expect(await steps(page)).toEqual(["shoot", "ToMiddle", "MiddleToScore", "shoot"]);
  await expect(page.getByTestId("auto-problems")).toHaveCount(0);
  await expect(page.getByTestId("auto-total")).not.toContainText("…");
  if (process.env.AUTO_SHOTS) {
    await page.waitForTimeout(5000); // the "Opened" message goes
    await page.screenshot({ path: `${process.env.AUTO_SHOTS}/auto.png` });
  }

  // both paths' events are on its timeline
  await expect(page.locator(".auto-field .mark-event")).toHaveCount(2);

  // it plays through to its total
  const total = await seconds(page);
  // the steps fill the window, and Space plays once no field has the keys
  expect((await page.getByTestId("auto-page").boundingBox())!.width).toBe(1280);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Space");
  await expect(page.locator(".auto-step.running")).toHaveCount(1);
  await expect(page.locator(".auto-field .time")).toHaveText(`${total.toFixed(2)} s`, { timeout: 30_000 });

  if (process.env.AUTO_SHOTS) {
    await page.getByRole("button", { name: "3D" }).or(page.getByRole("radio", { name: "3D" })).first().click();
    await page.waitForTimeout(4000);
    await page.screenshot({ path: `${process.env.AUTO_SHOTS}/auto3d.png` });
    await page.setViewportSize({ width: 820, height: 700 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${process.env.AUTO_SHOTS}/narrow.png` });
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  // on until it is switched off, and that is saved
  const reset = page.getByTestId("auto-reset-pose");
  await expect(reset).toHaveAttribute("aria-checked", "true");
  await reset.click();
  await expect(reset).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Control+s");
  await expect.poll(() => folderFile(page, `${DIR}/Auto1.auto.json`)).toBeTruthy();
  expect(JSON.parse((await folderFile(page, `${DIR}/Auto1.auto.json`))!).resetPose).toBe(false);
  expect(JSON.parse((await folderFile(page, `${DIR}/Auto1.auto.json`))!).steps).toEqual([{ command: "shoot" }, { path: "ToMiddle" }, { path: "MiddleToScore" }, { command: "shoot" }]);

  await page.reload();
  await clickIn(page, "project-menu", "open-folder").catch(() => undefined);
  await clickIn(page, "path-menu", "auto-Auto1");
  await expect.poll(() => seconds(page)).toBeCloseTo(total, 2);
  await expect(reset).toHaveAttribute("aria-checked", "false");
  expect(errors).toEqual([]);
});

test("it says when a path starts somewhere else, or the auto is too long", async ({ page }) => {
  await start(page);
  await inMenu(page, "path-menu", async () => {
    await page.getByTestId("tab-ToMiddle").click();
    await page.getByTestId("new-auto").click();
  });
  await add(page, "ToDepot");
  await expect(page.getByTestId("auto-problems")).toContainText("ToDepot starts 5.0 m from where ToMiddle ends.");
  await newCommand(page, "climb");
  await page.getByTestId("auto-seconds").fill("30");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("auto-problems")).toContainText("over the 20 s an auto has");
  if (process.env.AUTO_SHOTS) await page.screenshot({ path: `${process.env.AUTO_SHOTS}/problems.png` });
  // one undo each
  await page.getByTestId("undo").click();
  await expect(page.getByTestId("auto-problems")).not.toContainText("over the 20 s");
});

test("a path opens from the auto to be drawn, and deleting it takes it out until undone", async ({ page }) => {
  await start(page);
  await inMenu(page, "path-menu", async () => {
    await page.getByTestId("tab-ToMiddle").click();
    await page.getByTestId("new-auto").click();
    if (process.env.AUTO_SHOTS) await page.screenshot({ path: `${process.env.AUTO_SHOTS}/menu.png` });
  });
  // the commands that change a path aren't offered while it is out of sight
  const offered = async () => {
    await page.getByTestId("open-palette").click();
    const text = await page.getByRole("dialog").innerText();
    await page.keyboard.press("Escape");
    return text;
  };
  expect(await offered()).not.toContain("Delete this path");
  await page.getByTestId("auto-step-0").click();
  await page.getByTestId("auto-edit-path").click();
  expect(await offered()).toContain("Delete this path");
  await expect(page.getByTestId("path-title")).toHaveText("ToMiddle");
  await expect(page.getByTestId("field")).toBeVisible();
  await clickIn(page, "path-menu", "delete-path");
  await clickIn(page, "path-menu", "auto-Auto1");
  await expect(page.getByTestId("auto-step-0")).toHaveCount(0);
  await page.getByTestId("undo").click();
  await expect(page.getByTestId("auto-step-0")).toContainText("ToMiddle");
});

/** Presses a step and drags it to a place along another one (0: its left edge, 1: its right), without letting go. */
async function dragTo(page: Page, from: number, onto: number, along: number): Promise<void> {
  const a = (await page.getByTestId(`auto-step-${from}`).boundingBox())!;
  const b = (await page.getByTestId(`auto-step-${onto}`).boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * along, b.y + b.height / 2, { steps: 6 });
}

test("steps are dragged to another place, and added between any two", async ({ page }) => {
  await start(page);
  await inMenu(page, "path-menu", async () => {
    await page.getByTestId("tab-ToMiddle").click();
    await page.getByTestId("new-auto").click();
  });
  await add(page, "MiddleToScore");
  await newCommand(page, "shoot");
  expect(await steps(page)).toEqual(["ToMiddle", "MiddleToScore", "shoot"]);

  // to the front, then to the end: a line shows where it lands, and it is the picked step after
  await dragTo(page, 2, 0, 0.1);
  await expect(page.locator(".auto-gap.drop")).toHaveCount(1);
  if (process.env.AUTO_SHOTS) await page.screenshot({ path: `${process.env.AUTO_SHOTS}/drag.png` });
  await page.mouse.up();
  expect(await steps(page)).toEqual(["shoot", "ToMiddle", "MiddleToScore"]);
  await expect(page.getByTestId("auto-step-0")).toHaveAttribute("aria-pressed", "true");
  await dragTo(page, 0, 2, 0.9);
  await page.mouse.up();
  expect(await steps(page)).toEqual(["ToMiddle", "MiddleToScore", "shoot"]);
  await page.getByTestId("undo").click(); // one undo for a drag
  expect(await steps(page)).toEqual(["shoot", "ToMiddle", "MiddleToScore"]);

  // let go beside where it was, or Escape: nothing moves
  await dragTo(page, 0, 1, 0.1);
  await expect(page.locator(".auto-gap.drop")).toHaveCount(0);
  await page.mouse.up();
  await dragTo(page, 0, 2, 0.9);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".auto-ghost")).toHaveCount(0);
  expect(await steps(page)).toEqual(["shoot", "ToMiddle", "MiddleToScore"]);

  // the + before the first step, and between two
  await page.getByTestId("auto-insert-0").hover();
  await page.getByTestId("auto-insert-0").click();
  await page.getByTestId("auto-new-command").fill("stow");
  await page.keyboard.press("Enter");
  await page.getByTestId("auto-insert-3").hover();
  if (process.env.AUTO_SHOTS) await page.waitForTimeout(300).then(() => page.screenshot({ path: `${process.env.AUTO_SHOTS}/insert.png` }));
  await page.getByTestId("auto-insert-3").click();
  await page.getByTestId("auto-add-shoot").click();
  expect(await steps(page)).toEqual(["stow", "shoot", "ToMiddle", "shoot", "MiddleToScore"]);

  // the arrow keeps the keyboard, so a step can be walked along with it
  await page.getByTestId("auto-earlier").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  expect(await steps(page)).toEqual(["stow", "shoot", "shoot", "ToMiddle", "MiddleToScore"]);
  await expect(page.getByTestId("auto-step-1")).toHaveAttribute("aria-pressed", "true");
});

test("a slip in a command's or event's name is the name there is, and a misspelling is asked about", async ({ page }) => {
  await start(page);
  await inMenu(page, "path-menu", async () => {
    await page.getByTestId("tab-ToMiddle").click();
    await page.getByTestId("new-auto").click();
  });
  // the paths' events are intakeDown and spinUp
  await newCommand(page, "IntakeDown ");
  expect(await steps(page)).toEqual(["ToMiddle", "intakeDown"]);
  await newCommand(page, "spnUp");
  await expect(page.getByTestId("did-you-mean")).toContainText("Did you mean spinUp?");
  if (process.env.AUTO_SHOTS) await page.screenshot({ path: `${process.env.AUTO_SHOTS}/meant.png` });
  expect(await steps(page)).toEqual(["ToMiddle", "intakeDown"]);
  await page.keyboard.press("Enter"); // the button that uses it has the keyboard
  expect(await steps(page)).toEqual(["ToMiddle", "intakeDown", "spinUp"]);

  // clicking away adds nothing half typed
  await page.getByTestId("auto-add").click();
  await page.getByTestId("auto-new-command").pressSequentially("sho");
  await page.mouse.click(640, 300);
  await expect(page.getByTestId("auto-new-command")).toHaveCount(0);
  expect(await steps(page)).toEqual(["ToMiddle", "intakeDown", "spinUp"]);

  // in a step's own box: a suggestion taken with the keys, Escape, and a new name kept
  const box = page.getByTestId("auto-command");
  await box.fill("intake");
  await box.press("ArrowDown");
  await box.press("Enter");
  expect(await steps(page)).toEqual(["ToMiddle", "intakeDown", "intakeDown"]);
  await box.click();
  await box.fill("climb");
  await box.press("Escape"); // the suggestions, if any are open
  await box.press("Escape");
  await expect(box).toHaveValue("intakeDown");
  expect(await steps(page)).toEqual(["ToMiddle", "intakeDown", "intakeDown"]);
  await box.fill("spinUpp");
  await box.press("Enter");
  await page.getByTestId("keep-typed").click();
  expect(await steps(page)).toEqual(["ToMiddle", "intakeDown", "spinUpp"]);

  // the same along a path
  await page.getByTestId("auto-step-0").click();
  await page.getByTestId("auto-edit-path").click();
  await page.keyboard.press("m");
  const field = (await page.getByTestId("field").boundingBox())!;
  const [x, y] = await page.evaluate(() => (window as unknown as { pathEditorTest: { toCanvas(x: number, y: number): [number, number] } }).pathEditorTest.toCanvas(-4.6, -3.4));
  await page.mouse.click(field.x + x, field.y + y);
  await page.getByTestId("flow-name").fill("intkaeDown");
  await page.getByTestId("flow-name").press("Enter");
  await expect(page.getByTestId("did-you-mean")).toContainText("Did you mean intakeDown?");
  await expect(page.getByTestId("use-meant")).toBeInViewport();
  if (process.env.AUTO_SHOTS) await page.waitForTimeout(500).then(() => page.screenshot({ path: `${process.env.AUTO_SHOTS}/meant-path.png` }));
  await page.getByTestId("use-meant").click();
  await expect(page.locator("[data-testid^=event-name-]")).toHaveValue("intakeDown");
  await page.locator("[data-testid^=event-name-]").fill("SpinUp");
  await page.locator("[data-testid^=event-name-]").press("Enter");
  await expect(page.locator("[data-testid^=event-name-]")).toHaveValue("spinUp");
});
