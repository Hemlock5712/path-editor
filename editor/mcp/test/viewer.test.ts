// The viewer in a real browser (Microsoft Edge, as the editor's tests), in a frame with the page rules the MCP Apps
// specification gives by default, on the built server. Pictures go in test-results/.
import { build } from "esbuild";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type FrameLocator, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIELD_SPOTS } from "../../app/src/model/fieldPoints.ts";
import { startClaude } from "./claude.ts";
import { MADE_UP } from "../../app/test/madeUpPartners.ts";

const CSP = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'none'";
const HOST = `
  import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";
  window.start = async (html, input, result) => {
    const frame = document.querySelector("iframe");
    const bridge = new AppBridge(null, { name: "test", version: "1" }, { serverTools: {}, serverResources: {}, updateModelContext: { text: {} } }, { hostContext: { availableDisplayModes: ["inline"] } });
    bridge.oncalltool = (p) => window.callTool(p.name, p.arguments);
    bridge.onreadresource = (p) => window.readResource(p.uri);
    bridge.onupdatemodelcontext = async (p) => (window.told(p.content[0].text), {});
    bridge.onsizechange = (p) => { if (p.height) frame.style.height = p.height + "px"; };
    const ready = new Promise((done) => (bridge.oninitialized = done));
    await bridge.connect(new PostMessageTransport(frame.contentWindow, frame.contentWindow));
    frame.srcdoc = html;
    await ready;
    await bridge.sendToolInput({ arguments: input });
    await bridge.sendToolResult(result);
  };`;

const PATHS = "src/main/deploy/paths";
let temporary = "";
let root = "";
let browser: Browser;
let claude: Awaited<ReturnType<typeof startClaude>>;
/** The Claude app runs two servers: this one gets only the viewer's calls, and was never told of the project. */
let viewers: typeof claude;
let host = "";

