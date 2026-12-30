// BLine-Web's own Generate, on paths from stdin: the handoff radii and speed caps a team's path file would have.
//
//   node bench/bline/plan.mjs path/to/BLine-Web < in.json > out.json
//
// in:  {"limits": {default_max_velocity_meters_per_sec, ...}, "paths": {name: {path_elements}}, "largest": m or null},
//      in BLine-Web's model.
// out: {name: {"path": the path file BLine-Lib reads, "seconds": BLine-Web's simulated time, "status"}}
// A wide handoff cuts inside its waypoint. With "largest", every radius Generate made wider than that is pinned at it by
// hand and Generate runs again, which leaves a pinned one alone: what someone would do in the editor.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const esbuild = createRequire(join(here, "../../editor/app/package.json"))("esbuild");
const core = join(process.argv[2], "src", "core");
const built = await esbuild.build({
  stdin: {
    contents: `export { autoRadiiCapSolveInput } from "./constraints/autoConstraintGeneration";
export { autoVelocityConstraintsFromOrdinalMap } from "./constraints/autoVelocityApply";
export { autoVelocityConstraintForCap } from "./constraints/autoVelocityConstraints";
export { serializePath } from "./io/projectSerde";
export { createPathModel, countAnchorElements } from "./model/path";
export { createProjectConfig } from "./config/projectConfig";
export { simulatePath } from "./sim";`,
    resolveDir: core, loader: "ts",
  },
  bundle: true, format: "esm", platform: "node", write: false, logLevel: "error",
});
const bline = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].contents).toString("base64"));

const { limits, paths, largest } = JSON.parse(readFileSync(0, "utf8"));
const config = bline.createProjectConfig({ kinematic_constraints: limits });
const k = config.kinematic_constraints;
const settings = {
  velocitySafetyFactor: k.default_auto_velocity_velocity_safety_factor,
  accelerationSafetyFactor: k.default_auto_velocity_acceleration_safety_factor,
  mergeToleranceMps: k.default_auto_velocity_merge_tolerance_meters_per_sec,
};
const meta = {
  velocity_safety_factor: settings.velocitySafetyFactor,
  acceleration_safety_factor: settings.accelerationSafetyFactor,
};
const generate = (path) => bline.autoRadiiCapSolveInput(path, config, settings);
const pinned = (path) => {
  let changed = false;
  const path_elements = path.path_elements.map((e) => {
    const point = e.translation_target ?? e;
    if (point.handoff_radius_source !== "auto") return e;
    const wide = point.intermediate_handoff_radius_meters > largest;
    changed ||= wide;
    const next = { ...point, intermediate_handoff_radius_meters: wide ? largest : null };
    if (wide) next.handoff_radius_source = "manual";
    else delete next.handoff_radius_source;
    return e.translation_target ? { ...e, translation_target: next } : next;
  });
  return changed ? { ...path, path_elements } : null;
};
const out = {};
for (const [name, given] of Object.entries(paths)) {
  let solved = generate(bline.createPathModel(given));
  // pinning one can widen another, so until none is too wide
  for (let again = largest && pinned(solved.path); again; again = pinned(solved.path)) solved = generate(again);
  const caps = new Map(solved.profile.segmentCaps.map((c) => [c.targetOrdinal, bline.autoVelocityConstraintForCap(c, meta)]));
  const path = {
    ...solved.path,
    ranged_constraints: bline.autoVelocityConstraintsFromOrdinalMap(
      caps, bline.countAnchorElements(solved.path.path_elements), settings.mergeToleranceMps),
  };
  out[name] = { path: bline.serializePath(path), seconds: bline.simulatePath(path, config).total_time_s, status: solved.status };
}
process.stdout.write(JSON.stringify(out));
