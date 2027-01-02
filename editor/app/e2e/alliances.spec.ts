// Plan's Alliances view at an iPad's size, with fingers and no Claude: a made-up event in place of FRC Vision Scout's.

import { expect, test, type Page } from "@playwright/test";
import { EVENT_ZIP } from "../test/madeUpEvent.ts";

test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true });

async function start(page: Page): Promise<{ zips: number }> {
  const asked = { zips: 0 };
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "last-modified": "Wed, 30 Dec 2026 03:31:00 GMT" };
  await page.context().route("https://data.frcscout.app/**", (route) => {
    const url = route.request().url();
    if (url.endsWith("index.json")) return route.fulfill({ headers, json: { events: { "2026fake": { bytes: 38_550_619 }, "2026gone": { bytes: 1 } } } });
    if (url.endsWith("start.json")) return route.fulfill({ headers, json: { events: { "2026fake": { name: "ZZ District Made Up Event", short_name: "Made Up" }, "2026gone": { name: "Gone Regional", short_name: "Gone" } } } });
    if (!url.endsWith("2026fake.zip")) return route.fulfill({ headers, status: 404 });
    asked.zips++;
    return route.fulfill({ headers, body: EVENT_ZIP });
  });
  await page.addInitScript(() => localStorage.setItem("pathEditor.quickStartSeen", "1"));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByTestId("page-plan").tap();
  await page.getByRole("radio", { name: "Alliances" }).tap();
  return asked;
}
/** Opens a list, searches it and takes the first. */
const find = async (page: Page, id: string, text: string) => {
  await page.getByTestId(id).tap();
  await page.getByTestId(`${id}-search`).fill(text);
  await expect(page.getByRole("option").first()).toBeVisible();
  await page.keyboard.press("Enter");
};

test("an event is downloaded once, and its teams' autos play against each other with waits", async ({ page }) => {
  const asked = await start(page);
  await expect(page.getByTestId("alliances-event")).toContainText("Pick an event");
  await find(page, "alliances-event", "district made");
  await expect(page.getByTestId("alliances-event")).toContainText("Made Up");
  await expect(page.getByTestId("alliances-status")).toContainText("4 matches, as of 30 Dec 2026");
  await page.getByTestId("add-ours").tap();
  await page.getByRole("option", { name: "99901" }).tap();
  await expect(page.getByTestId("fuel-ours")).toHaveText("about 20 fuel");
  await find(page, "add-ours", "99903");
  await find(page, "add-theirs", "99902");
  const trouble = page.getByTestId("alliances-trouble");
  await expect(trouble).toContainText("99901 and 99903 start in the same place");
  await page.getByTestId("best-ours").first().tap();
  await expect(trouble).not.toContainText("99901 and 99903");
  await page.getByTestId("wait-99901").fill("3");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("slider", { name: "Time" })).toHaveAttribute("aria-valuemax", /^2[23]\./);

  // nothing hangs over the side, and a tap on the field adds no spot
  expect(await page.locator(".plan-side").evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  await page.locator(".v-stage canvas").first().tap();
  await expect(page.getByTestId("spot-card")).toHaveCount(0);

  // it is all there next time, and nothing is downloaded again
  await page.reload();
  await page.getByTestId("page-plan").tap();
  await expect(page.getByTestId("wait-99901")).toHaveValue("3");
  expect(asked.zips).toBe(1);
  await page.getByRole("button", { name: "Take 99902 out" }).tap();
  await expect(page.getByTestId("robot-99902")).toHaveCount(0);
});

test("says so when an event has no data, and finds only who was there", async ({ page }) => {
  await start(page);
  await find(page, "alliances-event", "2026gone");
  await expect(page.getByRole("region", { name: "Event" }).getByRole("alert")).toContainText("has no data for 2026gone");
  await find(page, "alliances-event", "made");
  await expect(page.getByRole("region", { name: "Event" }).getByRole("alert")).toHaveCount(0);
  await page.getByTestId("add-theirs").tap();
  await page.getByTestId("add-theirs-search").fill("1234");
  await expect(page.getByRole("dialog", { name: "Add a team" })).toContainText("Nothing found");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Add a team" })).toHaveCount(0);
});
