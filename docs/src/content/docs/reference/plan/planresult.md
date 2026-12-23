---
title: PlanResult
description: What one plan produced, with the path, the route figures and the time it took.
sidebar:
  order: 3
---

`PlanResult` is the record that `Planner.plan` returns: the path to follow, or the reason there is none, with figures about the plan.

You meet it when checking a plan by hand, or reading how an on-the-fly command went through `PathCommand.onTheFly().lastPlan()`. The [`PathCommand`](/reference/myelin/pathcommand/) publishes the main figures as telemetry, so for most uses the dashboard is enough. See [Telemetry](/guides/telemetry/) and [Pathfinding](/guides/pathfinding/).

Package: `frc.team5712.path.plan`.

## Example

```java
PlanResult plan = myelin.planner().plan(start, new FieldSpeeds(0, 0, 0), goal);

if (!plan.ok()) {
  // no route: path() is null
  System.out.println("no plan: " + plan.failure());
} else if (!plan.clear()) {
  // there is a path, but the outline comes closer than the margin somewhere
  System.out.println("closest approach " + plan.minClearanceMeters() + " m is inside the margin");
} else {
  Path path = plan.path();
}
```

## Constructors

| Constructor | What it does |
| --- | --- |
| The nine components, in the order of the table below | The public record constructor. It exists because every record has one. Results are made by [`PosePlanner`](/reference/plan/poseplanner/), and there is no reason for robot code to build one. |

## Components

Each is read with a method of the same name, for example `plan.routeLengthMeters()`.

| Component | What it is |
| --- | --- |
| `Path path` | The path to follow. Null when there is no route. |
| `List<double[]> waypoints` | The route's corners in order, start and goal included, each `{x, y}` in meters |
| `double routeLengthMeters` | The length of the corner-to-corner route, before its corners are rounded, in meters |
| `double straightLineMeters` | Start to goal in a straight line, in meters |
| `int tightenings` | How many times a corner that came too close was made tighter |
| `boolean clear` | True when the robot's outline keeps the margin everywhere. Where the start or goal is already closer than that, true when it comes no closer |
| `double minClearanceMeters` | The smallest distance from the robot's outline to an obstacle or wall along the path, in meters. Below 0 when they overlap |
| `double totalMicros` | The whole plan, in microseconds |
| `String failure` | Why there is no route. Null when there is one. |

## Methods

| Method | What it does |
| --- | --- |
| `boolean ok()` | True when there is a path. |

## A failed plan

When there is no route, the record is filled like this.

| Component | Value |
| --- | --- |
| `path` | null |
| `failure` | the planner's reason |
| `waypoints` | an empty list |
| `routeLengthMeters`, `minClearanceMeters` | `Double.NaN` |
| `clear` | false |
| `tightenings` | 0 |
| `totalMicros` | the time it took |
| `straightLineMeters` | as measured |

## Good to know

- **`clear` is about the outline the planner was built with**: the bumpers, or a footprint.
- **A plan with `clear` false still has a path.** The outline comes closer than the margin somewhere, and nothing better was found. `minClearanceMeters` says how close.
- **A robot that starts inside the margin** can still get a clear plan, so check `minClearanceMeters` too.

:::caution
Check `ok()` before using `path()`. It is null on a failed plan.
:::

## More

- [PosePlanner](/reference/plan/poseplanner/): what makes a result.
- [OnTheFly](/reference/plan/onthefly/): `lastPlan()`.
- [Path](/reference/core/path/): the path inside.
