// The project's sim drivetrain, apart from the editor's state so the planner in Claude (editor/mcp) can use it too.

import { DEFAULT_DRIVE, type DriveSettings, type RobotConfig } from "../../../core/src/index.ts";
import type { SimPreviewSettings } from "../model/project.ts";
import { simFloorCapMetersPerSecondSquared } from "../model/traction.ts";

/**
 * The project's sim drivetrain as the core's DriveSettings. The floor's tread μ caps the chassis at
 * min(μ·g, g·tip/h) with the robot's centre of mass (simFloorCapMetersPerSecondSquared).
 */
export function driveOf(d: SimPreviewSettings, robot: RobotConfig): DriveSettings {
  return {
    latencySeconds: d.latencyMs / 1000,
    lagSeconds: Math.max(0.001, d.lagMs / 1000),
    substepSeconds: DEFAULT_DRIVE.substepSeconds,
    ...(d.gripMu !== null ? { gripMetersPerSecondSquared: simFloorCapMetersPerSecondSquared(d.gripMu, robot) } : {}),
  };
}
