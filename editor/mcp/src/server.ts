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
import { bestPerPickup, drive, findAuto, findCycles, findRoutes, firstPickupAt, inMiddle, inputFor, inTime, type Cycle, type Leg, type Route, type RouteStop } from "../../app/src/plan/cycles.ts";
import { looksLikeProject, openFolder, savePaths, undoSave, type NewPath, type OpenProject, type Undo } from "./project.ts";
import { FITS_SECONDS, SIDES } from "../../app/src/plan/bumpRule.ts";
import { robotFrom, robotInWords, SHEET, sheetOf, type RobotAnswers } from "../../app/src/plan/robot.ts";
import { BATTERY_ASSUMES, SAME_SECONDS } from "../../app/src/plan/gearing.ts";
import { MODULE_IDS, moduleById } from "../../app/src/plan/modules.ts";
import { MOTOR_NAMES } from "../../app/src/model/motors.ts";
import { FAR_SPOTS, FIELD_SPOTS, withKept } from "../../app/src/model/fieldPoints.ts";
import { planAround, type Goal, type Mix, type Option } from "../../app/src/plan/around.ts";
import { fuelOf, goneTo, leftAt, loadsOf, MOST_PRELOAD, NO_LOADS, PICKUP_PER_SECOND, SCORE_PER_SECOND, scoredBy, shootsPerSecond, takesOf, USUAL_HOPPER, type Loads } from "../../app/src/plan/fuel.ts";
import { filledIn, hardlyMoves, later, meetingsIn as meetingsAmong, otherSide, runTogether, sharedIn, troubleIn, type Fix, type RunAuto, type Together } from "../../app/src/plan/together.ts";
import { planAlliance, type Member } from "../../app/src/plan/alliance.ts";
import { TOOL_NAMES, TOOLS } from "../../app/src/plan/pathTools.ts";
import { SEASON } from "../../app/src/season/current.ts";
import { canIt, getsThrough, type GetsThrough, handoutOf, meetingsIn, rowOf, toolLine, bumpLines, bumpNotes, unsureIn } from "./alliance.ts";
import { meetingsOf, meetingWords } from "../../app/src/plan/conflicts.ts";
import { partnerName, readPartners, type Burst, type Partner } from "../../app/src/plan/partners.ts";
import { autosHere, MOST_WAIT, ROBOTS, slotFor, slotOf, teamsAt, type Lineup, type Side, type Slot } from "../../app/src/plan/lineup.ts";
import { CLAUDE_COLOUR, type Mark, type Place } from "../../app/src/plan/marks.ts";
import { predictionWords, predictor } from "../../app/src/plan/predict.ts";
import { startLineOf, startName } from "../../app/src/plan/startLine.ts";
import { allSpots, changeSpots, everySpot, pickSpots, type Spot } from "../../app/src/plan/spots.ts";
import { eventTable, onAlliances, type Average, type EventTable } from "../../app/src/plan/eventTable.ts";
import { curveOf, cycleItem, pointsOf, routeItem, trackedItem, whatIfItems, runOf, title } from "../../app/src/plan/items.ts";
import { casesOf, compare, type Column, type Job } from "../../app/src/plan/compare.ts";
import { gapsOf, ridgeClearance } from "../../app/src/plan/field.ts";
import { blockable, gearWhatIfs, MOST_WHAT_IFS, readWhatIfs } from "../../app/src/plan/whatIf.ts";
import { DEFAULT_BOARD, type PageState } from "../../app/src/plan/board.ts";
import { version } from "../package.json";
import { Link } from "./link.ts";
import { Store } from "./store.ts";
import { drivesWhen, routeName, teamMap, type TeamMap, type TeamPart } from "../../app/src/plan/teamMap.ts";
import type { MapsData } from "../../app/src/plan/teamMapView.ts";
import { asRun, autosOf, type ScoutedAuto } from "../../app/src/plan/scoutedAutos.ts";
import { VisionScout } from "./visionScout.ts";
import type { EventRuns } from "../../app/src/plan/visionScout.ts";
import { pack, unpack, type Lent, type SaveAnswer, type Taken, type ViewData, type ViewItem } from "../../app/src/plan/wire.ts";

const VIEWER = "ui://myelin/viewer.html";
/** The 3D view's robot: read by the viewer when it first shows 3D. */
const ROBOT_MODEL = "myelin://robots/2026";
/** Its size with bumpers, metres. */
const ROBOT_MODEL_METERS = 0.8575;
/** Shown side by side in the viewer. */
const MOST_SHOWN = 5;
/** Stops looking for a better alliance after this long, seconds: some apps give a tool a minute. */
const ALLIANCE_SECONDS = 40;
/** Changes offered that free a set of autos. */
const MOST_FIXES = 3;
/** Combinations of autos looked at in one go. */
const MOST_MIXES = 3_000_000;
const RANKED = { fuel: "fuel", low: "fuel on their worst day", room: "how far apart they stay", runs: "how often they were run" } as const;
/** Autos listed for a team. */
const MOST_AUTOS = 4;
/** Routes are long, so fewer. */
const MOST_ROUTES = 3;
/** Undos and questions kept in memory. */
const MOST_KEPT = 40;

