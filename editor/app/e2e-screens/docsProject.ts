// The small project that is open in every picture and clip on the documentation site.

import { expect, type Page } from "@playwright/test";
import { makePathEvent, makePathSpec, makeWaypoint, writePath } from "../../core/src/index.ts";
import { clickIn, installMockFolder } from "../e2e/ui.ts";

export const DIR = "src/main/deploy/paths";

/** The field round the path, not all of it. */
export const CLOSE = { zoom: 1.9, centerX: -3.4, centerY: -1.7 };

type Point = [x: number, y: number, heading?: number];
const spec = (points: Point[], more: Parameters<typeof makePathSpec>[0] | object = {}) =>
  writePath(makePathSpec({ waypoints: points.map(([x, y, h]) => makeWaypoint(x, y, Number.NaN, 1, h ?? Number.NaN)), ...more } as Parameters<typeof makePathSpec>[0]));

export const toMiddle = (side: 1 | -1) =>
  spec([[-5.8, 2.2 * side, 0], [-4.6, 3.3 * side], [-2.7, 3.3 * side], [-0.8, 2.2 * side, 0]], { events: [makePathEvent("intakeDown", Number.NaN, 3.6)] });
/** From in front of the red hub, under the trench to the middle, and back to face the hub. */
export const FILES = {
  [`${DIR}/ToMiddle.path.json`]: toMiddle(-1),
  [`${DIR}/MiddleToScore.path.json`]: spec([[-0.8, -2.2, 0], [-2.7, -3.3], [-4.6, -3.3], [-5.8, -2.2, 0]], { events: [makePathEvent("spinUp", Number.NaN, 2.5)] }),
  [`${DIR}/TwoShots.auto.json`]: JSON.stringify({ schema: 1, steps: [{ command: "shoot" }, { path: "ToMiddle" }, { path: "MiddleToScore" }, { command: "shoot" }] }),
};
/** Drawn straight through the red hub, for a picture of the planner's way round it. */
export const THROUGH_HUB = { [`${DIR}/ThroughHub.path.json`]: spec([[-6.4, -0.4, 0], [-0.9, 0.4, 0]]) };
const sidecar = (view: object) =>
  JSON.stringify({
    schema: 3,
    view,
    namedPoints: [{ id: "depot", name: "Depot", x: -7.2, y: 2.1, heading: Math.PI }],
    settings: { javaPackage: "frc.robot", commandSeconds: { shoot: 1.5 } },
  });

export async function open(page: Page, view: object = {}, path: string | null = "ToMiddle", files: Record<string, string> = FILES): Promise<void> {
  await page.addInitScript(() => localStorage.setItem("pathEditor.quickStartSeen", "1"));
  await page.addInitScript((files) => localStorage.setItem("mockFolder", files), JSON.stringify({ ...files, [`${DIR}/.pathproject.json`]: sidecar(view) }));
  await page.addInitScript(installMockFolder);
  await page.goto("/");
  await clickIn(page, "project-menu", "open-folder").catch(() => undefined);
  await expect(page.getByTestId("project-name")).toHaveText("robot-project");
  if (path) await clickIn(page, "path-menu", `tab-${path}`);
  await page.waitForTimeout(5500); // the "Opened" message goes
}
