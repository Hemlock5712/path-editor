// Plan's match at an iPad's size, with fingers and no Claude: a made-up event in place of FRC Vision Scout's.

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
  // their colours and names come from elsewhere
  await page.context().route("https://api.frc-colors.com/**", (route) => route.fulfill({ headers, json: { teams: { "99901": { colors: { primaryHex: "#d4af37", secondaryHex: "#000759" } }, "99902": { colors: null } } } }));
  const against = (n: number, red: number[], blue: number[]) => ({ key: `2026fake_qm${n}`, alliances: { red: { team_keys: red }, blue: { team_keys: blue } } });
  await page.context().route("https://api.statbotics.io/v3/matches**", (route) => route.fulfill({ headers, json: [against(12, [99902, 1, 2], [3, 99901, 99903]), against(3, [12, 99901, 1], [99902, 2, 3])] }));
  await page.context().route("https://api.statbotics.io/v3/team_events**", (route) => route.fulfill({ headers, json: [{ team: 99901, team_name: "Gold Diggers" }, { team: 99903, team_name: "Third Wheel" }] }));
  await page.addInitScript(() => localStorage.setItem("pathEditor.quickStartSeen", "1"));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByTestId("page-plan").tap();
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
  // one tap, and then only typing: a name does as well as a number
  await page.getByTestId("add-ours").tap();
  await expect(page.getByTestId("add-ours-search")).toBeFocused();
  await expect(page.getByRole("option", { name: "99901" })).toContainText("Gold Diggers");
  await page.keyboard.type("gold");
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("team-99901")).toContainText("Gold Diggers");
  await expect(page.getByTestId("fuel-ours")).toHaveText("20 fuel");
  await find(page, "add-ours", "99903");
  await find(page, "add-theirs", "99902");
  const trouble = page.getByTestId("alliances-trouble");
  await expect(trouble).toContainText("99901 and 99903 start in the same place");
  await page.getByTestId("best-ours").tap();
  await expect(page.getByTestId("best-ours")).toHaveCount(0);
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

  // its own colour, until another is picked
  const colour = () => page.evaluate(() => (JSON.parse(localStorage.getItem("pathEditor.alliances")!).lineup.ours as { team: string; colour: string }[]).find((s) => s.team === "99901")!.colour);
  expect(await colour()).toBe("#d4af37");
  await page.getByTestId("colour-99901").tap();
  await page.getByRole("button", { name: "Color 3" }).tap();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await colour()).toBe("#22d3ee");
  await page.reload();
  await page.getByTestId("page-plan").tap();
  await expect(page.getByTestId("team-99901")).toContainText("Gold Diggers");
  expect(await colour()).toBe("#22d3ee");
});

