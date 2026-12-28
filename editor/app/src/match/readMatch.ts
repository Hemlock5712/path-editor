// What Review needs from a robot's log: the match it is, when the robot was enabled, where it was, who was driving and what
// it said it was doing. It reads AdvantageKit's names and plain WPILib's, and nothing in it knows which game it is.
//
// Paths and spots are drawn for red, so a blue robot's poses are turned half-way round, as the library turns the paths.

import type { Log } from "./wpilog.ts";

export type Alliance = "red" | "blue";

export interface Period {
  readonly mode: "auto" | "teleop";
  readonly from: number;
  readonly to: number;
}

/** Poses on red's side of things, in time order; seconds since the log's start. */
export interface Track {
  readonly t: Float64Array;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly heading: Float64Array;
}

export interface Match {
  readonly file: string;
  /** "Qualification 12", or null when no match number was logged (practice). */
  readonly match: string | null;
  readonly event: string;
  readonly alliance: Alliance | null;
  readonly seconds: number;
  /** The robot was still enabled when the log stops. */
  readonly endsEarly: boolean;
  readonly periods: readonly Period[];
  /** The topic the poses came from, and the others they could come from. */
  readonly poseTopic: string;
  readonly poseTopics: readonly string[];
  readonly track: Track;
  /** When Myelin was driving. */
  readonly myelin: readonly { readonly path: string; readonly from: number; readonly to: number }[];
  /** What the robot code said it was doing (STEP_TOPIC), if it did. */
  readonly said: readonly { readonly what: string; readonly from: number; readonly to: number }[] | null;
  readonly battery: string | null;
  /** The numbers and true-or-falses that changed during the log. */
  readonly signals: readonly Signal[];
}

export interface Signal {
  readonly topic: string;
  /** Shorter, without where the log keeps it. */
  readonly name: string;
  readonly kind: "number" | "boolean";
}

/** Robot code logs what it is doing here ("pick up", "score", "climb"): it then decides where each step starts and ends. */
export const STEP_TOPIC = "Myelin/Step";

/** The table a log keeps its values in: AdvantageKit's outputs, or NetworkTables under WPILib's log. */
const PREFIXES = ["/RealOutputs/", "/ReplayOutputs/", "NT:/Telemetry/", "NT:/", "/"];

export const shortName = (topic: string): string => {
  const prefix = PREFIXES.find((p) => topic.startsWith(p));
  return prefix ? topic.slice(prefix.length) : topic;
};

const find = (log: Log, ...names: string[]): string | null => names.find((n) => (log.topics.get(n)?.t.length ?? 0) > 0) ?? null;
/** A value the robot logs itself, wherever the log keeps those. */
const own = (log: Log, name: string) => find(log, ...PREFIXES.map((p) => p + name));

/** Shorter than this the robot was only changing modes, seconds. */
const SHORTEST_PERIOD = 0.5;

const MATCH_TYPES = ["", "Practice", "Qualification", "Playoff"];

/** Runs of the same value: what, from when, to when. */
function runs<T>(t: Float64Array, values: ArrayLike<T>, end: number): { value: T; from: number; to: number }[] {
  const out: { value: T; from: number; to: number }[] = [];
  for (let i = 0; i < t.length; i++) {
    const last = out.at(-1);
    if (last && last.value === values[i]) continue;
    if (last) last.to = t[i]!;
    out.push({ value: values[i]!, from: t[i]!, to: end });
  }
  return out;
}

