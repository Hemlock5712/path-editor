import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { condense } from "../src/run3d/condense.ts";
import { pack, unpack } from "../src/run3d/pack.ts";
import { boxGlb } from "./tinyGlb.ts";

const bounds = (p: Float32Array) => [0, 1, 2].map((k) => { const v = p.filter((_, i) => i % 3 === k); return [Math.min(...v), Math.max(...v)]; }).flat();

describe("the packed robot", () => {
  it("comes back as it went in, to the 0.25 mm grid", async () => {
    const glb = boxGlb("Arm.001", [0.5, 0.1, 0.1], [0, 0, 0.3]);
    const mesh = await condense(new Uint8Array(glb).buffer, { errorMeters: 0.002, smallestMeters: 0.01 });
    const file = await pack({ name: "Box" }, [mesh]);
    const back = await unpack(new Uint8Array(file).buffer);
    expect(back.config).toEqual({ name: "Box" });
    expect(back.meshes[0]!.name).toBe("Arm");
    const [a, b] = [mesh.groups[0]!, back.meshes[0]!.groups[0]!];
    expect(b.colour).toEqual(a.colour);
    expect(b.positions.length).toBe(a.positions.length);
    bounds(b.positions).forEach((v, i) => expect(v).toBeCloseTo(bounds(a.positions)[i]!, 3));
    // a box's faces are flat: every normal is along one axis
    for (let i = 0; i < b.normals.length; i += 4) expect([...b.normals.slice(i, i + 3)].map(Math.abs).sort((x, y) => x - y)).toEqual([0, 0, 127]);
  });

  it("holds our 2026 robot and its five moving parts in under 1.5 MB", async () => {
    const file = readFileSync(new URL("../src/run3d/robots/2026.robot", import.meta.url));
    expect(file.length).toBeLessThan(1.5e6);
    const { config, meshes } = await unpack(new Uint8Array(file).buffer);
    expect((config as { components: unknown[] }).components).toHaveLength(5);
    expect(meshes.map((m) => m.name)).toEqual(["2026 Chassis Assembly", "Dual Wheel Shooter Assembly", "Hood", "4 Bar Intake Pivot", "4 Bar Intake Idle", "Intake Assembly v2"]);
  });
});
