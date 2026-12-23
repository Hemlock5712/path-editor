// The 3D view's own maths: when parts move, reading the run between loops, and slimming a model.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cleanName, condense } from "../src/run3d/condense.ts";
import { placePlain } from "../src/run3d/plainGlb.ts";
import { partOffset, rides, START, type Motion } from "../src/run3d/motion.ts";
import { wheelsAt, wheelTrack } from "../src/run3d/wheels.ts";
import { runOnField, runPoseAt, runSpeeds } from "../src/run3d/run.ts";
import { stationAt } from "../src/run3d/stations.ts";
import { boxGlb } from "./tinyGlb.ts";

const motion = (m: Partial<Motion>): Motion => ({ id: "m", event: "out", part: 0, kind: "turn", axis: "y", to: 90, seconds: 1, ...m });

describe("moving parts", () => {
  const out = [motion({})];

  it("stay where the CAD has them until the event fires, then go and stay there", () => {
    const at = (t: number) => partOffset(out, [{ name: "out", t: 2 }], 0, t).turn.y;
    expect(at(1.99)).toBe(0);
    expect(at(2.5)).toBeCloseTo(45);
    expect(at(3)).toBe(90);
    expect(at(9)).toBe(90);
  });

  it("don't move for another part's motion, or an event that never fired", () => {
    expect(partOffset(out, [{ name: "out", t: 0 }], 1, 5).turn.y).toBe(0);
    expect(partOffset(out, [{ name: "out", t: Number.NaN }], 0, 5).turn.y).toBe(0);
  });

  it("turn back from where they are when a motion is cut short", () => {
    const both = [...out, motion({ event: "in", to: 0 })];
    const fired = [{ name: "out", t: 0 }, { name: "in", t: 0.5 }];
    expect(partOffset(both, fired, 0, 0.5).turn.y).toBeCloseTo(45);
    expect(partOffset(both, fired, 0, 1).turn.y).toBeCloseTo(22.5);
    expect(partOffset(both, fired, 0, 1.5).turn.y).toBe(0);
  });

  it("are already there at the start of the path", () => {
    expect(partOffset([motion({ event: START, kind: "slide", axis: "z", to: 0.3 })], [], 0, 0).slide.z).toBe(0.3);
  });

  it("know what carries them, through other parts", () => {
    const rig = { motions: [], carriedBy: { 2: 1, 1: 0 } };
    expect(rides(rig, 2, 0)).toBe(true);
    expect(rides(rig, 0, 2)).toBe(false);
  });
});

describe("the run between loops", () => {
  const run = { t: [0, 0.02, 0.04], x: [0, 0.04, 0.08], y: [0, 0, 0], heading: [3.1, -3.1, -3.1] };

  it("is interpolated, turning the short way, and held at the ends", () => {
    const p = runPoseAt(run, 0.01);
    expect(p.x).toBeCloseTo(0.02);
    expect(Math.cos(p.heading)).toBeCloseTo(-1);
    expect(runPoseAt(run, 5).x).toBeCloseTo(0.08);
    expect(runPoseAt(run, -1).x).toBe(0);
  });

  it("has the speed the robot really went", () => {
    for (const v of runSpeeds(run)) expect(v).toBeCloseTo(2);
  });
});

describe("the run on red", () => {
  const stance = { z: 0.1, tiltX: 0.2, tiltY: 0.05 };
  const run = { t: [0, 0.02], x: [6, 5.9], y: [1, 1], heading: [0, 0], bump: { stances: [stance, stance] } } as unknown as Parameters<typeof runOnField>[0];

  it("is left alone on blue", () => {
    expect(runOnField(run, "BLUE")).toBe(run);
  });

  it("is turned half-way round, slopes too", () => {
    const p = runPoseAt(runOnField(run, "RED_HALF_TURN"), 0);
    expect([p.x, p.y, p.z, p.tiltX, p.tiltY]).toEqual([-6, -1, 0.1, -0.2, -0.05]);
    expect(Math.cos(p.heading)).toBeCloseTo(-1);
  });

  it("is mirrored on a mirrored field", () => {
    const p = runPoseAt(runOnField(run, "RED_MIRROR"), 0);
    expect([p.x, p.y, p.z, p.tiltX, p.tiltY]).toEqual([-6, 1, 0.1, -0.2, 0.05]);
    expect(Math.cos(p.heading)).toBeCloseTo(-1);
  });
});

