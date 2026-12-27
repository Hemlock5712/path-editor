// Myelin's MCP server: Claude plans with it, and the viewer it serves shows the paths and saves them.
//
// Replacing a path is the user's to say. Claude's own tool has no way to: a taken name makes the server ask the user
// itself, where the app can (elicitation), or else say so. The viewer's tools can, on the user's click: an app that shows
// viewers keeps those from Claude (visibility "app"), and from any other app they are refused.

import { getUiCapability, registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { acceptedContent, inputRequired, inputResponse, McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { analyse } from "../../app/src/compute/analysis.ts";
import { DEFAULT_FIELD, DEFAULT_ROBOT_SETTINGS, DEFAULT_SETTINGS, type NamedPoint, type Project } from "../../app/src/model/project.ts";
import { DEFAULT_VIEW } from "../../app/src/state/editor.ts";
import type { PathSpec } from "../../core/src/index.ts";
import { overBump } from "../../app/src/plan/words.ts";
import { bestPerPickup, drive, findAuto, findCycles, findRoutes, inputFor, type Cycle, type Leg, type Route, type RouteStop } from "../../app/src/plan/cycles.ts";
import { looksLikeProject, openFolder, savePaths, undoSave, type NewPath, type OpenProject, type Undo } from "./project.ts";
import { robotFrom, robotInWords, type RobotAnswers } from "../../app/src/plan/robot.ts";
import { findGearing, GEARING_ASSUMES, SAME_SECONDS, gearName, gearsOf, verdict } from "../../app/src/plan/gearing.ts";
import { MODULE_IDS, moduleById } from "../../app/src/plan/modules.ts";
import { MOTOR_NAMES } from "../../app/src/model/motors.ts";
import { pickSpots, type Spot } from "../../app/src/plan/spots.ts";
import { curveOf, cycleItem, gearItem, pointsOf, tripsOf, routeItem, whatIfItems, runOf, title } from "../../app/src/plan/items.ts";
import { casesOf, changesIn, compare, type Column, type Job } from "../../app/src/plan/compare.ts";
import { gapsOf, ridgeClearance } from "../../app/src/plan/field.ts";
import { blockable, MOST_WHAT_IFS, readWhatIfs } from "../../app/src/plan/whatIf.ts";
import { MOST_RATIOS, spotsOn, tickedSpots, DEFAULT_BOARD, type PageState } from "../../app/src/plan/board.ts";
import { Link } from "./link.ts";
import { Store } from "./store.ts";
import { pack, unpack, type Lent, type SaveAnswer, type Taken, type ViewData, type ViewItem } from "../../app/src/plan/wire.ts";

const VIEWER = "ui://myelin/viewer.html";
/** The 3D view's robot: read by the viewer when it first shows 3D. */
const ROBOT_MODEL = "myelin://robots/2026";
/** Its size with bumpers, metres. */
const ROBOT_MODEL_METERS = 0.8575;
const VERSION = "0.1.0";
/** Shown side by side in the viewer. */
const MOST_SHOWN = 5;
/** Routes are long, so fewer. */
const MOST_ROUTES = 3;
/** Undos and questions kept in memory. */
const MOST_KEPT = 40;

const INSTRUCTIONS = `Myelin plans the paths an FRC swerve robot drives, for any team. Use it for any question about how fast a robot can cycle, drive between places on the field, or which cycle or path is best ("what's our fastest cycle from the middle?"). It works these out: don't search the robot code or logs for them, or estimate them by hand.
- Every time comes from the planner on this field and robot. Quote those numbers; don't make up others.
- With a robot project, call open_project first. Without one, ask the user for the robot's size with bumpers, weight and drive gear ratio (they can skip any) and call describe_robot.
- The user may have Myelin's Plan page open beside you: what you plan shows there, and what they set there (robot, spots, times) is what the tools plan with. see_plan_page says what they have.
- Pickup and scoring times are the team's own: ask, or say what you assumed.
- One pickup and back is find_cycles. More stops than that, such as an auto or several cycles in a row, is find_route: it picks the quickest spot at each stop. Myelin plans paths between places; it doesn't count game pieces.
- Any other question about the robot, the field or being in the way is compare_what_ifs: turn it into what-ifs and it runs them side by side and says what changed and why. For example, robot types are what-ifs with different sizes, weights and gearing; a choke point or defense is a robot parked in a gap; a height limit is a taller robot. look_at_field names the gaps, how wide, high and bumpy they are. Try your own what-ifs too: look at what came out, change one thing, and run it again.
- Myelin can't do moving defenders, pushing or collisions, or game pieces: say so rather than guess.
- Which gear ratio or swerve module gearing is best, top speed, cruise speed and acceleration are compare_gearing. Ask which module they have, or are choosing between, and their drive motors.
- All of these show the user the field with the paths on it, playing. Don't describe the drawing; give the answer and what it assumes.
- Save only when the user asks. save_paths never replaces a path: if a name is taken the user is asked, so don't work round it with file edits.`;

const text = (t: string, isError = false): CallToolResult => ({ content: [{ type: "text", text: t }], ...(isError ? { isError } : {}) });
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const s2 = (n: number) => n.toFixed(2);

/** A cycle or route as it is kept: what saving it needs. */
interface Kept {
  /** Its paths in the order driven, each once. */
  readonly paths: readonly PathSpec[];
  /** The project it was planned for, and so is saved in; null with none open. */
  readonly root: string | null;
}

/** A robot in a few answers, as the tools take it. */
const robotShape = {
  length_inches: z.number().min(10).max(60).optional().describe("Front to back, with bumpers"),
  width_inches: z.number().min(10).max(60).optional().describe("Side to side, with bumpers. Left out: the same as the length"),
  height_inches: z.number().min(5).max(80).optional().describe("At its tallest while driving: under 22.25 fits the trench"),
  weight_pounds: z.number().min(20).max(250).optional().describe("With battery and bumpers"),
  drive_gear_ratio: z.number().min(2).max(20).optional().describe("Motor turns per wheel turn, such as 6.75"),
  wheel_diameter_inches: z.number().min(2).max(8).optional(),
  stator_current_amps: z.number().min(20).max(400).optional().describe("The drive motors' stator current limit"),
  drive_motor: z.enum(MOTOR_NAMES).optional().describe("Four of these drive it"),
};
const answersIn = (a: z.infer<z.ZodObject<typeof robotShape>>): RobotAnswers =>
  Object.fromEntries(
    Object.entries({
      lengthInches: a.length_inches,
      widthInches: a.width_inches,
      heightInches: a.height_inches,
      weightPounds: a.weight_pounds,
      driveGearRatio: a.drive_gear_ratio,
      wheelDiameterInches: a.wheel_diameter_inches,
      statorCurrentAmps: a.stator_current_amps,
      motor: a.drive_motor,
    }).filter(([, v]) => v !== undefined),
  );

export interface ServerOptions {
  /** The viewer's page. */
  readonly viewer: string;
  /** The robot model the 3D view shows (app/src/run3d/pack.ts). */
  readonly robotModel: Uint8Array;
  /** The folder to start in, if it is a project. */
  readonly folder?: string | null;
  /** The Plan page's port on this computer; 0 for no page. */
  readonly port?: number;
}

export function createServer({ viewer, robotModel, folder = null, port = 0 }: ServerOptions): McpServer {
  const server = new McpServer({ name: "myelin", title: "Myelin", version: VERSION }, { instructions: INSTRUCTIONS });

  let open: OpenProject | null = null;
  let answers: RobotAnswers = {};
  const store = new Store();
  const link = new Link(store, port);
  link.start();
  /** What the Plan page has, as of the last `current()`; null with none connected. */
  let page: PageState | null = null;
  /** The robot and field are the page's: always, but for when Claude has another project open. */
  let pagesProject = false;
  const undos = new Map<string, Undo>();
  /** What the user was shown when asked about replacing, so a yes is only for that. */
  const asked = new Map<string, string>();
  const keep = <T>(map: Map<string, T>, id: string, value: T) => {
    map.set(id, value);
    if (map.size > MOST_KEPT) map.delete(map.keys().next().value!);
    return id;
  };

  const board = () => page?.board ?? DEFAULT_BOARD;
  const spots = (p: Project) => spotsOn(board(), p.namedPoints);

  /** The project as the Plan page has it, or as it is on disk now, with the user's answers over its robot. */
  async function current(): Promise<Project> {
    if (open) open = await openFolder(open.files.root);
    else if (folder && looksLikeProject(folder)) open = await openFolder(folder);
    page = await link.page();
    if (page) answers = page.board.answers;
    pagesProject = page !== null && (!open || open.files.label === page.project!.label);
    if (pagesProject) {
      const { robot, field, namedPoints, settings } = page!.project!;
      return { paths: open?.loaded.project.paths ?? [], field, namedPoints, settings, robot: robotFrom(answers, robot) };
    }
    const p = open?.loaded.project ?? { paths: [], namedPoints: [], field: DEFAULT_FIELD, robot: DEFAULT_ROBOT_SETTINGS, settings: DEFAULT_SETTINGS };
    return { ...p, robot: robotFrom(answers, p.robot) };
  }

  const robotLine = (p: Project) => {
    const from = pagesProject ? `from the Plan page${page!.project!.label ? `, ${page!.project!.label}` : ""}` : open?.loaded.hadRobot ? `from ${open.files.label}'s robot.json` : "the editor's default robot";
    const changed = Object.values(answers).some((v) => v !== undefined) ? ", with the user's answers in" : "";
    return `Robot (${from}${changed}): ${robotInWords(p.robot)}${answers.heightInches === undefined ? "" : `, ${answers.heightInches} in tall`}.`;
  };

  const viewData = (project: Project, heading: string, items: readonly ViewItem[], points: readonly NamedPoint[]): ViewData => ({
    heading,
    items,
    project: { field: project.field, robot: project.robot, settings: project.settings, namedPoints: points },
    ourRobot: Math.max(Math.abs(project.robot.bumperLengthMeters - ROBOT_MODEL_METERS), Math.abs(project.robot.bumperWidthMeters - ROBOT_MODEL_METERS)) < 0.03,
    view: { ...DEFAULT_VIEW, alliance: (pagesProject ? page!.project!.alliance : open?.loaded.view.alliance) ?? "blue" },
    folder: open && { name: open.files.label, paths: open.loaded.project.paths.map((p) => p.name) },
    withPage: page !== null,
    ...(open && !pagesProject ? { lent: lend(open) } : {}),
  });
  const lend = ({ files, loaded: { project: p } }: OpenProject): Lent => ({ label: files.label, field: p.field, robot: p.robot, settings: p.settings, namedPoints: p.namedPoints });

  const setupFor = (p: Project) => ({
    robot: p.robot,
    field: p.field,
    defaults: p.settings.pathDefaults,
    sim: p.settings.simPreview,
    heightMeters: answers.heightInches === undefined ? undefined : answers.heightInches * 0.0254,
  });

  /** What to know about times that cross the hub line. */
  const crossingNotes = (legs: readonly Leg[]) => [
    ...(answers.heightInches === undefined && legs.some((l) => l.crosses === "trench") ? ["The trench needs a robot under 22.25 in tall: ask how tall theirs is."] : []),
    ...(legs.some((l) => l.crosses === "bump")
      ? ["Times are the simulated robot's, over the bumps: each bump speed is the quickest that kept it within 5 cm of the path. How springy the robot is there is a guess, not measured on theirs."]
      : []),
  ];

  /**
   * A tool result that a viewer opens on, and a plain answer where there are none. The view's id is in the words: Claude
   * Code gives Claude only structuredContent when there is any, so with the id there it never saw the answer.
   */
  const shown = async (data: ViewData, words: string): Promise<CallToolResult> => {
    const view = await store.put(`view-${randomUUID()}`, pack(data));
    await store.tidy();
    await link.show(view);
    return text(`${words}\n(Shown to the user in ${view}.${page ? " It is on their Plan page in Myelin too." : ""})`);
  };

  // ------------------------------------------------------------------------------ the robot and the project

  server.registerTool(
    "open_project",
    {
      title: "Open a project",
      description: "Opens a robot project folder (the one with build.gradle), or any folder to keep planned paths in. Gives its robot, paths and the spots cycles can use. Reads only.",
      inputSchema: z.object({ folder: z.string().describe("Full path of the folder") }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ folder: asked }) => {
      try {
        open = await openFolder(asked);
        answers = {};
        await link.change(() => ({ answers }));
      } catch (e) {
        return text(why(e), true);
      }
      const p = await current();
      return text(
        [
          `Opened ${open.files.root}.`,
          robotLine(p),
          p.paths.length > 0 ? `Paths: ${p.paths.map((q) => q.name).join(", ")}.` : "It has no paths yet.",
          spotsLine(p),
          ...(open.loaded.problems.length > 0 ? [`Could not read: ${open.loaded.problems.join("; ")}. Nothing can be saved until these are fixed.`] : []),
        ].join("\n"),
      );
    },
  );

  const spotsLine = (p: Project) => {
    const all = spots(p);
    const names = (kind: Spot["kind"]) => all.filter((s) => s.kind === kind).map((s) => `"${s.name}"`).join(", ");
    return `Spots to score from: ${names("score")}. To pick up at: ${names("pickup")}.${names("point") ? ` The project's own points: ${names("point")}.` : ""}`;
  };

  server.registerTool(
    "describe_robot",
    {
      title: "Describe the robot",
      description: "Sets the robot to plan with from a few answers, for a team without a robot project or to try a change. Leave out what the user didn't say. Only for this conversation: no file changes.",
      inputSchema: z.object(robotShape),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (a) => {
      await current();
      answers = { ...answers, ...answersIn(a) };
      try {
        await link.change(() => ({ answers }));
        const p = await current();
        return text(`${robotLine(p)}\n${spotsLine(p)}`);
      } catch (e) {
        return text(why(e), true);
      }
    },
  );

  server.registerTool(
    "see_plan_page",
    {
      title: "See the Plan page",
      description: "What the user has on the Plan page of Myelin: their robot, the spots they use or moved, their times, and the plan they are looking at. Call it when they talk about the page, or say they changed something there. The planning tools use all of it by themselves.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const p = await current();
      if (!page) return text("No Plan page is connected. In Myelin (https://paths.frc5712.com) the user opens Plan, then Connect to Claude, on this computer.");
      const b = page.board;
      const on = tickedSpots(b, p.namedPoints);
      const where = (s: Spot) => `"${s.name}"${b.moved[s.name] ? ` (moved to ${s2(s.x)}, ${s2(s.y)} m, facing ${((s.heading * 180) / Math.PI).toFixed(0)} degrees)` : ""}`;
      return text(
        [
          robotLine(p),
          `Scores from: ${on.score.map(where).join(", ") || "nowhere"}. Picks up at: ${on.pickup.map(where).join(", ") || "nowhere"}.`,
          `${b.pickupSeconds} s to pick up, ${b.scoreSeconds} s to score. An auto has ${b.limitSeconds} s${b.once ? " and goes to no pickup twice" : ""}.`,
          ...(b.whatIfs.length > 0 ? [`What-ifs set up there: ${b.whatIfs.map((w) => `"${w.name}" (${changesIn(w).join(", ") || "nothing changed"})`).join("; ")}.`] : []),
          page.looking ? `On show: ${page.looking}.` : "Nothing is planned there yet.",
        ].join("\n"),
      );
    },
  );

  server.registerTool(
    "look_at_field",
    {
      title: "Look at the field",
      description: "What is on the field: every spot with where it is, what stands in the way, and every narrow gap (choke point) with its width, any height limit, any bump, and whether this robot fits. compare_what_ifs parks a robot in a gap by its name. Quick; shows the user nothing.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const p = await current();
      const r = p.robot;
      const narrow = Math.min(r.bumperLengthMeters, r.bumperWidthMeters);
      const inches = (m: number) => (m / 0.0254).toFixed(1);
      const gaps = blockable(p.field).map((g) => {
        const spare = g.widthMeters - narrow;
        const tall = g.roof && answers.heightInches !== undefined && answers.heightInches * 0.0254 >= g.roof.heightMeters;
        return `- "${g.name}": ${inches(g.widthMeters)} in wide between ${g.between.join(" and ")}, middle at ${s2(g.x)}, ${s2(g.y)}. ${spare <= 0 ? "This robot is too wide for it." : `This robot has ${inches(spare)} in to spare.`}${g.roof ? ` Only for robots under ${(g.roof.heightMeters / 0.0254).toFixed(2)} in tall${tall ? ": this one is too tall" : answers.heightInches === undefined ? "; this robot's height isn't given" : ": this one fits"}.` : ""}${g.bump ? ` A bump ${inches(g.bump.heightMeters)} in high: the middle of the frame needs ${inches(ridgeClearance(g.bump, r.config.moduleRadiusMeters / Math.SQRT2, r.config.wheelRadiusMeters))} in under it to roll over without touching.` : ""}`;
      });
      return text(
        [
          `Field: ${s2(p.field.lengthMeters)} x ${s2(p.field.widthMeters)} m, measured from its centre, blue's wall at +x. Paths are drawn for blue; red's side is the same turned round.`,
          `Spots: ${spots(p).map((s) => `"${s.name}" (${s.kind === "point" ? "their own point" : s.kind}) at ${s2(s.x)}, ${s2(s.y)}, facing ${((s.heading * 180) / Math.PI).toFixed(0)} degrees`).join("; ")}.`,
          `In the way: ${p.field.obstacles.map((o) => o.name).join("; ") || "nothing"}.`,
          `Gaps on blue's side (${gapsOf(p.field, 3).length - gaps.length} more on red's):`,
          ...gaps,
          robotLine(p),
        ].join("\n"),
      );
    },
  );

  // ------------------------------------------------------------------------------ planning, with a viewer

  registerAppResource(server, "Myelin viewer", VIEWER, { mimeType: RESOURCE_MIME_TYPE }, async () => ({
    contents: [{ uri: VIEWER, mimeType: RESOURCE_MIME_TYPE, text: viewer, _meta: { ui: { prefersBorder: false } } }],
  }));

  server.registerResource("5712's 2026 robot", ROBOT_MODEL, { description: "For Myelin's viewer only.", mimeType: "application/octet-stream" }, async () => ({
    contents: [{ uri: ROBOT_MODEL, mimeType: "application/octet-stream", blob: Buffer.from(robotModel).toString("base64") }],
  }));

  const spot = z.union([z.string(), z.object({ name: z.string(), x: z.number(), y: z.number(), headingDegrees: z.number() })]);
  const spotList = (what: string) =>
    z
      .array(spot)
      .min(1)
      .max(12)
      .optional()
      .describe(`${what} Names of spots, or poses: metres from the field's centre with blue's wall at +x, and degrees. Paths are for the blue alliance; the robot turns them for red.`);

  registerAppTool(
    server,
    "find_cycles",
    {
      title: "Find the fastest cycle",
      description:
        "Answers \"what's our fastest cycle?\" and \"how long is a cycle from the middle?\". Plans every score-to-pickup-and-back cycle between the given spots with Myelin's planner, drives each in simulation with the robot's own follower (choosing how fast to take a bump), ranks them by that, and shows the best on the field in a viewer that plays them in 2D and 3D. Takes about ten seconds for the whole field.",
      inputSchema: z.object({
        pickup: spotList("Where to pick up. Left out: those on the Plan page if one is open, or every pickup on the field. The middle is \"upper middle\", \"middle\" and \"lower middle\"."),
        score: spotList("Where to score from. Left out: those on the Plan page if one is open, or every scoring spot."),
        pickup_seconds: z.number().min(0).max(30).optional().describe("Time stopped to pick up. Left out: the Plan page's, or 1"),
        score_seconds: z.number().min(0).max(30).optional().describe("Time stopped to score. Left out: the Plan page's, or 1.5"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: VIEWER } },
    },
    async (a) => {
      try {
        const project = await current();
        const known = spots(project);
        const ticked = tickedSpots(board(), project.namedPoints);
        const stops = { pickup: a.pickup_seconds ?? board().pickupSeconds, score: a.score_seconds ?? board().scoreSeconds };
        if (page) await link.change(() => ({ question: "cycle", pickupSeconds: stops.pickup, scoreSeconds: stops.score }));
        await link.busy("Finding the fastest cycle");
        const found = findCycles(a.score ? pickSpots(a.score, known) : ticked.score, a.pickup ? pickSpots(a.pickup, known) : ticked.pickup, setupFor(project));
        if (found.cycles.length === 0) throw new Error(`No cycle works. ${found.failed.join(". ")}.`);

        const best = bestPerPickup(found.cycles).slice(0, MOST_SHOWN);
        const root = open?.files.root ?? null;
        const ids = new Map(await Promise.all(best.map(async (c) => [c, await store.put(`cycle-${randomUUID()}`, pack({ paths: [c.out.spec, c.back.spec], root } satisfies Kept))] as const)));
        const total = (c: Cycle) => c.driveSeconds + stops.pickup + stops.score;
        const items = best.map((c) => cycleItem(ids.get(c)!, c, stops, `${s2(total(c))} s`));
        const points = pointsOf(best.flatMap((c) => [c.score, c.pickup]));

        const rows = found.cycles.map((c, i) => {
          const gap = Math.min(c.out.analysis.minClearanceMeters, c.back.analysis.minClearanceMeters);
          return `${i + 1}. ${title(c)}: ${s2(c.driveSeconds)} s driving, ${s2(total(c))} s a cycle, ${(gap * 100).toFixed(0)} cm at the closest${crossed(c)}${ids.has(c) ? ` [${ids.get(c)}]` : ""}`;
        });
        return await shown(
          viewData(project, "Fastest cycles", items, points),
          [
            `Cycles, fastest first (the ids in brackets are in the viewer, and save_paths takes them):`,
            ...rows,
            ...(found.failed.length > 0 ? [`Left out: ${found.failed.join("; ")}.`] : []),
            robotLine(project),
            `Assumes ${stops.pickup} s stopped to pick up and ${stops.score} s to score, starting and ending each drive at rest, and nobody in the way.`,
            ...crossingNotes(found.cycles.flatMap((c) => [c.out, c.back])),
          ].join("\n"),
        );
      } catch (e) {
        await link.busy(null);
        return text(why(e), true);
      }
    },
  );

  registerAppTool(
    server,
    "find_route",
    {
      title: "Find the fastest route",
      description:
        "Answers \"what's our fastest auto?\", \"how long do three cycles in a row take?\" and \"what's the quickest way through these points?\". For the best auto in the time there is, leave the stops out: it finds the most pickups that fit. Or give the stops in order, the start first; where a stop has several spots, it picks the ones that make the whole route quickest. Plans and simulates each drive as find_cycles does, gives the best route from each place it can start, and shows them on the field in the viewer. Stops fully at each stop. Takes about ten seconds with every spot allowed.",
      inputSchema: z.object({
        stops: z
          .array(
            z.object({
              at: z
                .union([z.enum(["any score", "any pickup"]), spot, z.array(spot).min(1).max(12)])
                .describe("\"any score\", \"any pickup\", one spot, or a list to pick the quickest from. Spots are names, or poses as in find_cycles."),
              seconds: z.number().min(0).max(30).optional().describe("Time stopped there. Left out: the Plan page's times, or 1 s at a pickup and 1.5 s at a scoring spot; 0 s at any other point"),
            }),
          )
          .min(2)
          .max(24)
          .optional()
          .describe("In order. The first is where the robot starts; its seconds count, for shooting before it drives off."),
        no_repeats: z.boolean().optional().describe("Go to no pickup or other point twice, so with several allowed it also finds the best order. Scoring spots may repeat."),
        limit_seconds: z.number().min(1).max(180).optional().describe("Time there is, such as the length of auto: says whether it fits, or how far it gets. With no stops and left out: the Plan page's, or 20"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: VIEWER } },
    },
    async (a) => {
      try {
        const project = await current();
        const known = spots(project);
        const b = board();
        const once = a.no_repeats ?? b.once;
        const limit = a.limit_seconds ?? (a.stops ? undefined : b.limitSeconds);
        const stopped = { score: b.scoreSeconds, pickup: b.pickupSeconds, point: 0 };
        const stops = a.stops?.map(({ at, seconds }): RouteStop => {
          const places = at === "any score" || at === "any pickup" ? known.filter((s) => s.kind === (at === "any score" ? "score" : "pickup")) : pickSpots(Array.isArray(at) ? at : [at], known);
          return places.map((s) => ({ spot: s, seconds: seconds ?? stopped[s.kind] }));
        });
        if (page) await link.change(() => ({ question: "auto", once, ...(limit === undefined ? {} : { limitSeconds: limit }) }));
        await link.busy("Finding the fastest route");
        const ticked = tickedSpots(b, project.namedPoints);
        const found = stops ? findRoutes(stops, setupFor(project), once) : findAuto(ticked.score, ticked.pickup, stopped, limit!, setupFor(project), once);
        const best = found.routes.slice(0, MOST_ROUTES);
        if (best.length === 0) throw new Error(`No route works. ${found.failed.join(". ")}${found.failed.length > 0 ? "." : ""}`);
        const root = open?.files.root ?? null;
        const ids = await Promise.all(best.map((r) => store.put(`route-${randomUUID()}`, pack({ paths: [...new Set(r.legs)].map((l) => l.spec), root } satisfies Kept))));
        const rows = best.flatMap((r, i) => [
          `${i + 1}. ${r.stops.map((s) => s.spot.name).join(" > ")}: ${s2(r.driveSeconds)} s driving, ${s2(r.seconds)} s in all [${ids[i]}]`,
          `   Drives: ${r.legs.map((l) => `${s2(l.run.arriveSeconds)} s${l.crosses ? ` (${l.crosses}${l.bumpLimit === null ? "" : `, held to ${l.bumpLimit} m/s`})` : ""}`).join(", ")}.${limit === undefined ? "" : ` ${within(r, limit)}`}`,
        ]);
        return await shown(
          viewData(project, "Fastest routes", best.map((r, i) => routeItem(ids[i]!, r)), pointsOf(best.flatMap((r) => r.stops.map((s) => s.spot)))),
          [
            "The fastest route from each start, fastest first (the ids in brackets are in the viewer, and save_paths takes them):",
            ...rows,
            ...(found.failed.length > 0 ? [`Left out: ${[...new Set(found.failed)].join("; ")}.`] : []),
            robotLine(project),
            `Assumes these stops: ${[...new Set(best.flatMap((r) => r.stops.map((s) => `${s.seconds} s at ${s.spot.name}`)))].join(", ")}. Every drive starts and ends at rest, and nobody is in the way.`,
            ...crossingNotes(best.flatMap((r) => r.legs)),
          ].join("\n"),
        );
      } catch (e) {
        await link.busy(null);
        return text(why(e), true);
      }
    },
  );

  registerAppTool(
    server,
    "compare_gearing",
    {
      title: "Compare gearing",
      description:
        "Answers \"what gearing should we run?\" and \"which MK4i ratio is best for us?\". Finds the fastest route that goes to every pickup once (or the best auto), then drives it in simulation with every drive ratio the team's swerve module is sold with, or with ratios given, on a full and a tired battery. For each: the time, the top speed reached, how long it cruises there, and the acceleration. The ratios are the sellers' own tables. Call it once per module to compare modules. Takes up to half a minute.",
      inputSchema: z.object({
        module: z.enum(MODULE_IDS).optional().describe("The swerve module. Left out, with no ratios: the Plan page's, or the MK4i: ask rather than guess. For a module that isn't here, ask for its ratios"),
        ratios: z.array(z.number().min(2).max(20)).min(1).max(MOST_RATIOS).optional().describe("Drive ratios to compare instead of a module's, on the robot's own wheels"),
        on: z.enum(["pickups", "auto"]).optional().describe("What to drive with each: one trip to every pickup, or the best auto. Left out: the Plan page's, or every pickup"),
        pickup: spotList("Where to pick up: only the ones the team will use, since a short run hides what gearing does. Left out: as in find_cycles."),
        score: spotList("Where it may score from. Left out: as in find_cycles."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: VIEWER } },
    },
    async (a) => {
      try {
        const project = await current();
        const known = spots(project);
        const b = board();
        const on = a.on ?? b.gearOn;
        const choice = a.module ?? (a.ratios ? "own" : b.module);
        const ratios = a.ratios ?? b.ratios;
        const theirs = pagesProject ? (page!.project!.label ? page!.project!.robot : null) : open?.loaded.hadRobot ? open.loaded.project.robot : null;
        const gears = gearsOf(choice, ratios, project.robot, theirs);
        if (page) await link.change(() => ({ question: "gearing", module: choice, ratios, gearOn: on }));
        await link.busy("Comparing the gearing");
        const ticked = tickedSpots(b, project.namedPoints);
        const seconds = { score: b.scoreSeconds, pickup: b.pickupSeconds };
        const found = findGearing({ gears, on, score: a.score ? pickSpots(a.score, known) : ticked.score, pickup: a.pickup ? pickSpots(a.pickup, known) : ticked.pickup, seconds, limit: b.limitSeconds, once: b.once }, setupFor(project));
        const [best] = found.gears;
        if (!best) throw new Error(`Nothing to compare them on. ${found.failed.join(". ")}.`);
        const run = (r: typeof best.full) => `${s2(r.seconds)} s (${s2(r.driveSeconds)} s driving), reaches ${r.topSpeed.toFixed(1)} m/s, ${s2(r.cruiseSeconds)} s at top speed, ${r.acceleration.most.toFixed(1)} m/s2 up to ${r.acceleration.upTo.toFixed(1)} m/s`;
        const module = moduleById(choice);
        const items = found.gears.map((g, i) => gearItem(`gear-${i}`, g, on));
        return await shown(
          viewData(project, "Fastest gearing", items, pointsOf(best.route.stops.map((s) => s.spot))),
          [
            verdict(found.gears, tripsOf(items[0]!)),
            `Each drives ${best.route.stops.map((s) => s.spot.name).join(" > ")}, quickest on a full battery first:`,
            ...found.gears.map((g, i) => `${i + 1}. ${gearName(g)} on ${Number(g.wheelInches.toFixed(2))} in wheels, planned to at most ${g.allowed.toFixed(1)} m/s. Full: ${run(g.full)}. Tired: ${run(g.tired)}.`),
            ...(found.failed.length > 0 ? [`Left out: ${found.failed.join("; ")}.`] : []),
            ...(module ? [`${module.name}'s ratios are from ${module.source}.`] : []),
            robotLine(project),
            `The robot's own ratio isn't used: each of these is put in its place. Assumes ${seconds.pickup} s stopped to pick up and ${seconds.score} s to score, and nobody in the way. "At top speed" is within 5 % of the most the gearing allows. Below the speed after "up to" the tyres are the limit, past it the motors. ${GEARING_ASSUMES}`,
            ...crossingNotes(found.gears.flatMap((g) => g.route.legs)),
          ].join("\n"),
        );
      } catch (e) {
        await link.busy(null);
        return text(why(e), true);
      }
    },
  );

  registerAppTool(
    server,
    "compare_what_ifs",
    {
      title: "Compare what-ifs",
      description:
        `Tries any changes to the robot, the field or the job side by side, and says what each changes and why: "a small light robot or a big heavy one?", "what if someone parks on the upper bump?", "what if we're too tall for the trench?", "what does a slower intake cost us?". Give up to ${MOST_WHAT_IFS} what-ifs, each with only what differs from the user's robot as it is, which goes first. Each has its own robot, so nothing else changes. Every one is planned and driven in simulation on the same trips, may use the best paths the others found, and shows on a table where the user can play each. For ways to be blocked, use look_at_field's gap names. Takes a few seconds for each what-if, up to a minute in all.`,
      inputSchema: z.object({
        what_ifs: z
          .array(
            z.object({
              name: z.string().min(1).max(60).describe("Short and plain, such as \"Upper bump blocked\": the user sees it"),
              robot: z.object(robotShape).optional().describe("Only what differs from the user's robot"),
              tired_battery: z.boolean().optional().describe("On a battery that sags"),
              blocked: z.array(z.union([z.string(), z.object({ x: z.number(), y: z.number() })])).max(8).optional().describe("Where another robot, the user's size, is parked and doesn't move: a gap's or spot's name, or a place in metres"),
              pickup: z.array(z.string()).min(1).max(12).optional().describe("Picks up only at these spots, by name"),
              score: z.array(z.string()).min(1).max(12).optional().describe("Scores only from these spots, by name"),
              pickup_seconds: z.number().min(0).max(30).optional(),
              score_seconds: z.number().min(0).max(30).optional(),
              max_speed: z.number().min(0.1).max(20).optional().describe("Never planned faster than this, m/s"),
              max_acceleration: z.number().min(0.1).max(50).optional().describe("Never planned harder than this, m/s2"),
            }),
          )
          .min(1)
          .max(MOST_WHAT_IFS),
        on: z.enum(["pickups", "auto"]).optional().describe("What each drives: the quickest trip to every pickup and back, or the best auto in the time. Left out: the Plan page's, or every pickup. Not used with stops"),
        stops: z.array(z.union([z.enum(["any score", "any pickup"]), z.string()])).min(2).max(24).optional().describe("Or a route to drive with each: spots by name in order, the start first"),
        limit_seconds: z.number().min(1).max(180).optional().describe("The time an auto has. Left out: the Plan page's, or 20"),
        with_current: z.boolean().optional().describe("False leaves the robot as it is out, and the first what-if is what the rest are measured against. For a team with no robot yet"),
        pickup: spotList("The pickups for all of them. Left out: as in find_cycles."),
        score: spotList("The scoring spots for all of them. Left out: as in find_cycles."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: VIEWER } },
    },
    async (a) => {
      try {
        const project = await current();
        const known = spots(project);
        const b = board();
        const whatIfs = readWhatIfs(
          a.what_ifs.map((w) => ({
            name: w.name, robot: answersIn(w.robot ?? {}), tired: w.tired_battery, blocked: w.blocked, pickup: w.pickup, score: w.score,
            pickupSeconds: w.pickup_seconds, scoreSeconds: w.score_seconds, maxMetersPerSecond: w.max_speed, maxMetersPerSecondSquared: w.max_acceleration,
          })),
        );
        const withCurrent = a.with_current ?? true;
        const on = a.on ?? b.compareOn;
        const limit = a.limit_seconds ?? b.limitSeconds;
        const ticked = tickedSpots(b, project.namedPoints);
        const seconds = { score: b.scoreSeconds, pickup: b.pickupSeconds };
        const cases = casesOf(whatIfs, withCurrent, setupFor(project), { all: known, score: a.score ? pickSpots(a.score, known) : ticked.score, pickup: a.pickup ? pickSpots(a.pickup, known) : ticked.pickup }, seconds);
        const job: Job = a.stops
          ? { kind: "stops", once: false, stops: a.stops.map((at): RouteStop => (at === "any score" || at === "any pickup" ? known.filter((s) => s.kind === (at === "any score" ? "score" : "pickup")) : pickSpots([at], known)).map((s) => ({ spot: s, seconds: { ...seconds, point: 0 }[s.kind] }))) }
          : on === "auto" ? { kind: "auto", limit, once: b.once } : { kind: "pickups" };
        if (page) await link.change(() => ({ question: "whatif", whatIfs, withCurrent, compareOn: on, limitSeconds: limit }));
        await link.busy(`Comparing ${whatIfs.length} ${whatIfs.length === 1 ? "what-if" : "what-ifs"}`);
        const made = compare(cases, job);
        const { columns, rows, findings } = made.comparison;
        if (made.played.length === 0) throw new Error(`None of them can do it. ${made.failed.join(". ")}.`);
        const about = (c: Column) => `${c.name}${c.changes.length > 0 ? ` (${c.changes.join(", ")})` : ""}: planned to at most ${c.allowed.toFixed(1)} m/s, ${c.acceleration.most.toFixed(1)} m/s2 up to ${c.acceleration.upTo.toFixed(1)} m/s`;
        const routes = made.played.map((p) => p.route);
        return await shown(
          {
            ...viewData(project, "What if", whatIfItems(made), pointsOf(routes.flatMap((r) => r.stops.map((s) => s.spot)))),
            comparison: made.comparison,
            // the page has no place for these, so it can't find the same again
            withPage: page !== null && !a.stops && !a.pickup && !a.score,
          },
          [
            ...findings,
            "",
            ...columns.map((c, i) => `${i + 1}. ${about(c)}${c.cutOff > 0 ? `. Can't do ${c.cutOff} of them` : c.total === null ? "" : `. ${s2(c.total)} s in all`}.`),
            job.kind === "pickups" ? "Seconds for the quickest trip to each pickup and back, stops included, in the order above:" : "Seconds in all, stops included, in the order above:",
            ...rows.map((r) => `- ${r.label}: ${r.cells.map((c) => (c === null ? "not used" : c.seconds === null ? "no way" : `${s2(c.seconds)}${job.kind === "auto" ? ` with ${c.pickups} pickups` : ""}${c.why.length > 0 ? ` (${c.why.join("; ")})` : ""}`)).join(" | ")}`),
            ...(made.failed.length > 0 ? [`Left out: ${made.failed.join("; ")}.`] : []),
            robotLine(project),
            `Assumes ${seconds.pickup} s stopped to pick up and ${seconds.score} s to score where a what-if doesn't say. A parked robot never moves, and nobody else is in the way. Differences of ${SAME_SECONDS} s a trip or less mean nothing. To save a path, find it with find_cycles or find_route.`,
            ...crossingNotes(routes.flatMap((r) => r.legs)),
          ].join("\n"),
        );
      } catch (e) {
        await link.busy(null);
        return text(why(e), true);
      }
    },
  );

  registerAppTool(
    server,
    "show_path",
    {
      title: "Show a path",
      description: "Shows paths already in the open project on the field, driven in simulation, in a viewer that plays them in 2D and 3D.",
      inputSchema: z.object({ names: z.array(z.string()).min(1).max(MOST_SHOWN) }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: VIEWER } },
    },
    async ({ names }) => {
      try {
        const project = await current();
        if (!open) return text("No project is open. Call open_project with its folder first.", true);
        const lines: string[] = [];
        const items = names.map((name): ViewItem => {
          const path = project.paths.find((p) => p.name.toLowerCase() === name.toLowerCase());
          if (!path) throw new Error(`There is no path called "${name}". There are: ${project.paths.map((p) => p.name).join(", ") || "none"}.`);
          const analysis = analyse(inputFor(path.spec, project));
          if (!analysis.ok) throw new Error(`"${path.name}" can't be planned: ${analysis.error}`);
          const problems = analysis.checks.filter((c) => c.severity !== "info").map((c) => c.message);
          const run = drive(path.spec, { robot: project.robot, field: project.field, sim: project.settings.simPreview });
          if (!run.ok) throw new Error(`"${path.name}" can't be driven: ${run.error}`);
          const arrives = Number.isFinite(run.arriveSeconds);
          const seconds = arrives ? run.arriveSeconds : run.t.at(-1)!;
          const note = arrives ? overBump(run) : "Never settles at the end";
          lines.push(`${path.name}: ${arrives ? `${s2(seconds)} s driven in simulation, ` : ""}${s2(analysis.totalTimeSeconds)} s planned, ${s2(analysis.lengthMeters)} m.${note ? ` ${note}, up to ${(run.maxCrossTrackMeters * 100).toFixed(0)} cm off the path.` : ""}${problems.length > 0 ? ` ${problems.join(" ")}` : ""}`);
          return { id: path.id, title: path.name, note: `${s2(seconds)} s`, legs: [{ path, curve: curveOf(path.spec), analysis, run: runOf(run), seconds, note, then: null, save: null }] };
        });
        return await shown(viewData(project, open.files.label, items, project.namedPoints), [...lines, robotLine(project)].join("\n"));
      } catch (e) {
        return text(why(e), true);
      }
    },
  );

  // ------------------------------------------------------------------------------ saving

  const save = async (id: string, names: readonly string[], seen: string | null): Promise<SaveAnswer & { root: string }> => {
    const found = await store.get(id);
    if (!found) throw new Error("That plan isn't kept any more. Find it again, then save it.");
    const kept = unpack<Kept>(found);
    if (names.length > kept.paths.length) throw new Error(`Nothing was saved: it has ${kept.paths.length} paths, and ${names.length} names were given.`);
    if (!kept.root && !open) await current();
    const root = kept.root ?? open?.files.root;
    if (!root) throw new Error("No project is open, so there is nowhere to save. Open the robot project, or any folder to keep paths in, with open_project.");
    const wanted = names.flatMap((n, i): NewPath[] => (n.trim() ? [{ name: n.trim(), spec: kept.paths[i]! }] : []));
    const r = await savePaths(root, wanted, seen);
    if (r.kind === "taken") return { root, taken: r.taken, seen: r.seen };
    return { root, saved: r.names, also: r.copies, note: r.note, undo: keep(undos, randomUUID(), r.undo) };
  };

  const savedWords = (a: SaveAnswer & { root: string }) =>
    `Saved ${inWords(a.saved!)} in ${a.root}.${a.also!.length > 0 ? ` Its linked copies changed too: ${a.also!.join(", ")}.` : ""}${a.note ? ` ${a.note}` : ""} If the project is open in Myelin, open it again there to see them before saving from it.`;

  const yes = z.object({ replace: z.boolean().describe("Replace what is there now") });

  server.registerTool(
    "save_paths",
    {
      title: "Save paths",
      description:
        "Saves a cycle from find_cycles or a route from find_route as path files, one for each drive, in the project it was planned for (or the one open, if it was planned with none). It can't replace a path: if a name is taken, the user is asked. Call it only when the user asks to save.",
      inputSchema: z.object({
        id: z.string().describe("The cycle's or route's id"),
        names: z.array(z.string()).min(1).max(16).describe("A name for each drive in order, such as [\"ToMiddle\", \"MiddleToShot\"]. Empty leaves that one out. A drive the route makes twice is one path: name it once."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ id, names }, ctx) => {
      try {
        const reply = inputResponse(ctx.mcpReq.inputResponses, "replace");
        const agreed = acceptedContent(ctx.mcpReq.inputResponses, "replace", yes)?.replace === true;
        if (reply.kind !== "missing" && !agreed) return text("The user chose not to replace anything, so nothing was saved. Ask what name they would like instead.");
        const ask = JSON.stringify([id, names]);
        const a = await save(id, names, agreed ? (asked.get(ask) ?? null) : null);
        if (a.saved) return text(savedWords(a));
        const words = takenWords(a.taken!);
        if (!server.server.getClientCapabilities()?.elicitation) {
          return text(`Nothing was saved. ${words} Only the user can replace a path: they can do it with Save in the viewer, or in Myelin. Or save under another name.`, true);
        }
        keep(asked, ask, a.seen!);
        return inputRequired({ inputRequests: { replace: inputRequired.elicit({ message: `${words} Replace?`, requestedSchema: yes }) } });
      } catch (e) {
        return text(why(e), true);
      }
    },
  );
  // ------------------------------------------------------------------------------ the viewer's own tools

  const own = { ui: { resourceUri: VIEWER, visibility: ["app" as const] } };
  const viewerTool = <S extends z.ZodObject>(name: string, does: string, inputSchema: S, readOnly: boolean, work: (args: z.infer<S>) => Promise<string>) =>
    registerAppTool(
      server,
      name,
      { title: `Viewer: ${does}`, description: "For Myelin's viewer only.", inputSchema, annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly }, _meta: own },
      (async (args: z.infer<S>) => {
        if (!getUiCapability(server.server.getClientCapabilities())?.mimeTypes?.includes(RESOURCE_MIME_TYPE)) return text("Only Myelin's viewer can do this.", true);
        try {
          return text(await work(args));
        } catch (e) {
          return text(why(e), true);
        }
      }) as never,
    );
  viewerTool("viewer_data", "load", z.object({ view: z.string() }), true, async ({ view }) => {
    const data = await store.get(view);
    if (!data) throw new Error("This plan isn't kept any more. Ask Claude to find it again.");
    return data;
  });
  viewerTool("viewer_save", "save", z.object({ id: z.string(), names: z.array(z.string()), seen: z.string().nullable() }), false, async ({ id, names, seen }) =>
    pack(await save(id, names, seen)),
  );
  viewerTool("viewer_undo", "undo", z.object({ undo: z.string() }), false, async ({ undo }) => {
    const u = undos.get(undo);
    if (!u) throw new Error("That save can't be undone any more.");
    await undoSave(u);
    undos.delete(undo);
    return "{}";
  });
  return server;
}

/** How a cycle crosses the hub line, for its row: ", over the bump (held to 3 m/s back)". */
function crossed(c: Cycle): string {
  const ways = [...new Set([c.out.crosses, c.back.crosses])].filter((x) => x !== null).map((x) => (x === "bump" ? "over the bump" : "through the trench"));
  if (ways.length === 0) return "";
  const held = [["out", c.out.bumpLimit], ["back", c.back.bumpLimit]].flatMap(([way, v]) => (v === null ? [] : [`${v} m/s ${way}`]));
  return `, ${ways.join(" and ")}${held.length > 0 ? ` (held to ${held.join(", ")})` : ""}`;
}

const inWords = (names: readonly string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Whether a route fits in the time there is, or the last stop it is done with by then. */
function within(r: Route, limit: number): string {
  if (r.seconds <= limit) return `Fits in ${limit} s, with ${s2(limit - r.seconds)} s left.`;
  let t = 0;
  let done = 0;
  for (const [i, s] of r.stops.entries()) {
    t += (i === 0 ? 0 : r.legs[i - 1]!.run.arriveSeconds) + s.seconds;
    if (t <= limit) done = i + 1;
  }
  return `Too long for ${limit} s by ${s2(r.seconds - limit)} s: ${done === 0 ? "not even the first stop is done" : `done with ${done} of ${r.stops.length} stops by then, the last at ${r.stops[done - 1]!.spot.name}`}.`;
}

function takenWords(taken: readonly Taken[]): string {
  return taken
    .map((t) => {
      const now = t.nowSeconds === null ? "" : ` (${s2(t.nowSeconds)} s now, ${s2(t.newSeconds)} s new)`;
      const loses = t.loses.length > 0 ? ` Replacing it loses ${t.loses.join(" and ")}.` : "";
      const copies = t.copies.length > 0 ? ` Its linked copies change too: ${t.copies.join(", ")}.` : "";
      return `There is already a path called ${t.name}${now}.${loses}${copies}`;
    })
    .join(" ");
}
