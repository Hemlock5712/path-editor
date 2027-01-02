// What a robot follows its path with. Plans are driven with Myelin's follower in simulation, and a partner's robot runs
// PathPlanner or Choreo, so its times are stretched and it is given more room.
//
// From bench/COMPARISON.md (2026-12): the ten courses, each tool tuned, until settled at the end. Ours 23.73 s, Choreo
// 24.42 s, PathPlanner 26.37 s. By course Choreo took 0.97 to 1.09 times as long and PathPlanner 1.03 to 1.19 times. It is
// simulation, and a team that hasn't tuned is slower: as shipped, both stop before they get there.

export const TOOLS = ["myelin", "choreo", "pathplanner"] as const;
export type Tool = (typeof TOOLS)[number];

export const TOOL_NAMES: Record<Tool, string> = { myelin: "Myelin", choreo: "Choreo", pathplanner: "PathPlanner" };

/** How many times as long a drive takes as with Myelin. */
export const TIMES_AS_LONG: Record<Tool, number> = { myelin: 1, choreo: 24.42 / 23.73, pathplanner: 26.37 / 23.73 };

/** How far from its path it may be, metres: about the worst course's end error on wheel odometry alone (the same bench). */
export const MAY_BE_OFF: Record<Tool, number> = { myelin: 0.1, choreo: 0.15, pathplanner: 0.15 };