describe("the driver stations", () => {
  const at = (frame: Parameters<typeof stationAt>[1]) => ([1, 2, 3] as const).map((s) => stationAt(s, frame, 16));

  it("are behind the alliance's own wall, numbered from the driver's left", () => {
    // blue looks towards -x, so its left is -y; red looks towards +x, so its left is +y
    expect(at("BLUE")).toEqual([{ x: 8.9, y: -3.08 }, { x: 8.9, y: -1.25 }, { x: 8.9, y: 1.83 }]);
    expect(at("RED_HALF_TURN")).toEqual([{ x: -8.9, y: 3.08 }, { x: -8.9, y: 1.25 }, { x: -8.9, y: -1.83 }]);
    expect(at("RED_MIRROR")).toEqual([{ x: -8.9, y: 1.83 }, { x: -8.9, y: -1.25 }, { x: -8.9, y: -3.08 }]);
  });
});

describe("the wheels", () => {
  const t = Array.from({ length: 51 }, (_, i) => i * 0.02);
  const zeros = t.map(() => 0);
  const last = (track: ReturnType<typeof wheelTrack>) => track.map((w) => w.at(-1)!);

  it("point the way the robot goes, whichever way it faces, and roll as far as it went", () => {
    const facingLeft = { t, x: t.map((s) => s), y: zeros, heading: t.map(() => Math.PI / 2) };
    for (const w of last(wheelTrack(facingLeft, 0.3, 0.05))) {
      expect(w.steer).toBeCloseTo(-Math.PI / 2);
      expect(w.roll).toBeCloseTo(1 / 0.05);
    }
  });

  it("turn across the corners to spin on the spot", () => {
    const spin = { t, x: zeros, y: zeros, heading: t.map((s) => Math.atan2(Math.sin(4 * s), Math.cos(4 * s))) };
    const track = wheelTrack(spin, 0.3, 0.05);
    expect(track.map((w) => Math.round((w[10]!.steer * 180) / Math.PI))).toEqual([135, 45, -135, -45]);
    for (const w of last(track)) expect(w.roll).toBeCloseTo((4 * 0.3 * Math.SQRT2) / 0.05, 1);
  });

  it("roll backwards rather than turn right round, and stay put when stopped", () => {
    const there = t.map((s) => (s < 0.5 ? s : 1 - s));
    const back = last(wheelTrack({ t, x: there, y: zeros, heading: zeros }, 0.3, 0.05))[0]!;
    expect(back.steer).toBeCloseTo(0);
    expect(back.roll).toBeCloseTo(0);
    expect(last(wheelTrack({ t, x: zeros, y: zeros, heading: zeros }, 0.3, 0.05))[0]).toEqual({ steer: 0, roll: 0 });
  });

  it("are read between loops and held at the ends", () => {
    const run = { t, x: t.map((s) => s), y: zeros, heading: zeros };
    const track = wheelTrack(run, 0.3, 0.05);
    expect(wheelsAt(track, run, 0.51)[0]!.roll).toBeCloseTo(0.51 / 0.05);
    expect(wheelsAt(track, run, 99)[0]!.roll).toBeCloseTo(1 / 0.05);
    expect(wheelsAt(track, run, -1)[0]!.roll).toBe(0);
  });
});

