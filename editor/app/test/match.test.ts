// A match from its log to where the time went: a made-up match with known losses, driven by the planner's own drives.

import { beforeAll, expect, test } from "vitest";
import { cyclesOf } from "../src/match/cycles.ts";
import { EXAMPLE_LOSSES, exampleLog } from "../src/match/example.ts";
import { legsOf, lossName, reviewOf, type Quickest, type Review } from "../src/match/lost.ts";
import { Planning, quickestDrive } from "../src/match/quickest.ts";
import { readMatch, type Match } from "../src/match/readMatch.ts";
import { whyWaited } from "../src/match/why.ts";
import { Log, LogWriter } from "../src/match/wpilog.ts";
import { emptyProject } from "../src/model/project.ts";
import { allSpots, type Spot } from "../src/plan/spots.ts";

const project = emptyProject();
const spots = allSpots([]);
const setup = { robot: project.robot, field: project.field, defaults: project.settings.pathDefaults, sim: project.settings.simPreview };

let log: Log;
let match: Match;
let review: Review;
let drives: Map<string, Quickest | null>;

beforeAll(() => {
  const plan = new Planning(setup);
  log = new Log(exampleLog((from, to) => quickestDrive(plan, { from: from as never, to: to as never })));
  match = readMatch(log, "example.wpilog");
  const cycles = cyclesOf(match, spots);
  drives = new Map(legsOf(cycles).map((l) => [l.key, quickestDrive(plan, l)]));
  review = reviewOf(match, cycles, drives);
  plan.close();
}, 60_000);

test("the match, its alliance and its periods are read from the log", () => {
  expect(match).toMatchObject({ match: "Qualification 12", alliance: "red", endsEarly: false, poseTopic: "/RealOutputs/Odometry/Robot" });
  expect(match.periods.map((p) => p.mode)).toEqual(["auto", "teleop"]);
  expect(match.battery).toBe("/SystemStats/BatteryVoltage");
});

test("it is split into the cycles that were driven, and says who drove", () => {
  expect(review.cycles.map((c) => c.name)).toEqual(["Auto 1", "Auto 2", ...EXAMPLE_LOSSES.map((_, i) => String(i + 1))]);
  expect(review.cycles.every((c) => c.steps.map((s) => s.kind).join() === "drive,pickup,drive,score")).toBe(true);
  expect(review.cycles[0]!.steps.map((s) => s.place.name)).toEqual(["Upper middle", "Upper middle", "Upper shot", "Upper shot"]);
  expect(review.cycles.slice(0, 4).map((c) => [c.steps[0]!.by, c.steps[2]!.by])).toEqual([["myelin", "myelin"], ["myelin", "myelin"], ["driver", "myelin"], ["driver", "driver"]]);
});

test("the lost time is what was lost, each at its place with its cause", () => {
  EXAMPLE_LOSSES.forEach(({ wait, slow, longer }, i) => {
    const [out, , back, score] = review.cycles[i + 2]!.steps;
    expect(score!.lost, `cycle ${i + 1} waiting`).toBeCloseTo(wait, 0.5);
    expect(back!.lost, `cycle ${i + 1} driving back`).toBeCloseTo(slow, 0.5);
    if (wait) expect(score!.cause).toBe("wait");
    if (slow) expect(back!.cause).toBe("slow");
    if (longer) expect([out!.cause, out!.lost > 0.3, out!.wideMeters > 0.5]).toEqual(["longer", true, true]);
    else expect(out!.lost).toBe(0);
  });
  expect(review.losses.slice(0, 1).map(lossName)).toEqual(["Waiting at Upper shot"]);
  const sum = review.cycles.reduce((n, c) => n + c.seconds - c.quickest, 0);
  expect(review.lost).toBeCloseTo(sum, 6);
  expect(review.more).toBe(Math.floor(review.lost / review.quickest));
});

test("the log says why it waited", () => {
  const stops = review.cycles.flatMap((c) => c.steps).filter((s) => s.kind === "score");
  const why = whyWaited(log, match.signals, stops)!;
  expect([why.signal.name, why.graph?.name]).toEqual(["Shooter/AtSpeed", "Shooter/SpeedRpm"]);
  const waits = EXAMPLE_LOSSES.map((l) => l.wait).filter((w) => w > 0);
  why.after.forEach((s, i) => expect(s!).toBeCloseTo(waits[i]!, 0.7));
  // nothing to find: it doesn't make something up
  expect(whyWaited(log, match.signals.filter((s) => !s.name.startsWith("Shooter")), stops)).toBeNull();
});

