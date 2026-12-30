// Opens a Rust robot project (Cargo.toml, paths in deploy/paths) and saves it back in place.

import { expect, test } from "@playwright/test";
import { makePathSpec, makeWaypoint, writePath } from "../../core/src/index.ts";
import { clickIn, folderFile, installMockFolder } from "./ui.ts";

test("a Rust robot project opens and saves in deploy/paths", async ({ page }) => {
  const text = writePath(makePathSpec({ waypoints: [makeWaypoint(-6, 1), makeWaypoint(-3, 1)] }));
  await page.addInitScript(installMockFolder);
  await page.addInitScript((t) => {
    if (!localStorage.getItem("mockFolder")) localStorage.setItem("mockFolder", JSON.stringify({ "Cargo.toml": "", "deploy/paths/Out.path.json": t }));
  }, text);
  await page.goto("/");
  await clickIn(page, "project-menu", "open-folder");
  await expect(page.getByText("Opened robot-project: 1 path.").first()).toBeAttached();
  await page.keyboard.press("Control+s");
  await expect.poll(() => folderFile(page, "deploy/paths/.pathproject.json")).toContain('"Out"');
  expect(await folderFile(page, "deploy/paths/Out.path.json")).toBe(text);
  const files = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("mockFolder")!)));
  expect(files.filter((f) => f.startsWith("src/"))).toEqual([]);
});
