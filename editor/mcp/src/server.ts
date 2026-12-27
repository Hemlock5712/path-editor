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
import { DEFAULT_FIELD, DEFAULT_ROBOT_SETTINGS, DEFAULT_SETTINGS, makeEditorPath, type NamedPoint, type Project } from "../../app/src/model/project.ts";
import type { SimPreview } from "../../app/src/sim/preview.ts";
import { DEFAULT_VIEW } from "../../app/src/state/editor.ts";
import { curveNumbers, rust, type PathSpec } from "../../core/src/index.ts";
import { overBump } from "./words.ts";
import { bestPerPickup, drive, findCycles, inputFor, type Cycle, type Leg } from "./cycles.ts";
import { looksLikeProject, openFolder, savePaths, undoSave, type NewPath, type OpenProject, type Undo } from "./project.ts";
import { robotFrom, robotInWords, type RobotAnswers } from "./robot.ts";
import { allSpots, pickSpots, type Spot } from "./spots.ts";
import { Store } from "./store.ts";
import { pack, unpack, type SaveAnswer, type Taken, type ViewData, type ViewItem, type ViewLeg, type ViewRun } from "./wire.ts";

const VIEWER = "ui://myelin/viewer.html";
/** The 3D view's robot: read by the viewer when it first shows 3D. */
const ROBOT_MODEL = "myelin://robots/2026";
/** Its size with bumpers, metres. */
const ROBOT_MODEL_METERS = 0.8575;
const VERSION = "0.1.0";
/** Shown side by side in the viewer. */
const MOST_SHOWN = 5;
/** Undos and questions kept in memory. */
const MOST_KEPT = 40;

const INSTRUCTIONS = `Myelin plans the paths an FRC swerve robot drives, for any team. Use it for any question about how fast a robot can cycle, drive between places on the field, or which cycle or path is best ("what's our fastest cycle from the middle?"). It works these out: don't search the robot code or logs for them, or estimate them by hand.
- Every time comes from the planner on this field and robot. Quote those numbers; don't make up others.
- With a robot project, call open_project first. Without one, ask the user for the robot's size with bumpers, weight and drive gear ratio (they can skip any) and call describe_robot.
- Pickup and scoring times are the team's own: ask, or say what you assumed.
- find_cycles shows the user the field with the paths on it, playing. Don't describe the drawing; give the answer and what it assumes.
- Save only when the user asks. save_cycle never replaces a path: if a name is taken the user is asked, so don't work round it with file edits.`;

const text = (t: string, isError = false): CallToolResult => ({ content: [{ type: "text", text: t }], ...(isError ? { isError } : {}) });
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const s2 = (n: number) => n.toFixed(2);

/** A cycle as it is kept: what saving it needs. */
interface Kept {
  readonly out: PathSpec;
  readonly back: PathSpec;
  /** The project it was planned for, and so is saved in; null with none open. */
  readonly root: string | null;
}

export interface ServerOptions {
  /** The viewer's page. */
  readonly viewer: string;
  /** The robot model the 3D view shows (app/src/run3d/pack.ts). */
  readonly robotModel: Uint8Array;
  /** The folder to start in, if it is a project. */
  readonly folder?: string | null;
}