test("teleop shows each team's map, and a pen draws on each half by itself", async ({ page }) => {
  await start(page);
  await find(page, "alliances-event", "made");
  await find(page, "add-ours", "99901");
  await find(page, "add-theirs", "99902");
  await expect(page.getByTestId("fuel-ours")).toBeVisible();
  // the field is as big and in the same place in both, on any screen
  for (const [width, height] of [[390, 844], [820, 1180], [1920, 1000], [1180, 820]] as const) {
    await page.setViewportSize({ width, height });
    const places = [];
    for (const part of ["Auto", "Teleop"]) {
      await page.getByRole("radio", { name: part }).tap();
      places.push(await page.locator(".v-stage > canvas").boundingBox());
    }
    expect(places[1], `${width} wide`).toEqual(places[0]);
  }
  await page.getByRole("radio", { name: "Auto" }).tap();
  await page.getByRole("radio", { name: "3D" }).tap();
  await expect(page.getByTestId("pen")).toBeHidden();
  await page.getByRole("radio", { name: "Teleop" }).tap();
  const canvas = page.locator(".v-stage > canvas");
  await expect(canvas).toBeVisible();
  await expect(page.getByRole("radio", { name: "3D" })).toBeHidden();
  await expect(page.getByRole("region", { name: "Team summary" })).toContainText("Own end");
  await expect(page.getByTestId("robot-99901")).toContainText(/\d+%.*4$/);
  const drawn = async () => (await canvas.screenshot()).toString("base64");
  const both = await drawn();
  await page.getByTestId("show-99901").tap();
  await expect.poll(drawn).not.toBe(both);
  await page.getByTestId("show-99901").tap();
  await expect(page.getByRole("button", { name: "Hide 99901 on the field" })).toBeVisible();
  await page.getByTestId("show-theirs").tap();
  await expect(page.getByRole("button", { name: "Show 99902 on the field" })).toBeVisible();
  await page.getByTestId("show-theirs").tap();
  await page.getByRole("radio", { name: "Shots" }).tap();
  await expect(page.getByRole("region", { name: "Team summary" })).toContainText("Passes");
  await page.getByTestId("when").tap();
  await page.getByRole("option", { name: "Likely playing defense" }).tap();
  await expect(page.getByTestId("robot-99901")).toContainText("---0 of 4");

  // fingers draw once the pen is on; each half has its own, and it is here next time
  const box = (await canvas.boundingBox())!;
  const line = async (y: number) => {
    await page.mouse.move(box.x + 200, box.y + y);
    await page.mouse.down();
    await page.mouse.move(box.x + 400, box.y + y + 40, { steps: 8 });
    await page.mouse.up();
  };
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem("pathEditor.alliances")!).marks as Record<"auto" | "teleop", { colour: string; points: number[][] }[]>);
  const undo = page.getByTestId("pen-undo");
  await line(300);
  await expect(undo).toHaveCount(0);
  await page.getByTestId("pen").tap();
  await expect(undo).toBeDisabled();
  await page.getByRole("button", { name: "Red", exact: true }).tap();
  await line(300);
  await line(360);
  expect((await kept()).teleop.map((m) => m.colour)).toEqual(["#ff4d4d", "#ff4d4d"]);
  await undo.tap();
  expect((await kept()).teleop).toHaveLength(1);
  // a rectangle in a team's colour
  await page.getByTestId("pen-99901").tap();
  await page.getByRole("button", { name: "Rectangle" }).tap();
  await line(420);
  expect((await kept()).teleop[1]).toMatchObject({ kind: "box", colour: "#d4af37" });
  await undo.tap();
  await page.getByRole("button", { name: "Pen", exact: true }).tap();
  await page.getByRole("radio", { name: "Auto" }).tap();
  await expect(undo).toBeDisabled();
  // a pencil draws with the pen off, and then the hand that holds it doesn't
  await page.getByTestId("pen").tap();
  const point = (type: string, pointerType: string, x: number) => canvas.dispatchEvent(type, { pointerType, pointerId: pointerType === "pen" ? 7 : 8, button: 0, clientX: box.x + x, clientY: box.y + 300, bubbles: true });
  await canvas.evaluate((c) => (c.setPointerCapture = () => {}));
  for (const who of ["pen", "touch"]) for (const [type, x] of [["pointerdown", 200], ["pointermove", 300], ["pointerup", 300]] as const) await point(type, who, x);
  expect((await kept()).auto.map((m) => m.points.length)).toEqual([2]);
  await page.reload();
  await page.getByTestId("page-plan").tap();
  await page.getByTestId("pen-clear").tap();
  const left = await kept();
  expect([left.auto.length, left.teleop.length]).toEqual([0, 1]);
});

test("a match by its number fills in all six, ours the side our team is on, and sides swap", async ({ page }) => {
  await start(page);
  await find(page, "alliances-event", "made");
  await find(page, "add-ours", "99901");
  const teams = (side: string) => page.getByTestId(`alliance-${side}`).locator("li b").allTextContents();
  // 12 is a match before it is a team in one
  await find(page, "match", "12");
  await expect(page.getByTestId("match")).toContainText("Qual 12");
  expect([await teams("ours"), await teams("theirs")]).toEqual([["99901", "3", "99903"], ["99902", "1", "2"]]);
  const blue = async () => page.getByTestId("alliance-ours").locator(".alliance-bumper").evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(await blue()).toBe("rgb(43, 95, 217)");
  await page.getByTestId("swap-sides").tap();
  expect(await teams("ours")).toEqual(["99902", "1", "2"]);
  expect(await blue()).toBe("rgb(200, 50, 60)");
  await expect(page.getByTestId("match")).toContainText("Qual 12");
  // by hand from there: it is no longer that match
  await page.getByRole("button", { name: "Take 1 out" }).tap();
  await expect(page.getByTestId("match")).toContainText("Pick a match");
  expect(await teams("ours")).toEqual(["99902", "2"]);
  await expect(page.getByTestId("add-ours")).toBeVisible();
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