/** The last value at or before a time. */
export function indexAt(t: ArrayLike<number>, at: number): number {
  let lo = 0;
  let hi = t.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (t[mid]! <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function periodsOf(log: Log): Period[] {
  const out: Period[] = [];
  const add = (mode: string, from: number, to: number) => {
    if (to - from > SHORTEST_PERIOD) out.push({ mode: /auto/i.test(mode) ? "auto" : "teleop", from, to });
  };
  // WPILib packs it all in one: 56 bits of op mode, 2 of robot mode, then enabled
  const word = find(log, "DS:controlWord", "NT:/DriverStation/ControlWord");
  if (word) {
    const states = log.raw(word).map((b) => (b.length === 8 && (b[7]! & 4) !== 0 ? (["", "auto", "teleop", ""][b[7]! & 3] ?? "") : ""));
    for (const r of runs(log.topics.get(word)!.t, states, log.seconds)) if (r.value) add(r.value, r.from, r.to);
    return out;
  }
  const enabled = find(log, "/DriverStation/Enabled", "DS:enabled");
  if (!enabled) return out;
  const modeTopic = find(log, "/DriverStation/RobotMode");
  const autoTopic = find(log, "/DriverStation/Autonomous", "DS:autonomous");
  const modes = modeTopic ? runs(log.topics.get(modeTopic)!.t, log.strings(modeTopic), log.seconds) : autoTopic ? runs(log.topics.get(autoTopic)!.t, log.numbers(autoTopic), log.seconds).map((r) => ({ ...r, value: r.value ? "auto" : "teleop" })) : [];
  for (const e of runs(log.topics.get(enabled)!.t, log.numbers(enabled), log.seconds)) {
    if (!e.value) continue;
    let from = e.from;
    let mode = "teleop";
    for (const m of modes) {
      if (m.from > from && m.from < e.to) {
        add(mode, from, m.from);
        from = m.from;
      }
      if (m.from < e.to) mode = m.value;
    }
    add(mode, from, e.to);
  }
  return out;
}

/** Which topic is the robot's pose: one that keeps changing, is called what teams call it, and isn't a target. */
function rankPoses(log: Log): string[] {
  const score = (name: string, n: number) => {
    const s = shortName(name).toLowerCase();
    if (/reference|goal|target|setpoint|wheels?only|vision|limelight|photon|tag|wanted|auto|ghost|camera/.test(s)) return 0;
    return Math.log(n) + (/(estimated|robot)_?pose|odometry\/(robot|pose)/.test(s) ? 4 : /pose|robot|odometry/.test(s) ? 2 : 0);
  };
  const all = [...log.topics.values()]
    .filter((p) => p.type === "struct:Pose2d" && p.t.length > 20)
    .map((p) => ({ name: p.name, s: score(p.name, p.t.length) }))
    .sort((a, b) => b.s - a.s);
  const likely = all.filter((p) => p.s > 0);
  return (likely.length > 0 ? likely : all).map((p) => p.name);
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function trackOf(log: Log, topic: string, alliance: Alliance | null): Track {
  const poses = log.poses(topic);
  const at = log.topics.get(topic)!.t;
  const keep = poses.flatMap((p, i) => (p && Number.isFinite(p.x + p.y + p.heading) ? [i] : []));
  const [flip, turn] = alliance === "blue" ? [-1, Math.PI] : [1, 0];
  return {
    t: Float64Array.from(keep, (i) => at[i]!),
    x: Float64Array.from(keep, (i) => poses[i]!.x * flip),
    y: Float64Array.from(keep, (i) => poses[i]!.y * flip),
    heading: Float64Array.from(keep, (i) => wrap(poses[i]!.heading + turn)),
  };
}

function signalsOf(log: Log): Signal[] {
  const out: Signal[] = [];
  for (const { name, type, t } of log.topics.values()) {
    const kind = type === "boolean" ? "boolean" : type === "double" || type === "float" || type === "int64" ? "number" : null;
    if (!kind || t.length < 2 || /\/\.|LoggedRobot|\/Logger\/|Joystick|[Tt]imestamp|Epoch/.test(name)) continue;
    out.push({ topic: name, name: shortName(name), kind });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Throws, in the user's words, when there is nothing in the log to review. */
export function readMatch(log: Log, file: string, poseTopic?: string): Match {
  const poseTopics = rankPoses(log);
  const pose = poseTopic && poseTopics.includes(poseTopic) ? poseTopic : poseTopics[0];
  if (!pose) throw new Error("This log doesn't say where the robot was. Log its pose as a Pose2d, all match long.");
  const last = (topic: string | null) => (topic ? log.numbers(topic).at(-1) : undefined);
  const word = (topic: string | null) => (topic ? (log.strings(topic).at(-1) ?? "") : "");
  const ds = (name: string, nt = name) => find(log, `/DriverStation/${name}`, `NT:/DriverStation/${nt}`, `NT:/FMSInfo/${nt}`);

  // 1 to 3 are red, 4 to 6 blue, 0 unknown
  const station = last(ds("AllianceStation", "AllianceStationID")) ?? 0;
  const alliance = station >= 1 && station <= 3 ? "red" : station >= 4 && station <= 6 ? "blue" : null;
  const type = MATCH_TYPES[last(ds("MatchType")) ?? 0];
  const number = last(ds("MatchNumber")) ?? 0;
  const replay = last(ds("ReplayNumber")) ?? 0;

  const active = own(log, "PathFollower/Active");
  const step = own(log, STEP_TOPIC);
  const periods = periodsOf(log);
  return {
    file,
    match: type && number > 0 ? `${type} ${number}${replay > 1 ? `, replay ${replay - 1}` : ""}` : null,
    event: word(ds("EventName")),
    alliance,
    seconds: log.seconds,
    endsEarly: periods.length > 0 && periods.at(-1)!.to >= log.seconds,
    periods,
    poseTopic: pose,
    poseTopics,
    track: trackOf(log, pose, alliance),
    myelin: active ? runs(log.topics.get(active)!.t, log.strings(active), log.seconds).flatMap((r) => (r.value ? [{ path: r.value, from: r.from, to: r.to }] : [])) : [],
    said: step ? runs(log.topics.get(step)!.t, log.strings(step), log.seconds).map((r) => ({ what: r.value.trim(), from: r.from, to: r.to })) : null,
    battery: own(log, "BatteryVoltage") ?? find(log, "/SystemStats/BatteryVoltage", "/PowerDistribution/Voltage"),
    signals: signalsOf(log),
  };
}
