// Review's "Connect to" list: a choice sets the address, a team number is checked, and both are remembered.

import { expect, test } from "@playwright/test";

test("the robot is picked from a list, only a team number is typed, and the choice is remembered", async ({ page }, info) => {
  await page.addInitScript(() => localStorage.setItem("pathEditor.quickStartSeen", "1"));
  await page.goto("/");
  await page.getByTestId("page-telemetry").click();
  await page.getByTestId("review-live").click();
  const target = page.getByTestId("live-target");
  const choose = async (name: string) => {
    await target.click();
    await page.getByRole("option", { name }).click();
  };
  await expect(target).toContainText("Simulation (localhost)");
  await expect(page.getByTestId("live-team")).toHaveCount(0);
  await target.click();
  await page.screenshot({ path: info.outputPath("list.png") });
  await page.keyboard.press("Escape");

  await choose("SystemCore USB");
  await expect(page.getByText(/Connects to 172\.2[89]\.0\.1/)).toBeVisible();
  await choose("robot.local");
  await expect(page.getByText("Connects to robot.local")).toBeVisible();
  await choose("Team number");
  const team = page.getByTestId("live-team");
  await team.fill("localhsot");
  await team.press("Enter");
  await expect(page.getByText("A team number is 1 to 25599")).toBeVisible();
  await team.fill("254");
  await team.press("Enter");
  await expect(page.getByText("Connects to 10.2.54.2")).toBeVisible();

  await page.reload();
  await page.getByTestId("page-telemetry").click();
  await page.getByTestId("review-live").click();
  await expect(team).toHaveValue("254");

  // while it is connecting the choice is held
  await page.getByTestId("live-connect").click();
  await expect(target).toBeDisabled();
  await expect(page.getByText("Using 10.2.54.2. Disconnect to change it.")).toBeVisible();
  await page.screenshot({ path: info.outputPath("connecting.png") });
  await page.getByTestId("live-disconnect").click();
  await expect(target).toBeEnabled();
});