/** The same match without the robot saying what it is doing, on blue, or in plain WPILib's names. */
function rewritten({ said, blue, wpilib }: { said: boolean; blue: boolean; wpilib: boolean }): Match {
  const w = new LogWriter();
  const t = log.topics;
  const all: [number, () => void][] = [];
  const copy = (name: string, to: string, value: (i: number) => Parameters<LogWriter["log"]>[2], type?: string) => t.get(name)!.t.forEach((s, i) => all.push([s, () => w.log(s, to, value(i), type)]));
  const poses = log.poses("/RealOutputs/Odometry/Robot");
  copy("/RealOutputs/Odometry/Robot", wpilib ? "NT:/Telemetry/Drivetrain/Pose" : "/RealOutputs/Drivetrain/EstimatedPose", (i) => {
    const p = poses[i]!;
    return blue ? { x: -p.x, y: -p.y, heading: p.heading + Math.PI } : p;
  });
  const [mode, on] = [log.strings("/DriverStation/RobotMode"), log.numbers("/DriverStation/Enabled")];
  if (wpilib) t.get("/DriverStation/Enabled")!.t.forEach((s, i) => all.push([s, () => w.raw(s, "DS:controlWord", "struct:ControlWord", Uint8Array.of(1, 2, 3, 4, 5, 6, 7, (mode[i] === "AUTONOMOUS" ? 1 : 2) | (on[i] ? 4 : 0) | 0xa0))]));
  else {
    copy("/DriverStation/RobotMode", "/DriverStation/RobotMode", (i) => mode[i]!);
    copy("/DriverStation/Enabled", "/DriverStation/Enabled", (i) => on[i] === 1);
  }
  const active = log.strings("/RealOutputs/PathFollower/Active");
  copy("/RealOutputs/PathFollower/Active", wpilib ? "NT:/Telemetry/PathFollower/Active" : "/RealOutputs/PathFollower/Active", (i) => active[i]!);
  if (said) copy("/RealOutputs/Myelin/Step", "NT:/Telemetry/Myelin/Step", (i) => log.strings("/RealOutputs/Myelin/Step")[i]!);
  all.push([0, () => w.log(0, wpilib ? "NT:/DriverStation/AllianceStationID" : "/DriverStation/AllianceStation", blue ? 5 : 1, "int64")]);
  for (const [, write] of all.sort((a, b) => a[0] - b[0])) write();
  return readMatch(new Log(w.bytes()), "x.wpilog");
}

test("the spots alone find the same cycles, on either alliance and in either kind of log", () => {
  for (const how of [{ said: false, blue: false, wpilib: false }, { said: false, blue: true, wpilib: true }, { said: true, blue: true, wpilib: true }]) {
    const m = rewritten(how);
    expect(m.alliance).toBe(how.blue ? "blue" : "red");
    expect(m.said === null).toBe(!how.said);
    const r = reviewOf(m, cyclesOf(m, spots), drives);
    expect(r.cycles.map((c) => c.name), JSON.stringify(how)).toEqual(review.cycles.map((c) => c.name));
    expect(r.cycles.map((c) => c.steps[0]!.by)).toEqual(review.cycles.map((c) => c.steps[0]!.by));
    // within a tenth of a second a cycle of what the robot's own word for it gives
    expect(Math.abs(r.lost - review.lost), JSON.stringify(how)).toBeLessThan(1.4);
    // a stop starts 3 cm early when only the position says so: up to 0.4 s of rolling in
    r.cycles.forEach((c, i) => c.steps.forEach((s, k) => expect(Math.abs(s.seconds - review.cycles[i]!.steps[k]!.seconds), `${c.name} ${s.kind}`).toBeLessThan(0.4)));
    expect(r.losses.slice(0, 2).map(lossName)).toEqual(review.losses.slice(0, 2).map(lossName));
  }
});

test("with no spots near, places are found from where it stopped", () => {
  const far: Spot[] = spots.map((s) => ({ ...s, x: s.x + 30 }));
  const cycles = cyclesOf(match, far);
  expect(cycles).toHaveLength(14);
  expect(new Set(cycles.flatMap((c) => c.steps.map((s) => s.place.name)))).toEqual(new Set(["Pickup place 1", "Scoring place 1", "Pickup place 2", "Scoring place 2"]));
});

test("a log with nothing to review says so", () => {
  const w = new LogWriter();
  w.log(0, "/A", 1);
  expect(() => readMatch(new Log(w.bytes()), "a.wpilog")).toThrow("doesn't say where the robot was");
});