beforeAll(async () => {
  const top = (temporary = await mkdtemp(join(tmpdir(), "myelin-viewer-")));
  root = join(top, "robot");
  await mkdir(root);
  await writeFile(join(root, "build.gradle"), "");
  await mkdir("test-results", { recursive: true });
  const bundle = await build({ stdin: { contents: HOST, resolveDir: import.meta.dirname }, bundle: true, write: false, format: "iife" });
  host = bundle.outputFiles[0]!.text;
  [claude, viewers] = await Promise.all([1, 2].map(() => startClaude({ cwd: top, home: join(top, "home"), viewers: true })) as [Promise<typeof claude>, Promise<typeof claude>]);
  await claude.call("open_project", { folder: root });
  browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? (process.platform === "win32" ? "msedge" : "chromium") });
}, 60_000);
afterAll(async () => {
  await browser?.close();
  await Promise.all([claude?.close(), viewers?.close()]);
  await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function open(tool: string, args: Record<string, unknown>, width = 760): Promise<{ page: Page; card: FrameLocator; told: string[]; errors: string[] }> {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const [told, errors]: [string[], string[]] = [[], []];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.exposeFunction("callTool", async (name: string, a: Record<string, unknown>) => (await viewers.call(name, a)).raw);
  await page.exposeFunction("readResource", (uri: string) => viewers.client.readResource({ uri }));
  await page.exposeFunction("told", (t: string) => told.push(t));
  // a page with an address: Edge crashes on a sandboxed frame in a blank one
  const body = `<!doctype html><body style="margin:12px;background:#faf9f5"><iframe sandbox="allow-scripts" style="border:0;width:100%;height:200px"></iframe></body>`;
  await page.route("http://claude.test/", (r) => r.fulfill({ contentType: "text/html", body }));
  await page.goto("http://claude.test/");
  await page.addScriptTag({ content: host });
  const { client } = claude;
  const uri = (await client.listTools()).tools.find((t) => t.name === tool)!._meta!.ui as { resourceUri: string };
  const html = ((await viewers.client.readResource({ uri: uri.resourceUri })).contents[0] as { text: string }).text;
  const result = (await claude.call(tool, args)).raw;
  await page.evaluate(([h, i, r]) => (window as unknown as { start: (...a: unknown[]) => Promise<void> }).start(h, i, r), [html.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${CSP}">`), args, result] as const);
  const card = page.frameLocator("iframe");
  await card.locator("canvas").waitFor();
  return { page, card, told, errors };
}

const file = (name: string) => readFile(join(root, PATHS, `${name}.path.json`), "utf8");

describe("the viewer", () => {
  it("keeps its own tools from Claude", async () => {
    const tools = (await claude.client.listTools()).tools;
    const visible = tools.filter((t) => !(t._meta?.ui as { visibility?: string[] })?.visibility || (t._meta!.ui as { visibility: string[] }).visibility.includes("model"));
    expect(visible.map((t) => t.name).sort()).toEqual(["compare_autos", "compare_what_ifs", "describe_robot", "edit_spots", "find_cycles", "find_route", "look_at_field", "myelin_version", "open_project", "plan_alliance", "save_paths", "scouted_autos", "see_plan_page", "set_up_alliances", "show_path", "team_map"]);
  });

  it("plays the cycles, saves them, asks before replacing, and undoes", async () => {
    const { page, card, told, errors } = await open("find_cycles", { pickup: ["upper middle", "lower middle", "middle"] });
    expect(await card.locator(".v-item").count()).toBe(3);
    const clock = card.locator(".time");
    const first = await clock.innerText();
    await expect.poll(() => clock.innerText(), { timeout: 5000 }).not.toBe(first);
    await card.getByRole("button", { name: "Pause" }).click();
    const strip = (await card.locator(".strip").boundingBox())!;
    await page.mouse.click(strip.x + strip.width * 0.15, strip.y + strip.height / 2);
    expect(await card.getByRole("slider").getAttribute("aria-valuetext")).toMatch(/^0\.\d+ s, driving, [1-9.]+ m\/s$/);
    await expect.poll(() => card.locator(".bottom-foot").innerText()).toMatch(/over the bump/);
    await page.screenshot({ path: "test-results/cycles.png", fullPage: true });
    // the field is drawn: many colours, not one flat fill
    const colours = await card.locator("canvas").evaluate((c: HTMLCanvasElement) => new Set(new Uint32Array(c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data.buffer)).size);
    expect(colours).toBeGreaterThan(100);
    expect(await card.locator("body").evaluate(() => document.fonts.check('14px "Figtree Variable"') && document.fonts.size)).toBe(1);

    await card.locator(".v-item").nth(1).click();
    await expect.poll(() => told.at(-1), { timeout: 10_000 }).toMatch(/looking at/);

    await card.getByRole("button", { name: "Save as paths" }).click();
    await card.getByLabel("To the pickup").fill("CenterCycle");
    await card.getByLabel("Back to score").fill("");
    await page.screenshot({ path: "test-results/save.png", fullPage: true });
    await card.getByRole("button", { name: "Save", exact: true }).click();
    await card.getByText("Saved CenterCycle.").waitFor();
    await expect.poll(() => told.at(-1), { timeout: 10_000 }).toMatch(/The user saved CenterCycle/);
    const before = await file("CenterCycle");

    await card.locator(".v-item").nth(0).click();
    await card.getByRole("button", { name: "Save as paths" }).click();
    await card.getByLabel("To the pickup").fill("centercycle");
    await card.getByLabel("Back to score").fill("");
    await card.getByRole("button", { name: "Save", exact: true }).click();
    await card.getByText("Replace CenterCycle?").waitFor();
    await page.screenshot({ path: "test-results/replace.png", fullPage: true });
    expect(await file("CenterCycle")).toBe(before);
    await card.getByRole("button", { name: "Replace it" }).click();
    await card.getByText("Saved CenterCycle.").waitFor();
    expect(await file("CenterCycle")).not.toBe(before);
    await card.getByRole("button", { name: "Undo" }).click();
    await card.getByText("Undone").waitFor();
    expect(await file("CenterCycle")).toBe(before);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("shows what-ifs side by side, and plays the one picked with who is parked there", async () => {
    const { page, card, told, errors } = await open("compare_what_ifs", { pickup: ["upper middle", "depot"], score: ["upper shot", "lower shot"], what_ifs: [{ name: "Upper bump blocked", blocked: ["upper bump"] }, { name: "Small and light", robot: { length_inches: 27, weight_pounds: 95 } }] });
    expect(await card.locator(".v-item").count()).toBe(0);
    expect(await card.locator(".v-compare thead th").count()).toBe(3);
    await card.getByRole("row", { name: /Upper bump blocked/ }).getByRole("button").first().click();
    await expect.poll(() => told.at(-1), { timeout: 10_000 }).toMatch(/looking at Upper bump blocked, upper middle/);
    expect(await card.locator(".v-why").innerText()).toMatch(/goes by the upper trench, not the upper bump/);
    expect(await card.getByRole("button", { name: "Save as paths" }).count()).toBe(0);
    await page.screenshot({ path: "test-results/what-ifs.png", fullPage: true });
    await card.getByRole("row", { name: /Small and light/ }).getByRole("button").first().click();
    await card.getByRole("radio", { name: "3D" }).click();
    await card.locator(".run-canvas canvas").waitFor();
    expect(errors).toEqual([]);
    await page.close();
  });

  it("plays in 3D, with our robot on the field and up on the bump", async () => {
    const { page, card, errors } = await open("find_cycles", { pickup: ["middle"], score: ["upper shot"] });
    await card.getByRole("button", { name: "Pause" }).click();
    await card.getByRole("radio", { name: "3D" }).click();
    await card.locator(".run-canvas canvas").waitFor();
    const strip = (await card.locator(".strip").boundingBox())!;
    await page.mouse.click(strip.x + strip.width * 0.11, strip.y + strip.height / 2);
    await page.waitForTimeout(3500);
    for (const camera of ["Field", "Top", "Driver", "Follow"]) {
      await card.getByRole("radio", { name: camera }).click();
      await page.waitForTimeout(500);
      await page.screenshot({ path: `test-results/3d-${camera.toLowerCase()}.png`, fullPage: true });
    }
    await card.getByRole("radio", { name: "2D" }).click();
    expect(await card.locator(".run-canvas").isVisible()).toBe(false);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("plays a whole route, and saves its drives", async () => {
    const shot = { at: "any score" };
    const { page, card, told, errors } = await open("find_route", { stops: [shot, { at: "any pickup" }, shot, { at: "any pickup" }, shot], no_repeats: true });
    expect(await card.locator(".v-item").count()).toBe(3);
    await card.getByRole("button", { name: "Pause" }).click();
    const strip = (await card.locator(".strip").boundingBox())!;
    await page.mouse.click(strip.x + 3, strip.y + strip.height / 2);
    expect(await card.locator(".v-doing").innerText()).toBe("Scoring");
    await page.mouse.click(strip.x + strip.width * 0.4, strip.y + strip.height / 2);
    await page.screenshot({ path: "test-results/route.png", fullPage: true });
    await card.getByRole("button", { name: "Save as paths" }).click();
    const names = card.locator(".v-save input");
    expect(await names.count()).toBe(4);
    const suggested = await names.nth(2).inputValue();
    for (const i of [0, 1, 3]) await names.nth(i).fill("");
    await names.nth(2).fill("SecondLap");
    await page.screenshot({ path: "test-results/route-save.png", fullPage: true });
    await card.getByRole("button", { name: "Save", exact: true }).click();
    await card.getByText("Saved SecondLap.").waitFor();
    await expect.poll(() => told.at(-1), { timeout: 10_000 }).toMatch(/The user saved SecondLap/);
    // the third drive, not the first: it starts where the second one ends
    const { waypoints } = JSON.parse(await file("SecondLap")) as { waypoints: { x: number; y: number }[] };
    const [from, to] = suggested.split("To").map((name) => FIELD_SPOTS.find((s) => s.name.replace(" ", "") === name.toLowerCase())!);
    for (const [w, spot] of [[waypoints[0]!, from!], [waypoints.at(-1)!, to!]] as const) expect(Math.hypot(w.x - spot.x, w.y - spot.y)).toBeLessThan(0.001);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("plays partners' autos beside the route, in 2D and 3D, until they are done", async () => {
    const partners = MADE_UP.filter((p) => p.name !== "99901");
    const { page, card, errors } = await open("find_route", { stops: [{ at: "upper shot" }, { at: "middle" }, { at: "upper shot" }], partners });
    await card.locator(".v-item").last().click(); // as if they weren't there: it meets them
    expect(await card.locator(".v-touch").count()).toBeGreaterThan(0);
    await card.getByRole("button", { name: "Pause" }).click();
    const head = card.getByRole("slider");
    expect(await head.getAttribute("aria-valuemax")).toBe("19.50");
    const strip = (await card.locator(".strip").boundingBox())!;
    await page.mouse.click(strip.x + strip.width * (2.25 / 19.5), strip.y + strip.height / 2);
    await page.screenshot({ path: "test-results/partners.png", fullPage: true });
    // both of their colours are on the field
    const has = await card.locator("canvas").first().evaluate((c: HTMLCanvasElement) => {
      const px = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      const near = (r: number, g: number, b: number) => {
        let n = 0;
        for (let i = 0; i < px.length; i += 4) if (Math.abs(px[i]! - r) + Math.abs(px[i + 1]! - g) + Math.abs(px[i + 2]! - b) < 90) n++;
        return n;
      };
      return [near(0xc7, 0x7d, 0xff), near(0x4a, 0xde, 0x80)];
    });
    for (const n of has) expect(n).toBeGreaterThan(200);
    await card.getByRole("radio", { name: "3D" }).click();
    await card.locator(".run-canvas canvas").waitFor();
    await card.getByRole("radio", { name: "Field" }).click();
    await page.waitForTimeout(3000);
    await page.screenshot({ path: "test-results/partners-3d.png", fullPage: true });
    expect(errors).toEqual([]);
    await page.close();
  });

  it("plays each new auto of an alliance among the others, and offers to save only ours", async () => {
    const { page, card, errors } = await open("plan_alliance", { robots: [{ name: "5712", ours: true, new_auto: true }, { name: "99902", new_auto: true, robot: { length_inches: 28 } }], limit_seconds: 12 });
    expect(await card.locator(".v-item").count()).toBe(2);
    expect(await card.locator(".v-item").allTextContents()).toEqual([expect.stringMatching(/5712, \d+ fuel/), expect.stringMatching(/99902, \d+ fuel/)]);
    expect(await card.getByRole("button", { name: "Save as paths" }).count()).toBe(1);
    await card.locator(".v-item").last().click();
    expect(await card.getByRole("button", { name: "Save as paths" }).count()).toBe(0);
    await card.getByRole("button", { name: "Pause" }).click();
    const strip = (await card.locator(".strip").boundingBox())!;
    await page.mouse.click(strip.x + strip.width * 0.3, strip.y + strip.height / 2);
    await page.screenshot({ path: "test-results/alliance.png", fullPage: true });
    expect(errors).toEqual([]);
    await page.close();
  }, 120_000);

  it("plays autos teams already have together, in 2D and 3D, with nothing of ours", async () => {
    const auto = (y: number, to: number) => [[0, -4.7, y, 0.4], [2, 0, y, 0.4], [4, 0, to, 0.4], [20, 0, to, 0.4]];
    const { page, card, errors } = await open("compare_autos", { robots: [{ teams: ["99901"], path: auto(3.4, 0.6), fuel: 30 }, { teams: ["99902"], path: auto(-3.4, 0), fuel: 20 }, { teams: ["99903"], path: [[0, -4.7, 0, 0.4], [20, -6, 0, 0.4]], fuel: 8 }] }, 390);
    await card.getByText("58 fuel").waitFor();
    await card.getByRole("button", { name: "Pause" }).click();
    const strip = (await card.locator(".strip").boundingBox())!;
    await page.mouse.click(strip.x + strip.width * 0.3, strip.y + strip.height / 2);
    await card.getByText("99901 and 99902 collide").waitFor();
    await page.screenshot({ path: "test-results/together.png", fullPage: true });
    expect(await card.getByRole("button", { name: "Save as paths" }).count()).toBe(0);
    await card.getByRole("radio", { name: "3D" }).click();
    await page.waitForTimeout(3000);
    await page.screenshot({ path: "test-results/together-3d.png", fullPage: true });
    expect(errors).toEqual([]);
    await page.close();
  });

  it("shows a saved path, and fits a narrow window", async () => {
    const { page, card, errors } = await open("show_path", { names: ["CenterCycle"] }, 390);
    expect(await card.getByRole("button", { name: "Save as paths" }).count()).toBe(0);
    expect(await card.locator("body").evaluate((b) => b.scrollWidth <= b.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/narrow.png", fullPage: true });
    expect(errors).toEqual([]);
    await page.close();
  });

  it("draws where a team drives, its trips and its shots, on a phone too", async () => {
    // one that goes out by the upper trench and back by the lower one, over and over
    const loop = [[-6, 0], [-4.6, 3.4], [-2, 3.4], [0, 2], [0, -2], [-2, -3.4], [-4.6, -3.4], [-6, -2]];
    const cm = Array.from({ length: 320 }, (_, i) => loop[Math.floor(i / 2) % loop.length]!.map((v) => 100 * v)).flat();
    const event = { kept: 5, results: [], event: "2026fake", changed: "Wed, 30 Dec 2026 03:31:00 GMT", matches: 2, left: [], runs: [], drives: ["qm1", "qm2"].flatMap((match, at) => ["99901", "99902"].map((team) => ({ team, match, alliance: team === "99901" ? "red" : "blue", fuel: { auto: null, teleop: [30, 20, 40] }, at, cm, shots: [[60, 9, 0], [72, 0, 4]] }))) };
    await mkdir(join(temporary, "home", "vision-scout"), { recursive: true });
    await writeFile(join(temporary, "home", "vision-scout", "2026fake.json"), JSON.stringify(event));
    const { page, card, errors } = await open("team_map", { event: "2026fake", teams: [99901, 99902] }, 390);
    const drawn = async () => (await card.locator("canvas").screenshot()).toString("base64");
    await card.getByText("In its own end").waitFor();
    await page.screenshot({ path: "test-results/team-map-time.png" });
    const heat = await drawn();
    await card.getByRole("radio", { name: "Trips" }).click();
    await card.getByRole("button", { name: /out by the upper trench, middle, back by the lower trench/ }).click();
    expect(await drawn()).not.toBe(heat);
    await page.screenshot({ path: "test-results/team-map-trips.png" });
    await card.getByRole("radio", { name: "Shots" }).click();
    await card.getByText("9.0 a match").waitFor();
    await card.getByRole("button", { name: /99902/ }).click();
    expect(await card.locator("main").evaluate((m) => m.scrollWidth <= m.clientWidth)).toBe(true);
    expect(errors).toEqual([]);
    await page.close();
  });
});