export function createServer({ viewer, robotModel, folder = null }: ServerOptions): McpServer {
  const server = new McpServer({ name: "myelin", title: "Myelin", version: VERSION }, { instructions: INSTRUCTIONS });

  let open: OpenProject | null = null;
  let answers: RobotAnswers = {};
  const store = new Store();
  const undos = new Map<string, Undo>();
  /** What the user was shown when asked about replacing, so a yes is only for that. */
  const asked = new Map<string, string>();
  const keep = <T>(map: Map<string, T>, id: string, value: T) => {
    map.set(id, value);
    if (map.size > MOST_KEPT) map.delete(map.keys().next().value!);
    return id;
  };

  /** The project as it is on disk now, with the user's answers over its robot. */
  async function current(): Promise<Project> {
    if (open) open = await openFolder(open.files.root);
    else if (folder && looksLikeProject(folder)) open = await openFolder(folder);
    const p = open?.loaded.project ?? { paths: [], namedPoints: [], field: DEFAULT_FIELD, robot: DEFAULT_ROBOT_SETTINGS, settings: DEFAULT_SETTINGS };
    return { ...p, robot: robotFrom(answers, p.robot) };
  }

  const robotLine = (p: Project) => {
    const from = open?.loaded.hadRobot ? `from ${open.files.label}'s robot.json` : "the editor's default robot";
    const changed = Object.values(answers).some((v) => v !== undefined) ? ", with the user's answers in" : "";
    return `Robot (${from}${changed}): ${robotInWords(p.robot)}${answers.heightInches === undefined ? "" : `, ${answers.heightInches} in tall`}.`;
  };

  const viewData = (project: Project, heading: string, items: readonly ViewItem[], points: readonly NamedPoint[]): ViewData => ({
    heading,
    items,
    project: { field: project.field, robot: project.robot, settings: project.settings, namedPoints: points },
    ourRobot: Math.max(Math.abs(project.robot.bumperLengthMeters - ROBOT_MODEL_METERS), Math.abs(project.robot.bumperWidthMeters - ROBOT_MODEL_METERS)) < 0.03,
    view: { ...DEFAULT_VIEW, alliance: open?.loaded.view.alliance ?? "blue" },
    folder: open && { name: open.files.label, paths: open.loaded.project.paths.map((p) => p.name) },
  });

  /**
   * A tool result that a viewer opens on, and a plain answer where there are none. The view's id is in the words: Claude
   * Code gives Claude only structuredContent when there is any, so with the id there it never saw the answer.
   */
  const shown = async (data: ViewData, words: string): Promise<CallToolResult> => {
    const view = await store.put(`view-${randomUUID()}`, pack(data));
    await store.tidy();
    return text(`${words}\n(Shown to the user in ${view}.)`);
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
    const spots = allSpots(p.namedPoints);
    const names = (kind: Spot["kind"]) => spots.filter((s) => s.kind === kind).map((s) => `"${s.name}"`).join(", ");
    return `Spots to score from: ${names("score")}. To pick up at: ${names("pickup")}.${names("point") ? ` The project's own points: ${names("point")}.` : ""}`;
  };

  server.registerTool(
    "describe_robot",
    {
      title: "Describe the robot",
      description: "Sets the robot to plan with from a few answers, for a team without a robot project or to try a change. Leave out what the user didn't say. Only for this conversation: no file changes.",
      inputSchema: z.object({
        length_inches: z.number().min(10).max(60).optional().describe("Front to back, with bumpers"),
        width_inches: z.number().min(10).max(60).optional().describe("Side to side, with bumpers. Left out: the same as the length"),
        height_inches: z.number().min(5).max(80).optional().describe("At its tallest while driving: under 22.25 fits the trench"),
        weight_pounds: z.number().min(20).max(250).optional().describe("With battery and bumpers"),
        drive_gear_ratio: z.number().min(2).max(20).optional().describe("Motor turns per wheel turn, such as 6.75"),
        wheel_diameter_inches: z.number().min(2).max(8).optional(),
        stator_current_amps: z.number().min(20).max(400).optional().describe("The drive motors' stator current limit"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (a) => {
      answers = {
        ...answers,
        ...Object.fromEntries(
          Object.entries({
            lengthInches: a.length_inches,
            widthInches: a.width_inches,
            heightInches: a.height_inches,
            weightPounds: a.weight_pounds,
            driveGearRatio: a.drive_gear_ratio,
            wheelDiameterInches: a.wheel_diameter_inches,
            statorCurrentAmps: a.stator_current_amps,
          }).filter(([, v]) => v !== undefined),
        ),
      };
      try {
        const p = await current();
        return text(`${robotLine(p)}\n${spotsLine(p)}`);
      } catch (e) {
        return text(why(e), true);
      }
    },
  );

  // ------------------------------------------------------------------------------ planning, with a viewer

  registerAppResource(server, "Myelin viewer", VIEWER, { mimeType: RESOURCE_MIME_TYPE }, async () => ({
    contents: [{ uri: VIEWER, mimeType: RESOURCE_MIME_TYPE, text: viewer, _meta: { ui: { prefersBorder: false } } }],
  }));

  server.registerResource("5712's 2026 robot", ROBOT_MODEL, { description: "For Myelin's viewer only.", mimeType: "application/octet-stream" }, async () => ({
    contents: [{ uri: ROBOT_MODEL, mimeType: "application/octet-stream", blob: Buffer.from(robotModel).toString("base64") }],
  }));

  const spotList = (what: string) =>
    z
      .array(z.union([z.string(), z.object({ name: z.string(), x: z.number(), y: z.number(), headingDegrees: z.number() })]))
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
        pickup: spotList("Where to pick up. Left out: every pickup on the field. The middle is \"upper middle\", \"middle\" and \"lower middle\"."),
        score: spotList("Where to score from. Left out: every scoring spot."),
        pickup_seconds: z.number().min(0).max(30).default(1).describe("Time stopped to pick up"),
        score_seconds: z.number().min(0).max(30).default(1.5).describe("Time stopped to score"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: VIEWER } },
    },
    async (a) => {
      try {
        const project = await current();
        const known = allSpots(project.namedPoints);
        const spots = (asked: typeof a.pickup, kind: Spot["kind"]) => (asked ? pickSpots(asked, known) : known.filter((s) => s.kind === kind));
        const setup = { robot: project.robot, field: project.field, defaults: project.settings.pathDefaults, sim: project.settings.simPreview, heightMeters: answers.heightInches === undefined ? undefined : answers.heightInches * 0.0254 };
        const found = findCycles(spots(a.score, "score"), spots(a.pickup, "pickup"), setup);
        if (found.cycles.length === 0) return text(`No cycle works. ${found.failed.join(". ")}.`, true);

        const best = bestPerPickup(found.cycles).slice(0, MOST_SHOWN);
        const stops = { pickup: a.pickup_seconds, score: a.score_seconds };
        const root = open?.files.root ?? null;
        const ids = new Map(await Promise.all(best.map(async (c) => [c, await store.put(`cycle-${randomUUID()}`, pack({ out: c.out.spec, back: c.back.spec, root } satisfies Kept))] as const)));
        const total = (c: Cycle) => c.driveSeconds + stops.pickup + stops.score;
        const items = best.map((c) => cycleItem(ids.get(c)!, c, stops, `${s2(total(c))} s`));
        const points = [...new Set(best.flatMap((c) => [c.score, c.pickup]))].map((s, i): NamedPoint => ({ id: `spot-${i}`, name: s.name, x: s.x, y: s.y, heading: s.heading }));

        const rows = found.cycles.map((c, i) => {
          const gap = Math.min(c.out.analysis.minClearanceMeters, c.back.analysis.minClearanceMeters);
          return `${i + 1}. ${title(c)}: ${s2(c.driveSeconds)} s driving, ${s2(total(c))} s a cycle, ${(gap * 100).toFixed(0)} cm at the closest${crossed(c)}${ids.has(c) ? ` [${ids.get(c)}]` : ""}`;
        });
        return await shown(
          viewData(project, "Fastest cycles", items, points),
          [
            `Cycles, fastest first (the ids in brackets are in the viewer, and save_cycle takes them):`,
            ...rows,
            ...(found.failed.length > 0 ? [`Left out: ${found.failed.join("; ")}.`] : []),
            robotLine(project),
            `Assumes ${stops.pickup} s stopped to pick up and ${stops.score} s to score, starting and ending each drive at rest, and nobody in the way.${answers.heightInches === undefined && found.cycles.some((c) => c.out.crosses === "trench" || c.back.crosses === "trench") ? " The trench needs a robot under 22.25 in tall: ask how tall theirs is." : ""}`,
            ...(found.cycles.some((c) => c.out.crosses === "bump" || c.back.crosses === "bump") ? ["Times are the simulated robot's, over the bumps: each bump speed is the quickest that kept it within 5 cm of the path. How springy the robot is there is a guess, not measured on theirs."] : []),
          ].join("\n"),
        );
      } catch (e) {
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

  const save = async (id: string, out: string, back: string, seen: string | null): Promise<SaveAnswer & { root: string }> => {
    const found = await store.get(id);
    if (!found) throw new Error("That cycle isn't kept any more. Find it again, then save it.");
    const kept = unpack<Kept>(found);
    if (!kept.root && !open) await current();
    const root = kept.root ?? open?.files.root;
    if (!root) throw new Error("No project is open, so there is nowhere to save. Open the robot project, or any folder to keep paths in, with open_project.");
    const wanted: NewPath[] = [...(out.trim() ? [{ name: out.trim(), spec: kept.out }] : []), ...(back.trim() ? [{ name: back.trim(), spec: kept.back }] : [])];
    const r = await savePaths(root, wanted, seen);
    if (r.kind === "taken") return { root, taken: r.taken, seen: r.seen };
    return { root, saved: r.names, also: r.copies, note: r.note, undo: keep(undos, randomUUID(), r.undo) };
  };

  const savedWords = (a: SaveAnswer & { root: string }) =>
    `Saved ${a.saved!.join(" and ")} in ${a.root}.${a.also!.length > 0 ? ` Its linked copies changed too: ${a.also!.join(", ")}.` : ""}${a.note ? ` ${a.note}` : ""} If the project is open in Myelin, open it again there to see them before saving from it.`;

  const yes = z.object({ replace: z.boolean().describe("Replace what is there now") });

  server.registerTool(
    "save_cycle",
    {
      title: "Save a cycle",
      description:
        "Saves a cycle from find_cycles as path files, in the project it was planned for (or the one open, if it was planned with none): one drives to the pickup, one drives back. It can't replace a path: if a name is taken, the user is asked. Call it only when the user asks to save.",
      inputSchema: z.object({
        cycle: z.string().describe("The cycle's id from find_cycles"),
        out_name: z.string().default("").describe("Name of the path to the pickup, such as ToMiddle. Empty leaves it out."),
        back_name: z.string().default("").describe("Name of the path back to the scoring spot. Empty leaves it out."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ cycle, out_name, back_name }, ctx) => {
      try {
        const reply = inputResponse(ctx.mcpReq.inputResponses, "replace");
        const agreed = acceptedContent(ctx.mcpReq.inputResponses, "replace", yes)?.replace === true;
        if (reply.kind !== "missing" && !agreed) return text("The user chose not to replace anything, so nothing was saved. Ask what name they would like instead.");
        const a = await save(cycle, out_name, back_name, agreed ? (asked.get(`${cycle}/${out_name}/${back_name}`) ?? null) : null);
        if (a.saved) return text(savedWords(a));
        const words = takenWords(a.taken!);
        if (!server.server.getClientCapabilities()?.elicitation) {
          return text(`Nothing was saved. ${words} Only the user can replace a path: they can do it with Save in the viewer, or in Myelin. Or save under another name.`, true);
        }
        keep(asked, `${cycle}/${out_name}/${back_name}`, a.seen!);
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
  viewerTool("viewer_save", "save", z.object({ cycle: z.string(), out: z.string(), back: z.string(), seen: z.string().nullable() }), false, async ({ cycle, out, back, seen }) =>
    pack(await save(cycle, out, back, seen)),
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

const curveOf = (spec: PathSpec) => rust().run(curveNumbers(spec.waypoints), (r) => r.myelin_curve());

const runOf = ({ t, x, y, heading, s, bump }: SimPreview): ViewRun => ({ t, x, y, heading, s, bump });

/** How a cycle crosses the hub line, for its row: ", over the bump (held to 3 m/s back)". */
function crossed(c: Cycle): string {
  const ways = [...new Set([c.out.crosses, c.back.crosses])].filter((x) => x !== null).map((x) => (x === "bump" ? "over the bump" : "through the trench"));
  if (ways.length === 0) return "";
  const held = [["out", c.out.bumpLimit], ["back", c.back.bumpLimit]].flatMap(([way, v]) => (v === null ? [] : [`${v} m/s ${way}`]));
  return `, ${ways.join(" and ")}${held.length > 0 ? ` (held to ${held.join(", ")})` : ""}`;
}

const title = (c: Cycle) => `${c.score.name} to ${c.pickup.name}`;

/** "upper middle" → "UpperMiddle". */
const pascal = (name: string) => name.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join("");

function cycleItem(id: string, c: Cycle, stops: { pickup: number; score: number }, note: string): ViewItem {
  const leg = (l: Leg, what: string, short: string, seconds: number, label: string, name: string): ViewLeg => ({
    path: makeEditorPath(name, l.spec, 0),
    curve: curveOf(l.spec),
    analysis: l.analysis,
    run: runOf(l.run),
    seconds: l.run.arriveSeconds,
    note: overBump(l.run, l.bumpLimit),
    then: { what, short, seconds },
    save: { label, name },
  });
  return {
    id,
    title: title(c),
    note,
    legs: [
      leg(c.out, "Picking up", "Pick up", stops.pickup, "To the pickup", `${pascal(c.score.name)}To${pascal(c.pickup.name)}`),
      leg(c.back, "Scoring", "Score", stops.score, "Back to score", `${pascal(c.pickup.name)}To${pascal(c.score.name)}`),
    ],
  };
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