const INSTRUCTIONS = `Myelin plans the paths an FRC swerve robot drives, for any team. Use it for any question about how fast a robot can cycle, drive between places on the field, or which cycle or path is best ("what's our fastest cycle from the middle?"). It works these out: don't search the robot code or logs for them, or estimate them by hand.
- Every time comes from the planner on this field and robot. Quote those numbers; don't make up others.
- With a robot project, call open_project first. Without one, ask the user for the robot's size with bumpers, weight and drive gear ratio (they can skip any) and call describe_robot.
- Keep questions few and simple: a yes or no, or one number. Ask only what an answer says is blank, in one short message, once. What isn't known has a usual value: use it and say so.
- The user may have Myelin's Plan page open beside you: what you plan plays there, and the robot and field of the project open there are what the tools plan with. There they can show their named points, to talk about by name, change them, and the few answers about this year's robot: you do the rest of the setting up. see_plan_page says what they are looking at.
- Pickup and scoring times are the team's own when they say them. Otherwise say what you assumed.
- One pickup and back is find_cycles. More stops than that, such as an auto or several cycles in a row, is find_route: it picks the quickest point at each stop. For the best auto it counts fuel, by how much their robot holds and how fast it shoots, which describe_robot keeps.
- Any question about teams at an event starts with team_map and no teams: one call gives every team's fuel in auto and teleop, likely defense, and the playoff alliances. Who is best, who to pick, who played defense and what it did, and how a team compares are answered from that, over whole matches. Then look closer at the few teams that matter: team_map with their numbers, or their autos.
- Before answering about teams, check that what you looked at covers the question: autos are a small part of a match, so never rank or pick teams on them alone. Say how many matches numbers are from, what is a guess, and what isn't tracked and would matter.
- What autos a team runs is scouted_autos: give it an event and team numbers, and it looks them up in FRC Vision Scout's public match tracking. Each auto has an id: give that as scouted to the planning tools, rather than copying a path.
- Where a team drives, which ways it goes, and where it shoots from is team_map, from the same tracking: for scouting a partner or an opponent. Say how many matches a number is from. It is what they did before, not what they will do: say so when asked what they will do next. Its defense choice leaves out, or keeps only, matches with likely defense: compare the two for what defense does to a team.
- To show a strategy on their Plan page, set_up_alliances puts both alliances there and draws arrows, circles, rectangles and words on the field. see_plan_page says what they have there, what they drew, and the predicted score: quote that one, don't make one up. It is from all of each team's matches, so the autos picked and defense don't change it. Draw few things, with short words, and only what they asked about.
- An auto that works with our alliance partners' is find_route with partners: each by the id from scouted_autos, or with a path from other scouting passed on unchanged. Don't make one up from a description. If the two partners touch each other, or ours can't keep clear, run it again with try_mirrored.
- Autos teams already have, run together, are compare_autos: which score the most, and where any two would touch. Touching for a second or less is shown as a warning, not left out: robots bump and drive on. It is the one to use for an alliance with the autos it has, such as a qualification match. Each robot of the alliance can be one team, a list, or anyone at the event, so it answers many questions about autos: our next match, whose auto fits with ours, or what to ask a partner to change. It knows nothing of teleop: for a pick, choose the best few from team_map first, then see whose autos fit. Work out how to ask it, and ask again with something changed when that says more. An alliance is three robots: leave the third open ({}) unless they ask about a pair. The user sees the card of your last call: end with the set you recommend, all three robots by their autos' ids, sides and waits. On the Plan page they can change a set by hand, and add the opponents. For a new auto round partners, use the planners below.
- A whole alliance's autos, where partners can make new ones on the spot, is plan_alliance: say which robots keep their scouted auto and which get a new one. Give what is known of each robot; the answer says what it assumed.
- Any other question about the robot, the field or being in the way is compare_what_ifs: turn it into what-ifs and it runs them side by side and says what changed and why. For example, robot types are what-ifs with different sizes, weights and gearing; a choke point or defense is a robot parked in a gap; a height limit is fits_trench false. look_at_field names the gaps, how wide, high and bumpy they are. Try your own what-ifs too: look at what came out, change one thing, and run it again.
- Myelin can't do moving defenders, pushing or collisions, or fuel that opponents take: say so rather than guess.
- Some robots get stuck on the bump unless they cross it turned 45 degrees with the intake behind, and some have a speed they won't go over there. Don't ask: when the user says so, give bump_corner_first, intake_side and bump_max_speed.
- Gearing is compare_what_ifs too: give it their swerve module and it tries every ratio that is sold. Ask which module and drive motors they have. Run it again with tired_battery before recommending one.
- The user's own points, the named places on the field: edit_spots adds, moves and removes them, and the user does the same on the Plan page, so look_at_field for where they are now. The other alliance's are there by name ("blue depot"), for stealing: use them only when asked.
- Leave out the pickups the team won't use: short trips hide what a faster robot does.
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
  fits_trench: z.boolean().optional().describe("Whether it fits under the trench"),
  intake_out_inches: z.number().min(0).max(24).optional().describe("How much longer it is with its intake out, and its hopper if that goes out too"),
  weight_pounds: z.number().min(20).max(250).optional().describe("With battery and bumpers"),
  drive_gear_ratio: z.number().min(2).max(20).optional().describe("Motor turns per wheel turn, such as 6.75"),
  wheel_diameter_inches: z.number().min(2).max(8).optional(),
  stator_current_amps: z.number().min(20).max(400).optional().describe("The drive motors' stator current limit"),
  drive_motor: z.enum(MOTOR_NAMES).optional().describe("Four of these drive it"),
  bump_corner_first: z.boolean().optional().describe("It has to cross the bump turned 45 degrees, a corner first, with its intake behind, or it can bottom out and get stuck. Every bump crossing then keeps to that, both ways"),
  intake_side: z.enum(SIDES).optional().describe("The side of the robot its intake is on. Left out: the front"),
  bump_max_speed: z.number().min(0.3).max(10).optional().describe("The fastest it may go over the bump, m/s, in the team's own word"),
};
/** The rest of what the year's file asks of the user's own robot (season/2026.json). */
const loadShape = {
  holds: z.number().min(1).max(500).optional().describe("Fuel it holds"),
  scores_per_second: z.number().min(0.1).max(100).optional().describe("Fuel it shoots a second"),
};
const burstsShape = z
  .array(z.object({ from: z.number(), to: z.number(), scored: z.number(), low: z.number(), high: z.number(), runs: z.number() }))
  .nullish()
  .describe("What it scored each time it shot, as scouted_autos gives it: pass it on as it is. Left out or empty: its shots weren't tracked");
const scoutedShape = z.string().optional().describe("The id of an auto from scouted_autos, such as 2026mimas/5712/qm12: brings its path, its fuel and how it crosses the field");
const answersIn = (a: z.infer<z.ZodObject<typeof robotShape & Partial<typeof loadShape>>>): RobotAnswers =>
  Object.fromEntries(
    Object.entries({
      lengthInches: a.length_inches,
      widthInches: a.width_inches,
      fitsTrench: a.fits_trench,
      intakeOutInches: a.intake_out_inches,
      holds: a.holds,
      scoresPerSecond: a.scores_per_second,
      weightPounds: a.weight_pounds,
      driveGearRatio: a.drive_gear_ratio,
      wheelDiameterInches: a.wheel_diameter_inches,
      statorCurrentAmps: a.stator_current_amps,
      motor: a.drive_motor,
      bumpCornerFirst: a.bump_corner_first,
      intakeSide: a.intake_side,
      bumpMetersPerSecond: a.bump_max_speed,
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

/** What launcher.ts says of a newer version, for the user. */
const UPDATES: Record<string, string> = {
  auto: "It updates itself, and no newer version is waiting.",
  ready: "A newer version is here: it runs once Claude is closed fully and opened again.",
  failed: "It couldn't look for a newer version, or fetch it. It tries again at the next start. If that keeps failing, install https://paths.frc5712.com/myelin.mcpb again.",
  reinstall: "A newer version is out that has to be installed by hand: https://paths.frc5712.com/myelin.mcpb",
};

export function createServer({ viewer, robotModel, folder = null, port = 0 }: ServerOptions): McpServer {
  const server = new McpServer({ name: "myelin", title: "Myelin", version }, { instructions: INSTRUCTIONS });

  let open: OpenProject | null = null;
  let answers: RobotAnswers = {};
  const store = new Store();
  const scout = new VisionScout();
  const link = new Link(store, port);
  link.start();
  /** What the Plan page has, as of the last `current()`; null with none connected. */
  let page: PageState | null = null;
  /** The robot and field are the page's: always, but for when Claude has another project open. */
  let pagesProject = false;
  /** The spots kept on this computer, for when no robot project is open. */
  let kept: readonly NamedPoint[] = [];
  const undos = new Map<string, Undo>();
  /** What the user was shown when asked about replacing, so a yes is only for that. */
  const asked = new Map<string, string>();
  const keep = <T>(map: Map<string, T>, id: string, value: T) => {
    map.set(id, value);
    if (map.size > MOST_KEPT) map.delete(map.keys().next().value!);
    return id;
  };

  const board = () => page?.board ?? DEFAULT_BOARD;
  const spots = (p: Project) => allSpots(p.namedPoints);
  /** What a name may be: also the other alliance's spots. */
  const named = (p: Project) => everySpot(p.namedPoints);
  /** Those used when Claude names none: the user's by what they are for. */
  const usual = (p: Project) => ({ score: spots(p).filter((s) => s.kind === "score"), pickup: spots(p).filter((s) => s.kind === "pickup") });

  /** The project as the Plan page has it, or as it is on disk now, with the user's answers over its robot. */
  async function current(): Promise<Project> {
    if (open) open = await openFolder(open.files.root);
    else if (folder && looksLikeProject(folder)) open = await openFolder(folder);
    page = await link.page();
    const shared = await link.board();
    kept = shared.spots;
    // the game's are kept between chats
    answers = page ? page.board.answers : { ...answers, ...sheetOf(shared.answers) };
    pagesProject = page !== null && (!open || open.files.label === page.project!.label);
    if (pagesProject) {
      const { robot, field, settings, label } = page!.project!;
      const { points } = page!.board;
      const namedPoints = label === null ? kept : points?.of === label ? points.list : page!.project!.namedPoints;
      return { paths: open?.loaded.project.paths ?? [], autos: open?.loaded.project.autos ?? [], field, namedPoints, settings, robot: robotFrom(answers, robot) };
    }
    const p = open?.loaded.project ?? { paths: [], autos: [], namedPoints: [], field: DEFAULT_FIELD, robot: DEFAULT_ROBOT_SETTINGS, settings: DEFAULT_SETTINGS };
    return { ...p, namedPoints: withKept(p.namedPoints, kept), robot: robotFrom(answers, p.robot) };
  }

  const robotLine = (p: Project) => {
    const from = pagesProject ? `from the Plan page${page!.project!.label ? `, ${page!.project!.label}` : ""}` : open?.loaded.hadRobot ? `from ${open.files.label}'s robot.json` : "the editor's default robot";
    const changed = Object.keys(answers).length > 0 ? ", with the user's answers in" : "";
    return `Robot (${from}${changed}): ${robotInWords(p.robot)}${answers.fitsTrench === undefined ? "" : answers.fitsTrench ? ", fits the trench" : ", too tall for the trench"}.`;
  };
  /** What the year's file asks, answered or not. */
  const sheetLine = () => {
    const said = SHEET.filter((k) => answers[k] !== undefined).map((k) => `${SEASON.robot[k].ask}: ${typeof answers[k] === "boolean" ? (answers[k] ? "yes" : "no") : answers[k]}`);
    const blank = SHEET.filter((k) => answers[k] === undefined).map((k) => `"${SEASON.robot[k].ask}"`);
    return [...(said.length > 0 ? [`Their ${SEASON.year} robot, kept for next time: ${said.join("; ")}.`] : []), ...(blank.length > 0 ? [`Blank, so the usual is used: ${blank.join(", ")}. Ask for these in one short message, once, and give them to describe_robot; any may stay blank.`] : [])].join(" ");
  };
  /** Our load as the call says it, or as the team did. */
  const ourLoad = (a: OurFuel): OurFuel => {
    const hopper = a.hopper ?? answers.holds;
    return { ...a, hopper, score_seconds: a.score_seconds ?? (answers.scoresPerSecond && (hopper ?? USUAL_HOPPER) / answers.scoresPerSecond) };
  };

  const viewData = (project: Project, heading: string, items: readonly ViewItem[], points: readonly NamedPoint[]): ViewData => ({
    heading,
    items,
    project: { field: project.field, robot: project.robot, settings: project.settings, namedPoints: points },
    ourRobot: Math.max(Math.abs(project.robot.bumperLengthMeters - ROBOT_MODEL_METERS), Math.abs(project.robot.bumperWidthMeters - ROBOT_MODEL_METERS)) < 0.03,
    view: { ...DEFAULT_VIEW, alliance: (pagesProject ? page!.project!.alliance : open?.loaded.view.alliance) ?? "red" },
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
    fitsTrench: answers.fitsTrench,
  });

  /** How long a full load takes, for an auto: as said, as last used, or at the usual rates. */
  const fullLoad = (hopper: number, pickup: number | undefined, score: number | undefined) => {
    const b = board();
    const used = (k: "pickupSeconds" | "scoreSeconds") => (b[k] === DEFAULT_BOARD[k] ? undefined : b[k]);
    return { pickup: pickup ?? used("pickupSeconds") ?? hopper / PICKUP_PER_SECOND, score: score ?? used("scoreSeconds") ?? hopper / SCORE_PER_SECOND };
  };

  /** An auto by the id scouted_autos gave it. */
  const scoutedAuto = async (id: string, { field }: Project): Promise<ScoutedAuto> => {
    const [event = "", team = "", match = ""] = id.trim().split("/");
    const found = autosOf(await scout.event(event, field), team).find((x) => x.matches.includes(match));
    if (!found) throw new Error(`There is no scouted auto "${id}": give an id from scouted_autos as it is`);
    return found;
  };
  /** Robots given by a scouted auto's id, with what that auto has where nothing else was given. */
  const withScouted = <T extends { scouted?: string | undefined; path?: number[][] | undefined; fuel?: readonly Burst[] | null | undefined; getsThrough?: GetsThrough }>(given: readonly T[], project: Project) =>
    Promise.all(given.map(async (g) => {
      if (!g.scouted) return g;
      const { path, fuel, getsThrough } = await scoutedAuto(g.scouted, project);
      return { ...g, path: g.path ?? path, fuel: g.fuel ?? fuel, getsThrough: g.getsThrough ?? getsThrough };
    }));

  const partnersIn = (given: readonly { name: string; path?: number[][] | undefined; mirrored?: boolean | undefined; length_inches?: number | undefined; width_inches?: number | undefined; fuel?: readonly Burst[] | null | undefined }[], { robot, field }: Project) => {
    const line = startLineOf(field);
    const pathless = given.find((p) => !p.path);
    if (pathless) throw new Error(`"${pathless.name}" needs its auto: a scouted id from scouted_autos, or a path`);
    return readPartners(given.map((p) => ({ name: p.name, path: p.path!, mirrored: p.mirrored, lengthInches: p.length_inches, widthInches: p.width_inches, fuel: p.fuel })), robot, field, line && (line.from + line.to) / 2);
  };

  /** find_route with partners: our routes among theirs. */
  const beside = async (project: Project, goal: Goal, given: OurFuel, partners: readonly Partner[], once: boolean, tryMirrored: boolean, limit: number | undefined): Promise<CallToolResult> => {
    const { mixes, alone, addedStart, failed } = planAround(goal, partners, setupFor(project), once, tryMirrored);
    const ignoring = (m: Mix): Option => ({ route: alone, meetings: meetingsOf(alone, project.robot, m.partners), touching: 0, near: 0, pickups: pickups(alone), fuel: fuelIn(alone) });
    const fuelIn = (r: Route) => (goal.kind === "auto" && inTime(r, goal.limit) ? fuelOf(r, given.hopper ?? USUAL_HOPPER, NO_LOADS, given.preload ?? MOST_PRELOAD) : 0);
    const names = (m: Mix) => inWords(m.partners.map(partnerName));
    const [first] = mixes;
    const options = tryMirrored
      ? mixes.slice(0, MOST_ROUTES).map((m) => ({ mix: m, option: m.best, title: m.partners.map(partnerName).join(", ") }))
      : [
          { mix: first!, option: first!.best, title: `${first!.other && first!.best.fuel > first!.other.fuel ? "most fuel, " : ""}${keeping(first!.best)}` },
          ...(first!.other ? [{ mix: first!, option: first!.other, title: `${first!.other.near === 0 || first!.best.fuel > first!.other.fuel ? "" : first!.other.route.seconds < first!.best.route.seconds ? "quicker, " : "at its first pickup sooner, "}${keeping(first!.other)}` }] : []),
          ...(first!.best.route === alone ? [] : [{ mix: first!, option: ignoring(first!), title: "as if they weren't there" }]),
        ];
    const root = open?.files.root ?? null;
    const ids = await Promise.all(options.map(({ option: { route } }) => store.put(`route-${randomUUID()}`, pack({ paths: [...new Set(route.legs)].map((l) => l.spec), root } satisfies Kept))));
    const against = ({ route: r, fuel }: Option) => {
      const [more, longer] = [fuel - fuelIn(alone), r.seconds - alone.seconds];
      if (r === alone) return "The quickest there is with nobody there.";
      const time = Math.abs(longer) < 0.05 ? "as long" : `${s2(Math.abs(longer))} s ${longer > 0 ? "longer" : "shorter"}`;
      return `Against the quickest with nobody there: ${more === 0 ? "" : `${Math.abs(more)} ${more > 0 ? "more" : "less"} fuel, `}${time}.`;
    };
    const rows = options.flatMap(({ mix, option, title }, i, _, { route: r, meetings } = option, gone = r === alone && option !== mix.best ? NO_LOADS : goneTo(mix.partners)) => [
      `${i + 1}. ${title[0]!.toUpperCase()}${title.slice(1)}: ${r.stops.map((s) => `${s.spot.name}${(s.wait ?? 0) >= 0.05 ? ` (wait ${s2(s.wait!)} s)` : ""}`).join(" > ")}: ${s2(r.driveSeconds)} s driving, ${s2(r.seconds)} s in all [${ids[i]}]`,
      `   ${drives(r)}${limit === undefined ? "" : ` ${within(r, limit)}`}${goal.kind === "auto" ? firstAt(r) : ""} ${against(option)}`,
      `   ${goal.kind === "auto" && !inTime(r, goal.limit) ? NOT_DONE : `${scores(r, given, gone)}${gone === NO_LOADS ? "" : ` ${alliance(r, given, gone, mix.partners)}`}`}`,
      ...(gone === NO_LOADS ? [] : leftFor(mix.partners)),
      ...(i === 0 || tryMirrored ? mix.partners.flatMap((p) => staysAt(p, FIELD_SPOTS)) : []),
      ...meetings.map((m) => `   ${meetingWords(m)}`),
      ...(tryMirrored ? [...(mix.between ? [`   Each other, ${meetingWords(mix.between)}`] : []), ...(mix.other ? [`   Or ${s2(mix.other.route.seconds)} s ${goal.kind === "auto" && inTime(mix.other.route, goal.limit) ? `with about ${expected(mix.other.route, given, goneTo(mix.partners))} fuel, ` : ""}which ${keeping(mix.other)}: give the partners as they are here, without try_mirrored, to see it.`] : [])] : []),
    ]);
    const all = options.map((o) => o.option.route);
    const waits = all.some((r) => r.stops.some((s) => (s.wait ?? 0) >= 0.05));
    const clash = first!.between?.touches.some((t) => t.sure);
    return await shown(
      viewData(project, `Beside ${inWords(partners.map((p) => p.name))}`, options.map(({ mix, option, title }, i) => routeItem(ids[i]!, option.route, { title, partners: mix.partners, meetings: option.meetings })), pointsOf(all.flatMap((r) => r.stops.map((s) => s.spot)))),
      [
        first!.best.touching > 0
          ? "No route keeps from touching them: the first is the least bad."
          : first!.best.near > 0 ? `The first ${first!.other?.near === 0 && first!.best.fuel > first!.other.fuel ? "gets the most fuel" : "is the best there is, as no route is sure to keep clear"}. It doesn't touch ${names(first!)} if they run as tracked, but could if they don't.${first!.other?.near === 0 && !tryMirrored ? " The second is sure to keep clear." : ""}` : `The first keeps clear of ${names(first!)}, also if they are half a second out.`,
        ...(tryMirrored ? [`Each partner as given and mirrored: the best ${options.length} of ${mixes.length} ${mixes.length === 1 ? "mix" : "mixes"}, best first (the ids in brackets are in the viewer, and save_paths takes them):`] : ["The ids in brackets are in the viewer, and save_paths takes them:"]),
        ...rows,
        ...(!tryMirrored && first!.between ? [`The partners with each other, ${meetingWords(first!.between)}${clash ? " They need to sort that out whatever we do: try_mirrored tries the other sides, and plan_alliance plans new autos for those who can change theirs." : ""}`] : []),
        ...(tryMirrored && mixes.length > options.length ? [`Not shown: ${mixes.slice(options.length).map((m) => `${names(m)} (${m.between?.touches.some((t) => t.sure) ? "they touch each other" : `ours ${keeping(m.best)}`})`).join("; ")}.`] : []),
        ...(failed.length > 0 ? [`Left out: ${failed.join("; ")}.`] : []),
        robotLine(project),
        goal.kind === "auto" ? `${onLine(project, goal.anyFirst ?? false)}` : startLineOf(project.field) ? `Our robot starts with its bumpers over the starting line.${addedStart ? " The first stop asked for isn't on it, so it drives there from the line." : ""}` : "Myelin doesn't know this field's starting line, so ours may not start where the rules say.",
        fuelLine(given, partners),
        `Assumes these stops: ${[...new Set(all.flatMap((r) => r.stops.filter((s) => s.seconds > 0).map((s) => `${s2(s.seconds)} s at ${s.spot.name}`)))].join(", ") || "none"}. Partners are from match video: where they face isn't known, and they stay where their paths end. Opponents aren't looked at.`,
        ...(waits ? ["A wait isn't in a saved path: their auto has to wait there that long."] : []),
        ...crossingNotes(all.flatMap((r) => r.legs), project.robot),
      ].join("\n"),
    );
  };

  /** What to know about times that cross the hub line. */
  const crossingNotes = (legs: readonly Leg[], robot: Project["robot"]) => [
    ...(answers.fitsTrench === undefined && legs.some((l) => l.crosses.includes("trench")) ? ["It is taken to fit under the trench: ask if it does, yes or no."] : []),
    ...(answers.fitsTrench ? [`It goes by the trench unless the bump saves more than ${FITS_SECONDS} s a crossing.`] : []),
    ...(robot.intakeOut ? ["It is planned with its intake out all the way, but for the start: a saved path doesn't put it out."] : []),
    ...(legs.some((l) => l.crosses.includes("bump"))
      ? ["Times are the simulated robot's, over the bumps: each bump speed is the quickest that kept it within 5 cm of the path. How springy the robot is there is a guess, not measured on theirs."]
      : []),
    ...(legs.some((l) => l.crosses.includes("bump")) ? bumpLines("the robot", robot, answers.intakeSide !== undefined) : []),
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
      description: "Opens a robot project folder (the one with build.gradle), or any folder to keep planned paths in. Gives its robot, paths and the points cycles can use. Reads only.",
      inputSchema: z.object({ folder: z.string().describe("Full path of the folder") }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ folder: asked }) => {
      try {
        open = await openFolder(asked);
        await link.change((b) => ({ answers: (answers = sheetOf(b.answers)) }));
      } catch (e) {
        return text(why(e), true);
      }
      const p = await current();
      return text(
        [
          `Opened ${open.files.root}.`,
          robotLine(p),
          p.paths.length > 0 ? `Paths: ${p.paths.map((q) => q.name).join(", ")}.` : "It has no paths yet.",
          sheetLine(),
          spotsLine(p),
          ...(open.loaded.problems.length > 0 ? [`Could not read: ${open.loaded.problems.join("; ")}. Nothing can be saved until these are fixed.`] : []),
        ].join("\n"),
      );
    },
  );

  const spotsLine = (p: Project) => {
    const all = spots(p);
    const names = (kind: Spot["kind"]) => all.filter((s) => s.kind === kind).map((s) => `"${s.name}"`).join(", ");
    return `Points to score from: ${names("score")}. To pick up at: ${names("pickup")}.${names("point") ? ` Others of their own: ${names("point")}.` : ""} On the other alliance's side, only when asked for: ${FAR_SPOTS.map((s) => `"${s.name}"`).join(", ")}.`;
  };

  server.registerTool(
    "describe_robot",
    {
      title: "Describe the robot",
      description: "Sets the robot to plan with from a few answers, for a team without a robot project or to try a change. Leave out what the user didn't say. fits_trench, intake_out_inches, holds and scores_per_second are kept for next time, on this computer; the rest is only for now. No project file changes.",
      inputSchema: z.object({ ...robotShape, ...loadShape }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (a) => {
      await current();
      answers = { ...answers, ...answersIn(a) };
      try {
        await link.change(() => ({ answers }));
        const p = await current();
        return text(`${robotLine(p)}\n${sheetLine()}\n${spotsLine(p)}`);
      } catch (e) {
        return text(why(e), true);
      }
    },
  );

  server.registerTool(
    "see_plan_page",
    {
      title: "See the Plan page",
      description: "What the user has on the Plan page of Myelin: the robot and points there, the times planned with, and the plan they are looking at. Call it when they talk about the page or what is on it.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const p = await current();
      if (!page) return text("No Plan page is connected. In Myelin (https://paths.frc5712.com) the user opens Plan, then Claude, then Connect to Claude, on this computer.");
      const b = page.board;
      return text(
        [
          robotLine(p),
          sheetLine(),
          spotsLine(p),
          `${b.pickupSeconds} s to pick up, ${b.scoreSeconds} s to score. An auto has ${b.limitSeconds} s${b.once ? " and goes to no pickup twice" : ""}.`,
          page.looking ? `On show: ${page.looking}.` : "Nothing is planned there yet.",
        ].join("\n"),
      );
    },
  );

  server.registerTool(
    "myelin_version",
    {
      title: "Myelin's version",
      description: "Which version of Myelin this is, and whether a newer one is waiting for a restart. Call it when the user asks about Myelin's version or updating it.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => text(`Myelin ${version}. ${UPDATES[process.env.MYELIN_UPDATE_STATE ?? ""] ?? "This copy doesn't update itself."}`),
  );

  const spotOn = z.array(z.number()).length(2);
  const robotsOn = z
    .array(
      z.object({
        team: z.union([z.string(), z.number()]),
        auto: z.string().optional().describe("Its auto's id from scouted_autos. Left out: the one it ran the most"),
        other_side: z.boolean().optional().describe("It runs that auto mirrored, from the other side"),
        wait: z.number().min(0).max(MOST_WAIT).optional().describe("Seconds before it starts"),
      }),
    )
    .max(ROBOTS)
    .optional();
  server.registerTool(
    "set_up_alliances",
    {
      title: "Set up the match, or draw on it",
      description:
        "Sets up the match on the user's Plan page, and draws on its field: who plays on each side with which auto, side and wait, whether it shows auto playing or teleop's maps, and arrows, lines, circles, rectangles and words in Claude's own colour. Use it to show a strategy: where to block, a lane to keep to, where an opponent shoots from. The user can change all of it, and clears your drawings apart from their own. What is left out stays as they have it. Needs the Plan page connected.",
      inputSchema: z.object({
        event: z.string().optional().describe("Its code, such as 2026mimas. Left out: the one open there. Another event takes the teams and drawings there off"),
        ours: robotsOn.describe("Everyone on our alliance, in place of who is there"),
        theirs: robotsOn.describe("Everyone on the other alliance, in place of who is there"),
        part: z.enum(["auto", "teleop"]).describe("The half to show, which the drawings are on: each has its own"),
        show: z.enum(["time", "shots", "trips"]).optional().describe("Teleop's maps: where they spend their time, where they shoot from, or their usual trips"),
        matches: z.enum(["all", "neither", "played", "faced"]).optional().describe("Which matches teleop's maps are of, as in team_map's defense"),
        only: z.array(z.union([z.string(), z.number()])).optional().describe("Only these teams' maps are drawn, as six at once are hard to read. []: none of them. Left out: as it is"),
        clear: z.boolean().optional().describe("Take your earlier drawings on this half off first"),
        draw: z
          .array(z.object({
            kind: z.enum(["arrow", "line", "circle", "box", "text"]),
            points: z.array(spotOn).min(1).max(60).describe("[x, y] in metres from the field's centre, our wall at -x and the opponents' at +x, and y to our drivers' left. An arrow or line goes through them; a box, a rectangle along the field, has two opposite corners; a circle or text has one"),
            radius: z.number().min(0.1).max(5).optional().describe("A circle's, metres. Left out: 0.6"),
            text: z.string().max(40).optional().describe("A few words, such as \"Block here\""),
            from_their_end: z.boolean().optional().describe("The points are as an opponent's own map has them, with its wall at -x, as team_map gives them: they are turned round"),
          }))
          .max(30)
          .optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (a) => {
      try {
        const project = await current();
        if (!page) return text("No Plan page is connected. In Myelin (https://paths.frc5712.com) the user opens Plan, then Claude, then Connect to Claude, on this computer.", true);
        const code = a.event ?? page.event;
        if (!code) throw new Error("Which event? None is open on the Plan page: give its code, such as 2026mimas");
        const found = await scout.event(code, project.field);
        const there = new Set(teamsAt(found));
        const autos = autosHere({ event: found, robot: project.robot, field: project.field });
        const named = [...(a.ours ?? []), ...(a.theirs ?? [])].map((r) => String(r.team).trim());
        named.forEach((t, i) => {
          if (!there.has(t)) throw new Error(`${t} wasn't seen at ${found.event}. Teams there: ${[...there].join(", ")}`);
          if (named.indexOf(t) !== i) throw new Error(`${t} is there twice`);
        });
        const slots = (side: Side): Partial<Lineup> => {
          const robots = a[side];
          return robots ? { [side]: robots.map((r): Slot => {
            const team = String(r.team).trim();
            if (r.auto && !autos(team).some((x) => x.id === r.auto)) throw new Error(`${team} has no auto ${r.auto} at ${found.event}. It has: ${autos(team).map((x) => x.id).join(", ") || "none seen well enough"}`);
            return { ...slotFor(team, autos), ...(r.auto && { auto: r.auto }), mirrored: r.other_side ?? false, wait: r.wait ?? 0 };
          }) } : {};
        };
        const marks = (a.draw ?? []).map(({ kind, points, radius, text: words, from_their_end }): Mark => {
          const at = points.map(([x, y]): Place => (from_their_end ? [-x!, -y!] : [x!, y!]));
          const out = at.find(([x, y]) => Math.abs(x) > project.field.lengthMeters / 2 || Math.abs(y) > project.field.widthMeters / 2);
          if (out) throw new Error(`${out.join(", ")} isn't on the field, which goes to ${s2(project.field.lengthMeters / 2)} in x and ${s2(project.field.widthMeters / 2)} in y`);
          if (kind === "text" && !words) throw new Error("A text needs its text");
          if (kind === "box" && at.length !== 2) throw new Error("A box needs its two opposite corners");
          if ((kind === "arrow" || kind === "line") && at.length < 2) throw new Error(`A${kind === "arrow" ? "n arrow" : " line"} needs two points or more`);
          return { by: "claude", kind, points: at, colour: CLAUDE_COLOUR, ...(radius && { radius }), ...(words && { text: words }) };
        });
        const only = a.only?.map((t) => String(t).trim());
        await link.setUp({
          event: found.event, part: a.part, clear: a.clear ?? false, marks,
          lineup: { ...slots("ours"), ...slots("theirs") },
          ...(a.show && { show: a.show }), ...(a.matches && { when: a.matches }), ...(only && { off: [...there].filter((t) => !only.includes(t)) }),
        });
        // as they have it where it isn't given, which only the page knows: see_plan_page says it then
        const predicted = a.ours && a.theirs ? predictionWords(predictor(found).predict(a.ours.map((r) => String(r.team).trim()), a.theirs.map((r) => String(r.team).trim()))) : "";
        return text(`On their Plan page, the match at ${found.event}, ${a.part === "auto" ? "Auto" : "Teleop"}.${marks.length > 0 ? ` ${marks.length} ${marks.length === 1 ? "drawing" : "drawings"} in pink.` : ""}${predicted && ` Predicted: ${predicted}.`} see_plan_page says what is there now.`);
      } catch (e) {
        return text(why(e), true);
      }
    },
  );

  const place = z.union([z.number(), z.string()]).optional();
  server.registerTool(
    "edit_spots",
    {
      title: "Add, move or remove points",
      description:
        "Changes the user's own named points, the places on the field: adds one, moves, turns or renames it, says what it is for, or removes it. They are on the Plan page at once, where the user can change them too, and are kept for next time; with a robot project open there they are its named points, which Save writes. All the changes are made, or none. Use it when the user asks for a point; to only try a place, give the planning tools a pose instead.",
      inputSchema: z.object({
        changes: z
          .array(
            z.object({
              name: z.string().min(1).max(60).describe("The point. A name that isn't there yet adds one. The field's own (\"depot\") are theirs to change too"),
              remove: z.boolean().optional(),
              new_name: z.string().min(1).max(60).optional(),
              for: z.enum(["pickup", "score"]).optional().describe("What the robot does there. A point to pick up at or score from joins the ones used when none are named"),
              x: place.describe("Metres from the field's centre, blue's wall at +x; or a point's name, to take its x"),
              y: place.describe("Metres from the field's centre, +y up the screen (a red driver's left); or a point's name, to take its y"),
              heading_degrees: place.describe("Which way the robot faces, 0 toward blue's wall, 90 up the screen; or a point's name, to take its heading. New ones face 0 unless told"),
              by_x: z.number().optional().describe("Metres to add to x, such as -0.3048 for a foot left on the screen"),
              by_y: z.number().optional().describe("Metres to add to y"),
              by_degrees: z.number().optional().describe("Degrees to add to the heading, counterclockwise"),
            }),
          )
          .min(1)
          .max(30),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ changes }) => {
      try {
        const project = await current();
        const label = pagesProject ? page!.project!.label : null;
        // a project open only here is as its files have it: what is changed of it is kept beside it
        const own = label === null ? kept.filter((p) => project.namedPoints.includes(p)) : project.namedPoints;
        const others = everySpot(project.namedPoints.filter((p) => !own.includes(p)));
        const list = changeSpots(
          own,
          changes.map((c) => ({ name: c.name, remove: c.remove, newName: c.new_name, kind: c.for, x: c.x, y: c.y, headingDegrees: c.heading_degrees, byX: c.by_x, byY: c.by_y, byDegrees: c.by_degrees })),
          others,
          project.field,
        );
        // the field's that gave way to the project's are still kept
        const aside = kept.filter((p) => !own.includes(p) && !list.some((q) => q.name.toLowerCase() === p.name.toLowerCase()));
        await link.change(() => (label === null ? { spots: [...aside, ...list] } : { points: { of: label, list } }));
        const now = list.filter((p) => !own.includes(p));
        const facing = (h = Number.NaN) => (Number.isNaN(h) ? "" : `, facing ${((h * 180) / Math.PI).toFixed(0)} degrees`);
        return text(
          [
            now.length > 0 ? `Now: ${now.map((p) => `"${p.name}"${p.kind ? ` (${p.kind})` : ""} at ${s2(p.x)}, ${s2(p.y)}${facing(p.heading)}`).join("; ")}.` : "Removed.",
            `Their points: ${list.map((p) => `"${p.name}"`).join(", ") || "none"}.`,
            label === null ? "Kept on this computer." : `In ${label} on the Plan page: the user presses Save there to write them to its files.`,
          ].join("\n"),
        );
      } catch (e) {
        return text(why(e), true);
      }
    },
  );

  server.registerTool(
    "scouted_autos",
    {
      title: "Look up teams' autos",
      description:
        "What autos teams ran at an event, from FRC Vision Scout's public tracking of match videos: partners' or opponents'. Gives each auto an id to give as scouted to find_route's partners and plan_alliance's robots. The first look at an event downloads it, about 40 MB. Autos only: to compare teams, use team_map with no teams.",
      inputSchema: z.object({
        event: z.string().describe("Its code on The Blue Alliance, such as 2026mimas. Ask which event, or look it up; a team's newest is the most use"),
        teams: z.array(z.union([z.string(), z.number()])).max(6).optional().describe("Team numbers"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ event, teams }) => {
      try {
        const project = await current();
        const found = await scout.event(event, project.field);
        const all = [...new Set(found.runs.map((r) => r.team))].sort((a, b) => Number(a) - Number(b));
        const head = `${found.event}: ${found.matches} matches from FRC Vision Scout${found.changed ? `, as of ${found.changed.slice(5, 16)}` : ""}.${found.left.length > 0 ? ` Left out: ${found.left.join(", ")}.` : ""}`;
        if (!teams?.length) return text(`${head}\nTeams with an auto seen: ${all.join(", ")}.`);
        const rows = teams.map(String).flatMap((team) => {
          const autos = autosOf(found, team);
          if (autos.length === 0) return ["", `${team}: no auto seen well enough from the start. It may not have been there, or not been recognised.`];
          const { getsThrough: by } = autos[0]!;
          const ways = (["trench", "bump"] as const).map((k) => `${k} ${by[k].times === 0 ? "never seen" : `${by[k].times} times in ${by[k].inMatches} matches`}`).join(", ");
          return ["", `${team}: seen in ${autos.reduce((n, x) => n + x.matches.length, 0)} matches. Crossing in all of each match: ${ways}.`, ...autos.slice(0, MOST_AUTOS).map((x) => {
            const [p] = partnersIn([{ name: team, path: x.path, fuel: x.fuel }], project);
            const start = startName(p!, project.field);
            const goes = Object.keys(takesOf(p!).from);
            const by = x.scored;
            return `- [${x.id}] run ${x.matches.length} times (${x.matches.join(", ")})${x.mirrored > 0 ? `, ${x.mirrored} of them from the other side` : ""}: ${start ? `from about the ${start}; ` : ""}${goes.length > 0 ? `picks up at ${inWords(goes)}` : "no pickup seen"}; ${by ? `about ${Math.round(x.scored!.mid)} fuel${x.matches.length > 1 ? " on average" : ""} (${Math.round(x.scored!.low)} to ${Math.round(x.scored!.high)})` : "no shots tracked"}.`;
          }), ...(autos.length > MOST_AUTOS ? [`- and ${autos.length - MOST_AUTOS} more, each run no more often than those.`] : [])];
        });
        return text([head, ...rows, "", "Tracked by software from video: some team numbers are wrong, fuel is an estimate that reads low in auto, and positions are taken to be within about 0.4 m. An id is that auto as it was run in the match it names."].join("\n"));
      } catch (e) {
        return text(why(e), true);
      }
    },
  );

  server.registerTool(
    "look_at_field",
    {
      title: "Look at the field",
      description: "What is on the field: every point with where it is, what stands in the way, and every narrow gap (choke point) with its width, any height limit, any bump, and whether this robot fits. compare_what_ifs parks a robot in a gap by its name. Quick; shows the user nothing.",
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
        return `- "${g.name}": ${inches(g.widthMeters)} in wide between ${g.between.join(" and ")}, middle at ${s2(g.x)}, ${s2(g.y)}. ${spare <= 0 ? "This robot is too wide for it." : `This robot has ${inches(spare)} in to spare.`}${g.roof ? ` Only for robots under ${(g.roof.heightMeters / 0.0254).toFixed(2)} in tall${answers.fitsTrench === undefined ? "; nobody said if this one fits" : answers.fitsTrench ? ": this one fits" : ": this one is too tall"}.` : ""}${g.bump ? ` A bump ${inches(g.bump.heightMeters)} in high: the middle of the frame needs ${inches(ridgeClearance(g.bump, r.config.moduleRadiusMeters / Math.SQRT2, r.config.wheelRadiusMeters))} in under it to roll over without touching.` : ""}`;
      });
      return text(
        [
          `Field: ${s2(p.field.lengthMeters)} x ${s2(p.field.widthMeters)} m, measured from its centre, blue's wall at +x. Paths are drawn for red, whose wall is at -x; blue's side is the same turned round.`,
          `Points: ${named(p).map((s) => `"${s.name}" (${s.kind === "point" ? "their own" : s.kind}) at ${s2(s.x)}, ${s2(s.y)}, facing ${((s.heading * 180) / Math.PI).toFixed(0)} degrees`).join("; ")}.`,
          `In the way: ${p.field.obstacles.map((o) => o.name).join("; ") || "nothing"}.`,
          `Gaps on red's side (${gapsOf(p.field, 3).length - gaps.length} more on blue's):`,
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
      .describe(`${what} Names of points, or poses: metres from the field's centre with blue's wall at +x, and degrees. Paths are for the red alliance, at -x; the robot turns them for blue.`);

  registerAppTool(
    server,
    "find_cycles",
    {
      title: "Find the fastest cycle",
      description:
        "Answers \"what's our fastest cycle?\" and \"how long is a cycle from the middle?\". Plans every score-to-pickup-and-back cycle between the given points with Myelin's planner, drives each in simulation with the robot's own follower (choosing how fast to take a bump), ranks them by that, and shows the best on the field in a viewer that plays them in 2D and 3D. Takes about ten seconds for the whole field.",
      inputSchema: z.object({
        pickup: spotList("Where to pick up. Left out: every pickup on the field. The middle is \"upper middle\", \"middle\" and \"lower middle\"."),
        score: spotList("Where to score from. Left out: every point to score from."),
        pickup_seconds: z.number().min(0).max(30).optional().describe("Time stopped to pick up. Left out: what was last used, or 1"),
        score_seconds: z.number().min(0).max(30).optional().describe("Time stopped to score. Left out: what was last used, or 1.5"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: VIEWER } },
    },
    async (a) => {
      try {
        const project = await current();
        const known = named(project);
        const field = usual(project);
        const stops = { pickup: a.pickup_seconds ?? board().pickupSeconds, score: a.score_seconds ?? board().scoreSeconds };
        if (page) await link.change(() => ({ pickupSeconds: stops.pickup, scoreSeconds: stops.score }));
        await link.busy("Finding the fastest cycle");
        const found = findCycles(a.score ? pickSpots(a.score, known) : field.score, a.pickup ? pickSpots(a.pickup, known) : field.pickup, setupFor(project));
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
            ...crossingNotes(found.cycles.flatMap((c) => [c.out, c.back]), project.robot),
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
        "Answers \"what's our fastest auto?\", \"how long do three cycles in a row take?\" and \"what's the quickest way through these points?\". For the best auto in the time there is, leave the stops out: it finds the one that picks up the most fuel, from the starting line, less what partners pick up. " +
        SEASON.pieces.inWords +
        " It goes straight for its first pickup, in the middle of the field, and scores what it starts with along with that. Or give the stops in order, the start first; where a stop has several points, it picks the ones that make the whole route quickest. Plans and simulates each drive as find_cycles does, gives the best route from each place it can start, and shows them on the field in the viewer. Stops fully at each stop. Takes about ten seconds with every point allowed.\n\nWith partners, it plans ours round their autos (\"an auto that works with 7166 and 8608\"): the most fuel without touching them as tracked, and one that is sure to keep clear if that isn't, by waiting at a stop, or another point or way through. It says what that costs, when robots would or only could touch, and plays all three together. Takes up to 20 seconds.",
      inputSchema: z.object({
        stops: z
          .array(
            z.object({
              at: z
                .union([z.enum(["any score", "any pickup"]), spot, z.array(spot).min(1).max(12)])
                .describe("\"any score\", \"any pickup\", one point, or a list to pick the quickest from. Points are names, or poses as in find_cycles."),
              seconds: z.number().min(0).max(30).optional().describe("Time stopped there. Left out: the times last used, or 1 s at a pickup and 1.5 s at a point to score from; 0 s anywhere else"),
            }),
          )
          .min(2)
          .max(24)
          .optional()
          .describe("In order. The first is where the robot starts; its seconds count, for shooting before it drives off."),
        no_repeats: z.boolean().optional().describe("Go to no pickup or other point twice, so with several allowed it also finds the best order. Points to score from may repeat."),
        limit_seconds: z.number().min(1).max(180).optional().describe("Time there is, such as the length of auto: says whether it fits, or how far it gets. With no stops and left out: what was last used, or 20"),
        any_first: z.boolean().optional().describe("With no stops: the first pickup can be anywhere. Left out, it is in the middle of the field, to get to the game pieces there before other teams, unless that costs fuel"),
        preload: z.number().int().min(0).max(MOST_PRELOAD).optional().describe("Fuel our robot starts with. Left out: 8, the most allowed"),
        hopper: z.number().min(1).max(500).optional().describe("Fuel the robot holds, for the best auto. Left out: what describe_robot was told, or 60"),
        pickup_seconds: z.number().min(0).max(30).optional().describe("With no stops: time to fill up from empty, if they say. Less fuel takes less. Left out: 10 fuel a second"),
        score_seconds: z.number().min(0).max(30).optional().describe("With no stops: time to score a full load. Left out: at the rate in describe_robot, or 4.6 fuel a second"),
        partners: z
          .array(
            z.object({
              name: z.string().describe("What to call it, such as its team number"),
              scouted: scoutedShape,
              path: z.array(z.array(z.number())).optional().describe("Instead of scouted: [[seconds from the start of auto, x, y, off], ...], metres from the field's centre with our own alliance's wall at -x, and about how far from there it may really be. Pass it on as scouting gave it"),
              mirrored: z.boolean().optional().describe("It runs the same auto from the other side: y is negated"),
              length_inches: z.number().optional().describe("With bumpers. Left out: our robot's size"),
              width_inches: z.number().optional(),
              fuel: burstsShape,
            }),
          )
          .optional()
          .describe("Our alliance partners' autos, at most 2, to keep clear of. Our robot then starts over its starting line, where neither of them does"),
        try_mirrored: z.boolean().optional().describe("With partners: try each as given and mirrored, in every mix, and rank them. Only a mix those teams can run is any use, so ask them"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: VIEWER } },
    },
    async (a) => {
      try {
        const project = await current();
        const known = named(project);
        const b = board();
        const once = a.no_repeats ?? b.once;
        const anyFirst = a.any_first ?? false;
        const our = ourLoad(a);
        const hopper = our.hopper ?? USUAL_HOPPER;
        const limit = a.limit_seconds ?? (a.stops ? undefined : b.limitSeconds);
        const stopped = { ...(a.stops ? { score: b.scoreSeconds, pickup: b.pickupSeconds } : fullLoad(hopper, a.pickup_seconds, our.score_seconds)), point: 0 };
        const preload = a.preload ?? MOST_PRELOAD;
        const stops = a.stops?.map(({ at, seconds }): RouteStop => {
          const places = at === "any score" || at === "any pickup" ? usual(project)[at === "any score" ? "score" : "pickup"] : pickSpots(Array.isArray(at) ? at : [at], known);
          return places.map((s) => ({ spot: s, seconds: seconds ?? stopped[s.kind] }));
        });
        if (page) await link.change(() => ({ once, ...(limit === undefined ? {} : { limitSeconds: limit }) }));
        await link.busy("Finding the fastest route");
        const field = usual(project);
        if (a.partners?.length) {
          const goal: Goal = stops ? { kind: "stops", stops } : { kind: "auto", score: field.score, pickup: field.pickup, seconds: stopped, limit: limit!, anyFirst, hopper, preload };
          return await beside(project, goal, our, partnersIn(await withScouted(a.partners, project), project), once, a.try_mirrored ?? false, limit);
        }
        const found = stops ? findRoutes(stops, setupFor(project), once) : findAuto(field.score, field.pickup, stopped, limit!, setupFor(project), once, anyFirst, hopper, preload);
        const best = found.routes.slice(0, MOST_ROUTES);
        if (best.length === 0) throw new Error(`No route works. ${found.failed.join(". ")}${found.failed.length > 0 ? "." : ""}`);
        const root = open?.files.root ?? null;
        const ids = await Promise.all(best.map((r) => store.put(`route-${randomUUID()}`, pack({ paths: [...new Set(r.legs)].map((l) => l.spec), root } satisfies Kept))));
        const rows = best.flatMap((r, i) => [
          `${i + 1}. ${r.stops.map((s) => s.spot.name).join(" > ")}: ${s2(r.driveSeconds)} s driving, ${s2(r.seconds)} s in all [${ids[i]}]`,
          `   ${drives(r)}${limit === undefined ? "" : ` ${within(r, limit)}`}${stops ? "" : `${firstAt(r)} ${inTime(r, limit!) ? scores(r, our) : NOT_DONE}`}`,
        ]);
        return await shown(
          viewData(project, "Fastest routes", best.map((r, i) => routeItem(ids[i]!, r)), pointsOf(best.flatMap((r) => r.stops.map((s) => s.spot)))),
          [
            `${stops ? "The fastest route from each start, fastest first" : "The auto that picks up the most fuel from each start, best first"} (the ids in brackets are in the viewer, and save_paths takes them):`,
            ...rows,
            ...(found.failed.length > 0 ? [`Left out: ${[...new Set(found.failed)].join("; ")}.`] : []),
            robotLine(project),
            ...(stops ? [] : [onLine(project, anyFirst), fuelLine(our)]),
            `Assumes these stops: ${[...new Set(best.flatMap((r) => r.stops.slice(stops ? 0 : 1).map((s) => `${s2(s.seconds)} s at ${s.spot.name}`)))].join(", ")}. Every drive starts and ends at rest, and nobody is in the way.`,
            ...crossingNotes(best.flatMap((r) => r.legs), project.robot),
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
    "compare_autos",
    {
      title: "Run teams' autos together",
      description:
        "Runs autos teams already have together, in every combination and from either side: which score the most, and where any two robots would touch. Give 2 or 3 robots; each is one team, a list of teams, particular autos, a path, or anyone at the event when nothing is given. So three teams are a match, one or two teams and an open robot rank whose auto fits with them, and an open robot with a list ranks only that list. Autos are from FRC Vision Scout's tracking. Also finds small changes, a wait or the other side, that free a set scoring more. To show the user one set, give each robot one auto by id, with its side and any wait. Shows the best sets playing on the field. Autos only, which are a small part of a match: who to pick starts from team_map with no teams. Takes seconds.",
      inputSchema: z.object({
        event: z.string().optional().describe("Its code on The Blue Alliance, such as 2026mimas. Not needed with only ids or paths"),
        robots: z
          .array(
            z.object({
              teams: z.array(z.union([z.string(), z.number()])).min(1).optional().describe("The teams this robot may be. Left out, with no autos or path: anyone at the event"),
              autos: z.array(z.string()).min(1).optional().describe("Only these autos, by id from scouted_autos"),
              path: z.array(z.array(z.number())).optional().describe("An auto of one team in teams that wasn't tracked, as in find_route's partners"),
              fuel: z.number().min(0).max(500).optional().describe("What path scores"),
              min_runs: z.number().int().min(1).optional().describe("Only autos run in this many matches or more"),
              side: z.enum(["either", "as_run", "other"]).optional().describe("Where it may run each auto from. either: also mirrored, from the other side (the default). as_run: only as its id has it. other: only mirrored"),
              wait: z.number().min(0).max(MOST_WAIT).optional().describe("It waits this many seconds before it starts. Left out: 0"),
            }),
          )
          .min(2)
          .max(3),
        leave_out: z.array(z.union([z.string(), z.number()])).optional().describe("Teams not to use in an open place, such as those already picked"),
        rank_by: z.enum(["fuel", "low", "room", "runs"]).optional().describe("fuel: the most scored, usually (the default). low: the most on their worst day. room: the furthest apart. runs: the autos run the most often"),
        allow: z.enum(["clear", "close", "brief", "collides"]).optional().describe("The most trouble shown. clear: never near enough to touch. close: only their corners could. brief: they touch for a second or less (the default). collides: everything"),
        each_mix: z.boolean().optional().describe("Every combination by itself. Left out: with one team in each place every combination, or else only the best for each set of teams"),
        show: z.number().int().min(1).max(30).optional().describe("How many sets to list. Left out: 5, or 12 with an open place"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
      _meta: { ui: { resourceUri: VIEWER } },
    },
    async (a) => {
      try {
        const project = await current();
        const found = a.event ? await scout.event(a.event, project.field) : null;
        const need = () => {
          if (!found) throw new Error("Which event? Give its code, such as 2026mimas, to look teams up");
          return found;
        };
        const out = new Set((a.leave_out ?? []).map(String));
        const fixed = new Set(a.robots.flatMap((r) => (r.teams?.length === 1 ? [String(r.teams[0])] : [])));
        const ran = new Map<string, RunAuto[]>();
        const unseen = new Set<string>();
        const autoOf = (x: ScoutedAuto) => asRun(x, project.robot, project.field);
        const of = (team: string) => {
          let autos = ran.get(team);
          if (!autos) ran.set(team, (autos = autosOf(need(), team).map(autoOf)));
          if (autos.length === 0) unseen.add(team);
          return autos;
        };
        const robots = await Promise.all(a.robots.map(async (r) => {
          const teams = r.teams?.map((t) => String(t).trim());
          let autos: RunAuto[];
          if (r.path) {
            if (teams?.length !== 1) throw new Error("A path is one team's auto: give that one team with it");
            autos = [{ id: `${teams[0]} as given`, team: teams[0]!, robot: partnersIn([{ name: teams[0]!, path: filledIn(r.path) }], project)[0]!, runs: 0, flipped: 0, scored: r.fuel === undefined ? null : { mid: r.fuel, low: r.fuel, high: r.fuel }, wait: 0 }];
          } else if (r.autos) autos = await Promise.all(r.autos.map(async (id) => autoOf(await scoutedAuto(id, project))));
          else autos = (teams ?? [...new Set(need().runs.map((x) => x.team))].filter((t) => !out.has(t) && !fixed.has(t))).flatMap(of);
          const often = autos.filter((x) => r.path || x.runs >= (r.min_runs ?? 1));
          if (often.length === 0) throw new Error(`No auto to use for ${teams ? inWords(teams) : "an open place"}${r.min_runs ? ` run ${r.min_runs} times or more` : ""}: ${autos.length > 0 ? "ask for fewer runs" : "none was seen well enough from the start"}`);
          // a path given by hand is where it will be, unless they say
          const side = r.side ?? (r.path ? "as_run" : "either");
          return often.flatMap((x) => [...(side === "other" ? [] : [x]), ...(side === "as_run" ? [] : [otherSide(x)])]).map((x) => later(x, r.wait ?? 0));
        }));
        const open = robots.filter((r) => new Set(r.map((x) => x.team)).size > 1).length;
        const mixes = robots.reduce((n, r) => n * r.length, 1);
        if (mixes > MOST_MIXES) throw new Error(`That is ${mixes.toLocaleString("en")} combinations, and ${MOST_MIXES.toLocaleString("en")} is the most: name teams for one robot, or give min_runs: 2`);
        const show = a.show ?? (open > 0 ? 12 : MOST_SHOWN);
        const { sets, untouched, fixes, counts } = runTogether({ robots, rankBy: a.rank_by ?? "fuel", allow: a.allow ?? "brief", oneEach: open > 0 && !a.each_mix, most: show });
        const total = counts.clear + counts.close + counts.brief + counts.collides;
        // with nothing that keeps out of each other's way, what does go wrong
        const least = sets.length > 0 ? [] : runTogether({ robots, rankBy: "least", allow: "collides", oneEach: false, most: 3 }).sets;
        const listed = sets.length > 0 ? sets : least;
        const calm = untouched ? [untouched] : [];
        const shownSets: { set: Together; fix?: Fix }[] = [...listed.slice(0, MOST_SHOWN).map((set) => ({ set })), ...calm.filter((t) => !listed.slice(0, MOST_SHOWN).includes(t)).map((set) => ({ set })), ...fixes.slice(0, MOST_FIXES).map((fix) => ({ set: fix.after, fix }))];
        const nameOf = (x: RunAuto) => `${partnerName(x.robot)}${x.wait > 0 ? ` after ${x.wait} s` : ""}`;
        const items = shownSets.map(({ set }) => trackedItem(`autos-${randomUUID()}`, set.autos.map((x) => `${nameOf(x)}${x.runs > 0 ? ` ${x.id.split("/")[2]}` : ""}`).join(", "), set.autos.some((x) => x.scored) ? `${Math.round(set.fuel)} fuel` : "", set.autos.map((x) => x.robot), meetingsAmong(set))).map((item, i): ViewItem => {
          const { autos } = shownSets[i]!.set;
          const events = new Set(autos.map((x) => (x.runs > 0 ? x.id.split("/")[0]! : "")));
          const [event] = events;
          return event && events.size === 1 ? { ...item, lineup: { event, slots: autos.map(slotOf) } } : item;
        });
        const inFull = (x: RunAuto) => `${nameOf(x)} [${x.id}], ${x.runs > 0 ? `run ${x.runs === 1 ? "once" : `${x.runs} times`}${x.flipped === x.runs ? ", never from this side" : x.flipped > 0 ? `, ${x.runs - x.flipped} from this side` : ""}` : "as given"}, ${x.scored ? `${Math.round(x.scored.mid)} fuel (${Math.round(x.scored.low)} to ${Math.round(x.scored.high)})` : "shots not tracked"}${x.runs > 0 && hardlyMoves(x) ? ", hardly moved" : ""}`;
        const rows = (t: Together, i: number) => [
          `${i + 1}. About ${Math.round(t.fuel)} fuel, ${{ clear: "clear", close: "close", brief: "a brief touch", collides: "collides" }[t.verdict]}: ${t.autos.map(inFull).join("; ")}.`,
          ...(i < MOST_SHOWN ? [...troubleIn(t), ...sharedIn(t)].map((l) => `   ${l}`) : []),
        ];
        const fixRow = ({ before, after, who, wait, mirrored }: Fix) =>
          `- ${before.autos.map((x) => `${partnerName(x.robot)} [${x.id}]`).join(", ")}: ${before.pairs.filter((p) => p.verdict === "collides").map((p) => `${before.autos[p.of[0]]!.team} and ${before.autos[p.of[1]]!.team} ${p.sameStart ? "start in the same place" : `collide at ${p.from.toFixed(1)} s`}`).join(", ")}. If ${before.autos[who]!.team} ${mirrored ? "runs its auto from the other side" : `waits ${wait} s before it starts`}, they don't${after.verdict === "close" ? ", but come close" : ""}, and score about ${Math.round(after.fuel)}.`;
        return await shown(
          viewData(project, `Autos together: ${open > 0 ? found!.event : inWords(robots.map((r) => r[0]!.team))}`, items, []),
          [
            `${total.toLocaleString("en")} ${total === 1 ? "combination" : "combinations"} of the autos they have: ${counts.clear.toLocaleString("en")} clear, ${counts.close.toLocaleString("en")} close (only corners could touch), ${counts.brief.toLocaleString("en")} touch for a second or less, ${counts.collides.toLocaleString("en")} collide for longer.`,
            sets.length > 0 ? `${open > 0 && !a.each_mix ? "The best for each set of teams" : "The best"}, by ${RANKED[a.rank_by ?? "fuel"]}:` : `In all of them two robots are in the same place for more than a second${fixes.length > 0 ? "" : ", and no wait or change of side by one robot frees them: one needs another auto"}. The least in each other's way:`,
            ...listed.flatMap(rows),
            ...calm.flatMap((t) => ["The best that never touches:", ...rows(t, 0).map((l) => l.replace(/^1\./, "-"))]),
            ...(fixes.length > 0 ? ["", sets.length > 0 ? "These collide now, and would score more with one change:" : "One change frees these:", ...fixes.slice(0, MOST_FIXES).map(fixRow)] : []),
            "",
            ...(unseen.size > 0 ? [`No auto seen well enough from the start: ${[...unseen].join(", ")}.`] : []),
            ...(robots.length === 2 ? ["This is two robots, so the card has no third: give another as {} for the whole alliance."] : []),
            "Each fuel is the average of that auto's runs from either side, and their least and most. Tracked by software from video: it reads low in auto, positions are about 0.4 m out, and some team numbers are wrong. An auto run once may have been a lucky or a broken one. Of pairs that really played together 3 to 4% touch by this, most for a second or less, and of any two autos about 30%. It is what they have run before: ask the teams what they will run.",
          ].join("\n"),
        );
      } catch (e) {
        return text(why(e), true);
      }
    },
  );

  registerAppTool(
    server,
    "plan_alliance",
    {
      title: "Plan a whole alliance's autos",
      description:
        "Plans the autos of two or three alliance partners together, for the most fuel the alliance scores with no two robots touching. Each robot either keeps the auto it was scouted with (new_auto: false, with its path) or gets a new one (new_auto: true), for a team that can make autos on the spot with PathPlanner or Choreo. Robots share the depot, the outpost and the middle, which run out, and start apart on the line. Gives each new auto's stops with times, poses and waypoints to type in, when any two robots would or could touch, and what it assumed, and plays each in the viewer. It finds a good set, not one proven best. Takes up to a minute.",
      inputSchema: z.object({
        robots: z
          .array(
            z.object({
              name: z.string().min(1).describe("Its team number"),
              ours: z.boolean().optional().describe("This is the user's own robot: the one the other tools plan with, on Myelin"),
              new_auto: z.boolean().describe("True: plan it a new auto. False: it runs the one in path"),
              scouted: scoutedShape,
              path: z.array(z.array(z.number())).optional().describe("Instead of scouted: its auto as in find_route's partners. One of the two is needed with new_auto false"),
              mirrored: z.boolean().optional().describe("It runs the scouted auto from the other side"),
              fuel: burstsShape,
              getsThrough,
              trench: z.boolean().optional().describe("The team's own word on whether it fits the trench: goes before what was seen"),
              bump: z.boolean().optional().describe("The team's own word on whether it climbs the bump"),
              robot: z.object(robotShape).optional().describe("What is known of it. Left out: the editor's default robot"),
              max_speed: z.number().min(0.5).max(20).optional().describe("Never planned faster than this, m/s"),
              hopper: z.number().min(1).max(500).optional().describe("Fuel it holds. Left out: the most it scored in one burst by fuel, or 60"),
              preload: z.number().int().min(0).max(MOST_PRELOAD).optional().describe("Fuel it starts with. Left out: 8"),
              pickup_seconds: z.number().min(0).max(30).optional().describe("Time to fill up from empty: less fuel takes less. Left out: 10 fuel a second"),
              score_seconds: z.number().min(0).max(30).optional().describe("Time to score a full load. Left out: as it shot in fuel, or 32 fuel in 7 s"),
              tool: z.enum(TOOLS).optional().describe("What it follows paths with. Left out: pathplanner, or myelin for ours"),
            }),
          )
          .min(2)
          .max(3),
        limit_seconds: z.number().min(1).max(180).optional().describe("The time an auto has. Left out: what was last used, or 20"),
        keep_clear: z.boolean().optional().describe("Rather score less than have two robots pass near enough that they could touch if one is off or late"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: VIEWER } },
    },
    async (a) => {
      try {
        const project = await current();
        const b = board();
        const limit = a.limit_seconds ?? b.limitSeconds;
        const field = usual(project);
        const robots = await withScouted(a.robots, project);
        const names = robots.map((r) => r.name.trim().toLowerCase());
        if (new Set(names).size < names.length) throw new Error("Two robots have the same name: give each its own");
        if (robots.filter((r) => r.ours).length > 1) throw new Error("Only one robot is ours");
        if (!robots.some((r) => r.new_auto)) throw new Error("No robot gets a new auto, so there is nothing to plan: set new_auto for those whose team can make one");
        const pathless = robots.find((r) => !r.new_auto && !r.path);
        if (pathless) throw new Error(`"${pathless.name}" keeps its auto, so give it a scouted auto or its path, or new_auto: true`);
        const asScouted = (r: (typeof robots)[number]) => partnersIn([{ name: r.name, path: r.path!, mirrored: r.mirrored, length_inches: r.robot?.length_inches, width_inches: r.robot?.width_inches, fuel: r.fuel }], project)[0]!;
        const fixed = robots.filter((r) => !r.new_auto).map(asScouted);
        const assumed: string[] = [];
        const members = robots.filter((r) => r.new_auto).map((r): Member => {
          const base = setupFor(project);
          const own = answersIn(r.robot ?? {});
          const robot = robotFrom(own, r.ours ? project.robot : DEFAULT_ROBOT_SETTINGS);
          const fitsTrench = r.trench ?? own.fitsTrench ?? (r.ours ? base.fitsTrench : undefined);
          const ours = r.ours ? ourLoad({ hopper: r.hopper, score_seconds: r.score_seconds }) : { hopper: r.hopper, score_seconds: r.score_seconds };
          const most = Math.max(0, ...(r.fuel ?? []).map((f) => f.scored));
          const hopper = ours.hopper ?? (most > 0 ? Math.max(1, Math.round(most)) : USUAL_HOPPER);
          // its bursts say how it shoots, whoever it is; what was last used on the Plan page is ours
          const shoots = shootsPerSecond(r.fuel ?? []) ?? undefined;
          const usualTimes = { pickup: hopper / PICKUP_PER_SECOND, score: hopper / (shoots ?? SCORE_PER_SECOND) };
          const seconds = r.ours ? fullLoad(hopper, r.pickup_seconds, ours.score_seconds ?? (shoots && usualTimes.score)) : { pickup: r.pickup_seconds ?? usualTimes.pickup, score: r.score_seconds ?? usualTimes.score };
          const rate = (s: number) => (s > 0 ? `${(hopper / s).toFixed(1)} fuel a second` : "no time at all");
          const tool = r.tool ?? (r.ours ? "myelin" : "pathplanner");
          const missing = (["lengthInches", "weightPounds", "driveGearRatio"] as const).filter((k) => own[k] === undefined).map((k) => ({ lengthInches: "size", weightPounds: "weight", driveGearRatio: "gearing" })[k]);
          assumed.push(
            `${r.name}: ${[
              ...(r.ours ? [] : [`${missing.length > 0 ? `the editor's default ${inWords(missing)}, so ` : ""}${robotInWords(robot)}`]),
              ...(ours.hopper === undefined ? [most > 0 ? `${hopper} fuel a load, the most it was seen to score in one burst` : `${hopper} fuel a load (most hold 40 to 80)`] : []),
              ...(r.preload === undefined ? [`${MOST_PRELOAD} fuel to start with`] : []),
              ...(r.pickup_seconds === undefined ? [`picks up ${rate(seconds.pickup)}`] : []),
              ...(ours.score_seconds === undefined ? [`shoots ${rate(seconds.score)}${shoots ? ", as in its tracked bursts, which may have been slowed by collecting" : ""}`] : []),
              ...(r.tool === undefined ? [`paths with ${TOOL_NAMES[tool]}`] : []),
            ].join("; ") || "nothing, all given"}.`,
          );
          const { defaults } = base;
          return {
            name: r.name, tool, hopper, preload: r.preload ?? MOST_PRELOAD,
            setup: { ...base, robot, fitsTrench, defaults: { ...defaults, maxMetersPerSecond: Math.min(defaults.maxMetersPerSecond, r.max_speed ?? Infinity) } },
            trench: canIt("trench", fitsTrench, r.getsThrough),
            bump: canIt("bump", r.bump ?? (robot.bump ? true : undefined), r.getsThrough),
            seconds,
            score: field.score, pickup: field.pickup,
          };
        });
        await link.busy("Planning the alliance's autos");
        const made = planAlliance(members, fixed, limit, a.keep_clear ?? false, ALLIANCE_SECONDS);
        const root = open?.files.root ?? null;
        const ids = await Promise.all(made.planned.map(({ route }) => store.put(`route-${randomUUID()}`, pack({ paths: [...new Set(route.legs)].map((l) => l.spec), root } satisfies Kept))));
        const isOurs = (name: string) => robots.some((r) => r.ours && r.name === name);
        const items = made.planned.map((p, i): ViewItem => {
          const ours = isOurs(p.member.name);
          const others = [...made.planned.filter((q) => q !== p).map((q) => q.robot), ...fixed];
          const item = routeItem(ids[i]!, p.route, { title: `${p.member.name}, ${Math.round(p.fuel)} fuel`, partners: others, meetings: meetingsOf(p.route, p.member.setup.robot, others), ...(ours ? {} : { whatIf: { row: 0, column: i, robot: p.member.setup.robot, parked: [] } }) });
          // another team's path isn't for our robot project
          return ours ? item : { ...item, legs: item.legs.map((l) => ({ ...l, save: null })) };
        });
        const scouted = fixed.map((p) => ({ name: p.name, by: scoredBy(p) }));
        const unknown = scouted.filter((s) => !s.by).map((s) => s.name);
        const whole = made.fuel + scouted.reduce((n, s) => n + (s.by?.scored ?? 0), 0);
        const before = robots.map((r) => (r.path && r.fuel?.length ? scoredBy(asScouted(r)) : null));
        const legs = made.planned.flatMap((p) => p.route.legs);
        const gone = goneTo(fixed);
        return await shown(
          viewData(project, `Alliance: ${inWords(robots.map((r) => r.name))}`, items, pointsOf(made.planned.flatMap((p) => p.route.stops.map((s) => s.spot)))),
          [
            `The alliance should score about ${Math.round(whole)} fuel in ${limit} s${unknown.length > 0 ? `, without ${inWords(unknown)}, whose shots weren't tracked` : ""}. ${made.touching > 0 ? "Some robots would touch: no way was found that they don't." : made.near > 0 ? "No two robots touch if all run as planned, but some could if one is off or late: keep_clear looks for a way that they can't." : "No two robots come near enough to touch, also if one is half a second out."}`,
            ...(before.every((s) => s !== null) ? [`With everyone's scouted autos it is about ${Math.round(before.reduce((n, s) => n + s!.scored, 0))} (${Math.round(before.reduce((n, s) => n + s!.low, 0))} to ${Math.round(before.reduce((n, s) => n + s!.high, 0))}), as tracked, misses left out. The plan counts every shot as scored, so it flatters the new autos.`] : []),
            `The best found, not proven best: each robot was planned round the others, in ${made.orders.tried} of ${made.orders.of} ${made.orders.of === 1 ? "order" : "orders"}${made.orders.tried < made.orders.of ? " before time ran out" : ""}, then again while it helped.`,
            "The ids in brackets are in the viewer:",
            ...made.planned.map((p, i) => `${i + 1}. ${rowOf(p, ids[i]!)}`),
            ...scouted.map((s) => `- ${s.name}, its scouted auto: ${s.by ? `about ${Math.round(s.by.scored)} fuel (${Math.round(s.by.low)} to ${Math.round(s.by.high)})` : "its shots weren't tracked"}`),
            "Any two robots:",
            ...meetingsIn(made),
            ...unsureIn(made.planned),
            ...bumpNotes(made.planned, (name) => robots.some((r) => r.name === name && (r.robot?.intake_side ?? (r.ours ? answers.intakeSide : undefined)) !== undefined)),
            ...(Object.keys(gone.taken).length > 0 ? [`Taken to be picked up by the scouted autos, roughly: ${Object.entries(gone.taken).map(([place, n]) => `${n} at the ${place}`).join(", ")}.`] : []),
            "",
            "To type in: metres from the corner at the right of their own wall, as PathPlanner and Choreo drew a blue auto through 2026, and degrees, 0 away from that wall. Check that the start shows on the starting line. A wait is part of a stop's time.",
            ...made.planned.filter((p) => !isOurs(p.member.name)).flatMap((p) => handoutOf(p, project.field)),
            "",
            ...(made.failed.length > 0 ? [`Left out: ${made.failed.join("; ")}.`] : []),
            ...(made.planned.some((p) => isOurs(p.member.name)) ? [robotLine(project)] : []),
            "Assumed, so ask each team:",
            ...assumed.map((x) => `- ${x}`),
            ...toolLine(made.planned),
            `${SEASON.pieces.inWords} Misses and what opponents do aren't counted. ${IT_MOVES}`,
            ...(legs.some((l) => l.crosses.includes("bump")) ? ["Times over the bump are simulated, with a guess at how springy each robot is."] : []),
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
    "team_map",
    {
      title: "Look at teams at an event",
      description:
        "How teams did at an event. With no teams, the place to start for any question about them (who is best, who to pick, who played defense and whether it slowed anyone, how one compares): a table of every team over its whole matches, with fuel in auto and teleop, how much its matches differ, passes, likely defense, teleop fuel facing it and not, and the playoff alliances. With up to 6 teams, a closer look: where' robots spend their time at an event, the trips they make the most, the gaps they go through, and where they shoot and pass from, in auto and in teleop, from FRC Vision Scout's public tracking of match videos. Shows the user each team's heat map, trips and shots on the field. For scouting partners or opponents, and for who gets in whose way. The first look at an event downloads it, about 40 MB.",
      inputSchema: z.object({
        event: z.string().describe("Its code on The Blue Alliance, such as 2026mimas"),
        teams: z.array(z.union([z.string(), z.number()])).max(6).optional().describe("Team numbers, such as the six in a match. Left out: every team, in a table"),
        matches: z.array(z.string()).min(1).optional().describe("Only these matches, such as qm12 or sf3m1. Left out: all of them"),
        defense: z.enum(["all", "neither", "played", "faced"]).optional().describe("Only the matches where the team likely played defense (played), an opponent likely did (faced), or neither did. Left out: all"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
      _meta: { ui: { resourceUri: VIEWER } },
    },
    async ({ event, teams, matches, defense = "all" }) => {
      try {
        const project = await current();
        const found = await scout.event(event, project.field);
        const only = matches && new Set(matches.map((m) => m.trim().toLowerCase()));
        const drives = drivesWhen(found.drives, defense, project.field).filter((d) => !only || only.has(d.match));
        if (!teams?.length) {
          const inMatches = only ? found.drives.filter((d) => only.has(d.match)) : found.drives;
          if (inMatches.length === 0) return text(`No team was seen at ${found.event}${only ? ` in ${inWords([...only])}` : ""}.`, true);
          return text(tableWords(found, eventTable(inMatches, found.results, project.field), only && [...only]));
        }
        const asked = [...new Set(teams.map((t) => String(t).trim()))];
        const maps = asked.map((t) => teamMap(t, drives, project.field)).filter((m) => m.matches.length > 0);
        const missing = asked.filter((t) => !maps.some((m) => m.team === t));
        const which = { all: "", neither: "without defense", played: "where it likely played defense", faced: "where an opponent likely played defense" }[defense];
        const where = `${only ? ` in ${inWords([...only])}` : ""}${which && ` in a match ${which}`}`;
        if (maps.length === 0) return text(`${inWords(missing)} ${missing.length === 1 ? "wasn't" : "weren't"} seen at ${found.event}${where}. Teams seen there: ${[...new Set(found.drives.map((d) => d.team))].sort((a, b) => Number(a) - Number(b)).join(", ")}.`, true);
        const view = await store.put(`view-${randomUUID()}`, pack({ heading: `${found.event}${only ? `, ${inWords([...only])}` : ""}${which && `, matches ${which}`}`, maps, project: { field: project.field, robot: project.robot, settings: project.settings, namedPoints: [] } } satisfies MapsData));
        await store.tidy();
        return text([
          `${found.event}, from FRC Vision Scout${found.changed ? `, as of ${found.changed.slice(5, 16)}` : ""}.${which && ` Only matches ${which}.`}`,
          ...maps.flatMap(mapWords),
          ...(missing.length > 0 ? ["", `Not seen${where}: ${missing.join(", ")}.`] : []),
          "",
          "Upper is the left of a driver behind their own wall, on either alliance. Tracked by software from video: positions may be off by about 0.4 m, some team numbers are wrong, and shots are only those it could tell the purpose of. Trips are from leaving their own end until back in it. Most teams mix their trips in teleop, so the top one is a habit, not a plan. Fuel is their estimate; nothing says which shots went in, so there is no accuracy to give. Defense is a guess: 30% or more of teleop in the other end with few shots and passes, not checked against video. Who was being defended isn't known, only that an opponent likely played it in the match.",
          `(Shown to the user in ${view}.)`,
        ].join("\n"));
      } catch (e) {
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
        `Tries any changes to the robot, the field or the job side by side, and says what each changes and why: "a small light robot or a big heavy one?", "what if someone parks on the upper bump?", "what if we're too tall for the trench?", "what does a slower intake cost us?", "which gearing should we run?". Give up to ${MOST_WHAT_IFS} what-ifs, each with only what differs from the user's robot as it is, which goes first. Each has its own robot, so nothing else changes. Every one is planned and driven in simulation on the same trips, may use the best paths the others found, and shows on a table where the user can play each. For ways to be blocked, use look_at_field's gap names. Takes a few seconds for each what-if, up to a minute in all.`,
      inputSchema: z.object({
        what_ifs: z
          .array(
            z.object({
              name: z.string().min(1).max(60).describe("Short and plain, such as \"Upper bump blocked\": the user sees it"),
              robot: z.object(robotShape).optional().describe("Only what differs from the user's robot"),
              tired_battery: z.boolean().optional().describe("On a battery that sags"),
              blocked: z.array(z.union([z.string(), z.object({ x: z.number(), y: z.number() })])).max(8).optional().describe("Where another robot, the user's size, is parked and doesn't move: a gap's or point's name, or a place in metres"),
              pickup: z.array(z.string()).min(1).max(12).optional().describe("Picks up only at these points, by name"),
              score: z.array(z.string()).min(1).max(12).optional().describe("Scores only from these points, by name"),
              pickup_seconds: z.number().min(0).max(30).optional(),
              score_seconds: z.number().min(0).max(30).optional(),
              hopper: z.number().min(1).max(500).optional().describe("Fuel it holds, for the best auto"),
              max_speed: z.number().min(0.1).max(20).optional().describe("Never planned faster than this, m/s"),
              max_acceleration: z.number().min(0.1).max(50).optional().describe("Never planned harder than this, m/s2"),
            }),
          )
          .max(MOST_WHAT_IFS)
          .optional(),
        module: z.enum(MODULE_IDS).optional().describe("Also try every drive ratio this swerve module is sold with, by the maker's own table, each as a what-if"),
        tired_battery: z.boolean().optional().describe("Drive all of them, the first too, on a battery that sags"),
        on: z.enum(["pickups", "auto"]).optional().describe("What each drives: the quickest trip to every pickup and back, or the best auto in the time, from the starting line. Left out: every pickup. Not used with stops"),
        any_first: z.boolean().optional().describe("With auto: its first pickup can be anywhere, not only in the middle"),
        hopper: z.number().min(1).max(500).optional().describe("Fuel the robot holds, for the best auto. Left out: what describe_robot was told, or 60"),
        stops: z.array(z.union([z.enum(["any score", "any pickup"]), z.string()])).min(2).max(24).optional().describe("Or a route to drive with each: points by name in order, the start first"),
        limit_seconds: z.number().min(1).max(180).optional().describe("The time an auto has. Left out: what was last used, or 20"),
        with_current: z.boolean().optional().describe("False leaves the robot as it is out, and the first what-if is what the rest are measured against. For a team with no robot yet"),
        pickup: spotList("The pickups for all of them. Left out: as in find_cycles."),
        score: spotList("The points to score from for all of them. Left out: as in find_cycles."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: VIEWER } },
    },
    async (a) => {
      try {
        const project = await current();
        const known = named(project);
        const b = board();
        const module = a.module && moduleById(a.module);
        const own = readWhatIfs(
          (a.what_ifs ?? []).map((w) => ({
            name: w.name, robot: answersIn(w.robot ?? {}), tired: w.tired_battery, blocked: w.blocked, pickup: w.pickup, score: w.score,
            pickupSeconds: w.pickup_seconds, scoreSeconds: w.score_seconds, hopper: w.hopper, maxMetersPerSecond: w.max_speed, maxMetersPerSecondSquared: w.max_acceleration,
          })),
        );
        const whatIfs = [...own, ...gearWhatIfs(a.module ?? "")];
        const withCurrent = a.with_current ?? true;
        if (whatIfs.length > MOST_WHAT_IFS) throw new Error(`That is ${whatIfs.length} what-ifs with the module's ratios, and ${MOST_WHAT_IFS} is the most at once: compare the gearing by itself.`);
        if (whatIfs.length + (withCurrent ? 1 : 0) < 2) throw new Error("There is nothing to compare: give what_ifs, or a module.");
        const on = a.on ?? "pickups";
        const limit = a.limit_seconds ?? b.limitSeconds;
        const field = usual(project);
        const our = ourLoad({ hopper: a.hopper });
        const seconds = on === "auto" && !a.stops ? fullLoad(our.hopper ?? USUAL_HOPPER, undefined, our.score_seconds) : { score: b.scoreSeconds, pickup: b.pickupSeconds };
        const cases = casesOf(whatIfs, withCurrent, setupFor(project), { all: known, score: a.score ? pickSpots(a.score, known) : field.score, pickup: a.pickup ? pickSpots(a.pickup, known) : field.pickup }, seconds, a.tired_battery, our.hopper);
        const job: Job = a.stops
          ? { kind: "stops", once: false, stops: a.stops.map((at): RouteStop => (at === "any score" || at === "any pickup" ? usual(project)[at === "any score" ? "score" : "pickup"] : pickSpots([at], known)).map((s) => ({ spot: s, seconds: { ...seconds, point: 0 }[s.kind] }))) }
          : on === "auto" ? { kind: "auto", limit, once: b.once, anyFirst: a.any_first ?? false } : { kind: "pickups" };
        if (page) await link.change(() => ({ limitSeconds: limit }));
        await link.busy(`Comparing ${whatIfs.length} ${whatIfs.length === 1 ? "what-if" : "what-ifs"}`);
        const made = compare(cases, job);
        const { columns, rows, best, findings } = made.comparison;
        if (made.played.length === 0) throw new Error(`None of them can do it. ${made.failed.join(". ")}.`);
        const about = (c: Column) => `${c.name}${c.changes.length > 0 ? ` (${c.changes.join(", ")})` : ""}: planned to at most ${c.allowed.toFixed(1)} m/s, ${c.acceleration.most.toFixed(1)} m/s2 up to ${c.acceleration.upTo.toFixed(1)} m/s`;
        const routes = made.played.map((p) => p.route);
        return await shown(
          {
            ...viewData(project, "What if", whatIfItems(made), pointsOf(routes.flatMap((r) => r.stops.map((s) => s.spot)))),
            comparison: made.comparison,
          },
          [
            ...(best ? [best] : []),
            ...findings,
            "",
            ...columns.map((c, i) => `${i + 1}. ${about(c)}${c.cutOff > 0 ? `. Can't do ${c.cutOff} of them` : c.total === null ? "" : `. ${s2(c.total)} s in all`}.`),
            job.kind === "pickups" ? "Seconds for the quickest trip to each pickup and back, stops included, in the order above:" : "Seconds in all, stops included, in the order above:",
            ...rows.map((r) => `- ${r.label}: ${r.cells.map((c) => (c === null ? "not used" : c.seconds === null ? "no way" : `${s2(c.seconds)}${c.late ? `, too long for ${limit} s` : job.kind === "auto" ? ` with ${c.fuel} fuel from ${c.pickups} pickups` : ""}${c.why.length > 0 ? ` (${c.why.join("; ")})` : ""}`)).join(" | ")}`),
            ...(made.failed.length > 0 ? [`Left out: ${made.failed.join("; ")}.`] : []),
            robotLine(project),
            ...(job.kind === "auto" ? [onLine(project, a.any_first ?? false), fuelLine(our)] : []),
            ...(module ? [`${module.name}'s ratios are from ${module.source}.`] : []),
            `${a.tired_battery ? "All on a tired battery. " : ""}Assumes ${Number(s2(seconds.pickup))} s stopped to pick up and ${Number(s2(seconds.score))} s to score${job.kind === "auto" ? " a full load" : ""} where a what-if doesn't say. A parked robot never moves, and nobody else is in the way. Differences of ${SAME_SECONDS} s a trip or less mean nothing. To save a path, find it with find_cycles or find_route.${a.tired_battery || module || whatIfs.some((w) => w.tired) ? ` ${BATTERY_ASSUMES}` : ""}`,
            ...crossingNotes(routes.flatMap((r) => r.legs), project.robot),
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
  const ways = [...new Set([...c.out.crosses, ...c.back.crosses])].map((x) => (x === "bump" ? "over the bump" : "through the trench"));
  if (ways.length === 0) return "";
  const held = [["out", c.out.bumpLimit], ["back", c.back.bumpLimit]].flatMap(([way, v]) => (v === null ? [] : [`${v} m/s ${way}`]));
  return `, ${ways.join(" and ")}${held.length > 0 ? ` (held to ${held.join(", ")})` : ""}`;
}

const inWords = (names: readonly string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** A team's map in words. */
function mapWords(m: TeamMap): string[] {
  const n = m.matches.length;
  const a = (v: number) => (v / n).toFixed(1);
  const percent = (v: number) => `${Math.round(100 * v)}%`;
  const sum = (of: TeamPart["scored"]) => (of ?? []).reduce((s, x) => s + x[2], 0);
  const from = (of: TeamPart["scored"]) => {
    const places = new Map<string, number>();
    for (const [x, y, k] of of ?? []) {
      const line = SEASON.crossing?.x;
      const name = `${y > 1.25 ? "upper" : y < -1.25 ? "lower" : "middle"} part of ${line === undefined ? "the field" : x < -line ? "its own end" : x > line ? "the other end" : "the middle"}`;
      places.set(name, (places.get(name) ?? 0) + k);
    }
    return [...places].sort((p, q) => q[1] - p[1]).slice(0, 3).map(([name, k]) => `${percent(k / sum(of))} from the ${name}`).join(", ");
  };
  const part = (name: string, p: TeamPart) => [
    `- ${name}: seen ${percent(p.seen)} of the time.${p.time ? ` Time: ${percent(p.time.own)} in its own end, ${percent(p.time.middle)} in the middle, ${percent(p.time.far)} in the other end. Crossings a match: ${Object.entries(p.gaps).map(([g, k]) => `${g} ${a(k)}`).join(", ")}.` : ""}`,
    ...p.routes.map((r) => `  - ${r.times} of ${p.trips} trips, in ${r.matches} ${r.matches === 1 ? "match" : "matches"}: ${routeName(r)}, about ${Math.round(r.seconds)} s`),
    p.scored ? `  - Shots a match: ${a(sum(p.scored))} at its goal${sum(p.scored) > 0 ? ` (${from(p.scored)})` : ""}, ${a(sum(p.passed))} passes${sum(p.passed) > 0 ? ` (${from(p.passed)})` : ""}` : "  - Its shots weren't tracked",
    ...(p.fuel ? [`  - About ${Math.round(p.fuel[0])} fuel scored a match on average. How sure the tracking is of that average: ${Math.round(p.fuel[1])} to ${Math.round(p.fuel[2])}, not how much its matches differ`] : []),
  ];
  return ["", `${m.team}: ${n} ${n === 1 ? "match" : "matches"} (${m.matches.join(", ")})${m.defense.length > 0 ? `, likely played defense in ${m.defense.join(", ")}` : ""}`, ...part("Auto", m.auto), ...part("Teleop", m.teleop)];
}

/** Every team at an event, a line each. */
function tableWords({ event, changed, left }: EventRuns, { rows, alliances, defense }: EventTable, only: readonly string[] | undefined): string {
  const n = (a: Average | null) => (a ? `${Math.round(a.value)}` : "?");
  const over = (a: Average | null) => (a ? `${Math.round(a.value)} (${a.matches})` : "-");
  return [
    `${event}, from FRC Vision Scout${changed ? `, as of ${changed.slice(5, 16)}` : ""}: ${rows.length} teams${only ? `, only ${inWords(only)}` : ""}, the most fuel a match first.${left.length > 0 ? ` Matches left out: ${left.join(", ")}.` : ""}`,
    "",
    "place | team | matches seen | fuel a match | middle half of its matches | least to most | auto a match | teleop a match | passes a match | likely played defense in | teleop fuel facing likely defense (matches) | with none (matches)",
    ...rows.map((r, i) => [r.total ? i + 1 : "-", r.team, r.matches, n(r.total), r.total ? `${Math.round(r.total.usually[0])} to ${Math.round(r.total.usually[1])}` : "?", r.total ? `${Math.round(r.total.least.value)} (${r.total.least.match}) to ${Math.round(r.total.most.value)} (${r.total.most.match})` : "?", n(r.auto), n(r.teleop), n(r.passes), r.defended.join(" ") || "-", over(r.facing), over(r.without)].join(" | ")),
    "",
    ...(defense ? [`Facing likely defense, the ${defense.teams} teams seen both ways scored ${Math.abs(Math.round(100 * defense.change))}% ${defense.change < 0 ? "less" : "more"} teleop fuel than in their own matches without it (${defense.matches} robots' matches; ${defense.less} of the ${defense.teams} scored less). Quote this for defense overall: one team's two numbers are from few matches, and other things changed too.`] : []),
    ...(alliances.length > 0 ? [`Playoffs: ${alliances.length} alliances, ${alliances.flat().length} robots seen playing (each with its playoff matches): ${alliances.map((a) => a.map((r) => `${r.team} (${r.matches})`).join(", ")).join("; ")}. Alliances have ${onAlliances(event) / 8} robots here, so ${onAlliances(event)} were on one, captains included: judge whether a team was worth a pick, and how late, out of that many. An alliance may have picked another that never played. Who was captain, and the order of picks, isn't known.`] : []),
    "Fuel is their estimate from video, and reads low in auto; some team numbers are wrong. Likely defense is a guess: 30% or more of teleop in the other end with few shots and passes, not checked against video. Who was being defended isn't known.",
    "Not tracked: climbing, fouls, breakdowns, how a robot was driven, and a team's rank. A very low least is often a breakdown or a job other than scoring. It is what they did, not what they will do.",
  ].join("\n");
}

/** Where the best auto starts. */
const onLine = ({ field }: Project, anyFirst: boolean) =>
  `${
    startLineOf(field)
      ? "The robot starts with its bumpers over the starting line, goes straight for its first pickup, and scores what it starts with along with that one: first only if that takes up more than half of what it holds."
      : "Myelin doesn't know this field's starting line, so it starts at a point to score from, which may not be where the rules say."
  }${anyFirst ? "" : " That pickup is in the middle, to be there before the others, unless another gets more fuel: any_first lets it be anywhere."}`;

/** When a route is at its first pickup, and whether that is in the middle. */
function firstAt(r: Route): string {
  const t = firstPickupAt(r);
  if (t === null) return "";
  const first = r.stops.slice(1).find((s) => s.spot.kind === "pickup")!;
  return ` ${inMiddle([first.spot]).length > 0 ? "In the middle" : "At its first pickup"} at ${s2(t)} s${r.stops[1]!.spot.kind === "score" ? ", having scored what it starts with first, to have room or in a wait it had anyway" : ""}.`;
}

/** What the user said of our robot's fuel. */
interface OurFuel {
  readonly hopper?: number | undefined;
  readonly preload?: number | undefined;
  readonly pickup_seconds?: number | undefined;
  readonly score_seconds?: number | undefined;
}

const expected = (r: Route, { hopper, preload }: OurFuel, gone?: Loads) => (r.stops.some((s) => s.spot.kind === "score") ? (preload ?? MOST_PRELOAD) : 0) + fuelOf(r, hopper ?? USUAL_HOPPER, gone, preload ?? MOST_PRELOAD);

/** Instead of what it should score. */
const NOT_DONE = "It isn't done in the time, so no fuel is counted.";

/** What a route should score. */
function scores(r: Route, our: OurFuel, gone?: Loads): string {
  const picked = loadsOf(r, our.hopper ?? USUAL_HOPPER, gone, our.preload ?? MOST_PRELOAD);
  return `Ours should score about ${expected(r, our, gone)} fuel: ${our.preload ?? MOST_PRELOAD} it starts with${picked.length > 0 ? `, then ${picked.join(" + ")}` : ""}.`;
}

/** With what the partners score, where that was tracked. */
function alliance(r: Route, our: OurFuel, gone: Loads, partners: readonly Partner[]): string {
  const known = partners.flatMap((p) => { const s = scoredBy(p); return s ? [{ name: p.name, runs: Math.min(...p.fuel.map((b) => b.runs)), ...s }] : []; });
  const missing = partners.filter((p) => p.fuel.length === 0).map((p) => p.name);
  const not = missing.length > 0 ? `${inWords(missing)}'s shots weren't tracked` : "";
  if (known.length === 0) return `No total for the alliance: ${not}.`;
  const total = known.reduce((n, k) => n + k.scored, expected(r, our, gone));
  return `The alliance should score about ${Math.round(total)}: ours and ${inWords(known.map((k) => `${k.name}'s ${Math.round(k.scored)} (${Math.round(k.low)} to ${Math.round(k.high)}, over ${k.runs} ${k.runs === 1 ? "run" : "runs"})`))}.${not ? ` Not in it: ${not}.` : ""}`;
}

/** Where a partner stops for good, as tracked: one that parks looks odd without it. */
function staysAt(p: Partner, known: readonly Spot[]): string[] {
  const end = p.path.at(-1)!;
  const away = p.path.map((q) => Math.hypot(q.x - end.x, q.y - end.y) > STAYS_WITHIN).lastIndexOf(true);
  const from = p.path[away + 1]!.t;
  if (end.t - from < 3) return [];
  const near = known.map((s) => ({ name: s.name, m: Math.hypot(s.x - end.x, s.y - end.y) })).sort((a, b) => a.m - b.m)[0];
  const shoots = sum(p.fuel.filter((b) => b.to > from).map((b) => b.scored));
  return [`   ${partnerName(p)} stays ${near && near.m < 1 ? `by the ${near.name}` : `at ${s2(end.x)}, ${s2(end.y)}`} from ${from.toFixed(0)} s, as it was tracked${shoots > 0 ? `, and shoots about ${Math.round(shoots)} fuel from there` : ""}.`];
}
const STAYS_WITHIN = 0.6;
const sum = (of: readonly number[]) => of.reduce((a, b) => a + b, 0);

/** What partners leave for ours. */
function leftFor(partners: readonly Partner[]): string[] {
  const gone = goneTo(partners);
  const takes = partners.map((p) => ({ name: p.name, ...takesOf(p) }));
  const by = (place: string) => inWords(takes.filter((t) => place in t.from).map((t) => t.name));
  const left = Object.keys(gone.taken).map((place) => `${leftAt(gone, place) === 0 ? "nothing" : `about ${leftAt(gone, place)}`} at the ${place} (${by(place)})`);
  const unsure = takes.flatMap((t) => t.unsure.map((place) => `whether ${t.name} picks up at the ${place}`));
  return [...(left.length > 0 ? [`   They pick up too, which leaves ours ${inWords(left)}.`] : []), ...(unsure.length > 0 ? [`   Nobody saw ${inWords(unsure)}: taken as not.`] : [])];
}

/** Said with the fuel numbers. */
const IT_MOVES = "The fuel is taken to stay where it starts, but robots push it about: trust the first trip's number most, and say that later trips' are less sure.";

/** Where the fuel is, and what was assumed. */
function fuelLine({ hopper, pickup_seconds, score_seconds }: OurFuel, partners: readonly Partner[] = []): string {
  const assumed = [...(hopper === undefined ? [`holds ${USUAL_HOPPER} (most hold 40 to 80)`] : []), ...(score_seconds === undefined ? [`shoots ${SCORE_PER_SECOND.toFixed(1)} a second, unless a time was used before`] : [])];
  return [
    `Fuel: each pickup fills it up to ${hopper ?? USUAL_HOPPER}, or takes what is left there, or what there is time to score. ${SEASON.pieces.inWords}`,
    ...(assumed.length > 0 ? [`Nobody said, so it is assumed our robot ${inWords(assumed)}: ask once, as the team's own numbers beat these.`] : []),
    ...(pickup_seconds === undefined ? [`It is taken to pick up ${PICKUP_PER_SECOND} a second.`] : []),
    ...(partners.length > 0 ? [`What partners take is rough too: all of a depot or outpost they stop at, and in the middle what they score but didn't get elsewhere${partners.some((p) => p.fuel.length === 0) ? `, or ${USUAL_HOPPER} a visit where their shots weren't tracked` : ""}. It is taken as gone from the start.`] : []),
    "A stop takes as long as its fuel does. Opponents' pickups and our misses aren't counted.",
    IT_MOVES,
  ].join(" ");
}

const pickups = (r: Route) => r.stops.filter((s) => s.spot.kind === "pickup").length;

/** How a route gets on with the partners, as a title. */
const keeping = (o: Option) => (o.touching > 0 ? "touches them" : o.near > 0 ? "could touch them" : "keeps clear");

/** Each drive's time and how it crosses the hub line. */
const drives = (r: Route) => `Drives: ${r.legs.map((l) => `${s2(l.run.arriveSeconds)} s${l.crosses.length > 0 ? ` (${l.crosses.join(", ")}${l.bumpLimit === null ? "" : `, held to ${l.bumpLimit} m/s`})` : ""}`).join(", ")}.`;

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
