---
title: PosePlanner
description: Plans a path across the field, around its obstacles.
sidebar:
  order: 1
---

`PosePlanner` plans a path from where the robot is to a goal, around the field's obstacles, and returns an ordinary [`Path`](/reference/core/path/) for the follower. It implements `Planner`.

`Myelin.load` builds one for each footprint, and `myelin.planner()` returns the bumpers' one. Build one yourself only in a test. It is written in Rust and needs the vendordep's library. See [Pathfinding](/guides/pathfinding/) and, for how it works, [Pathfinder](/concepts/pathfinder/).

Package: `frc.team5712.path.plan`.

## Example

```java
Planner planner = myelin.planner();

Pose start = new Pose(-6.0, 2.0, 0.0);              // meters and radians
Pose goal = new Pose(1.0, -2.5, Math.PI / 2);
PlanResult plan = planner.plan(start, new FieldSpeeds(0, 0, 0), goal);

double gap = planner.clearanceMeters(goal);          // room around the robot, standing at the goal
```

## Constructors

| Constructor | What it does |
| --- | --- |
| `PosePlanner(FieldMap field, RobotConfig robot, PlannerConfig config)` | Builds the planner for a field, about a tenth of a second on a PC, so do it at boot. Throws `IllegalStateException` when the Rust library is missing, and `IllegalArgumentException` when the field or the settings can't be planned with. |

## Methods

| Method | What it does |
| --- | --- |
| `PlanResult plan(Pose start, FieldSpeeds startVelocity, Pose goal)` | A path from the robot's pose and field velocity to a stop at the goal. |
| `PlanResult plan(Pose start, FieldSpeeds startVelocity, Pose goal, double endSpeed, double endTangent)` | The same, arriving at `endSpeed` in m/s, traveling in the direction `endTangent` in radians. `NaN` means any direction. |
| `double clearanceMeters(Pose pose)` | The gap from the robot's outline, standing at `pose`, to the nearest obstacle or wall, in meters. Below 0 when they overlap. |
| `FieldMap field()` | The field it plans on. |
| `PlannerConfig config()` | Its settings. |
| `double warmUp(int queries)` | Plans this many times and throws the results away, so the first real plan is fast. Returns the time it took, in milliseconds. |
| `void close()` | Gives its memory back. A robot program keeps its planner and never needs this. |

## Good to know

- **It never moves the start or the goal.** Check `PlanResult.clear()` and `minClearanceMeters()`.
- **The same question always gets the same path**, so a log replays the same.
- **One plan at a time for each planner.** A second thread waits.

## More

- [PlanResult](/reference/plan/planresult/), [PlannerConfig](/reference/plan/plannerconfig/) and [FieldMap](/reference/plan/fieldmap/)
- [OnTheFly](/reference/plan/onthefly/): plans, follows and plans again.