describe("slimming a model", () => {
  const slim = (glb: Uint8Array) => condense(glb.slice().buffer as ArrayBuffer, { errorMeters: 0.002, smallestMeters: 0.015 });

  it("keeps the size, place, colour and name", async () => {
    const m = await slim(boxGlb("Hood.002", [0.4, 0.2, 0.1], [1, 2, 3]));
    expect(m.name).toBe("Hood");
    expect(m.triangles).toBe(12);
    expect(m.groups[0]!.colour).toEqual([1, 0.5, 0]);
    const xs = m.groups[0]!.positions.filter((_, i) => i % 3 === 0);
    expect(Math.min(...xs)).toBeCloseTo(0.8);
    expect(Math.max(...xs)).toBeCloseTo(1.2);
    // a box's faces point along the axes, not smoothed round its edges
    const n = m.groups[0]!.normals;
    for (let i = 0; i < n.length; i += 4) expect(Math.max(Math.abs(n[i]!), Math.abs(n[i + 1]!), Math.abs(n[i + 2]!))).toBe(127);
  });

  it("leaves out what is too small to see", async () => {
    expect((await slim(boxGlb("Screw", [0.004, 0.004, 0.01]))).triangles).toBe(0);
  });

  it("says what is wrong with a file that isn't a model", async () => {
    await expect(slim(new Uint8Array(40))).rejects.toThrow("not a .glb");
  });

  it("drops only what Blender and the CAD add to names", () => {
    expect(cleanName("Dual Wheel Shooter Assembly <1>.002")).toBe("Dual Wheel Shooter Assembly");
    expect(cleanName("Intake Assembly v2")).toBe("Intake Assembly v2");
  });
});

describe("a robot from CAD as one .glb", () => {
  const box = async (size: readonly [number, number, number], at: readonly [number, number, number]) => condense(boxGlb("Robot", size, at).buffer as ArrayBuffer, { errorMeters: 0.002, smallestMeters: 0.015 });

  it("stands on the floor with its base in the middle, whichever side is the front", async () => {
    // glTF: 0.9 m long (x), 0.2 m tall (y), 0.7 m wide (z), away from the origin; so CAD's middle is (0.5, -0.4)
    const mesh = await box([0.9, 0.2, 0.7], [0.5, 0.3, 0.4]);
    const ahead = placePlain(mesh, 0).position;
    expect(ahead[0]).toBeCloseTo(-0.5);
    expect(ahead[1]).toBeCloseTo(0.4);
    expect(ahead[2]).toBeCloseTo(-0.2);
    const turned = placePlain(mesh, 90).position; // (0.5, -0.4) turned 90° left is (0.4, 0.5)
    expect(turned[0]).toBeCloseTo(-0.4);
    expect(turned[1]).toBeCloseTo(-0.5);
  });

  it("isn't shifted by an arm that reaches out up high", async () => {
    const base = await box([0.8, 0.2, 0.8], [0, 0.1, 0]);
    const arm = await box([0.8, 0.1, 0.1], [0.8, 0.9, 0]);
    expect(placePlain({ ...base, groups: [...base.groups, ...arm.groups] }, 0).position[0]).toBeCloseTo(0);
  });

  it("works on what SolidCraft exports: bumpers 0.86 m square about (0.45, 0.45), 40 mm up, an arm out the front", async () => {
    const file = readFileSync(join(import.meta.dirname, "fixtures", "solidcraft-robot.glb"));
    const mesh = await condense(new Uint8Array(file).buffer, { errorMeters: 0.002, smallestMeters: 0.015 });
    const [x, y, z] = placePlain(mesh, 0).position;
    expect(x).toBeCloseTo(-0.45, 3);
    expect(y).toBeCloseTo(-0.45, 3);
    expect(z).toBeCloseTo(-0.04, 3);
  });

  it("is refused when it can't be in metres", async () => {
    expect(() => placePlain({ name: "", groups: [], triangles: 0, sourceTriangles: 0 }, 0)).toThrow("nothing");
    const mm = await box([900, 200, 700], [0, 0, 0]);
    expect(() => placePlain(mm, 0)).toThrow("metres");
  });
});
