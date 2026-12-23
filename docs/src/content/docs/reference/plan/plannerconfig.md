---
title: PlannerConfig
description: The planner's settings, with the margin, the speed caps and the robot's outline.
sidebar:
  order: 4
---

`PlannerConfig` is the record of settings a [`PosePlanner`](/reference/plan/poseplanner/) is built with: how big the robot is, how much room to leave, and how fast the planned paths may go.

Most teams never write one in code. `Myelin.load` builds it from `robot.json` with `fromRobotFile`, so you change the bumper size and the on-the-fly speed caps by editing the [robot file](/files/robot-file/) in the editor. See [Pathfinding](/guides/pathfinding/).

Package: `frc.team5712.path.plan`.

## Example

```java
// what Myelin.load does: the defaults with the robot file's bumpers and speed caps
// text is the contents of robot.json as a string
Map<String, Object> robotJson = PathFile.asMap(Json.parse(text), "robot.json");
PlannerConfig config = PlannerConfig.fromRobotFile(robotJson);

// by hand: the defaults with a wider margin and gentler limits
// these numbers show the methods. They are not recommended settings.
PlannerConfig gentle = PlannerConfig.DEFAULT
    .withMargin(0.10)
    .withLimits(2.5, 4.0);

PosePlanner planner = new PosePlanner(field, RobotConfig.DEFAULT, gentle);
```

## Components

| Component | `DEFAULT` | What it is |
| --- | --- | --- |
| `double marginMeters` | 0.05 | The gap kept between the robot's outline and everything else, in meters. Where the field has room the planner keeps 0.15 m by itself |
| `double maxMetersPerSecond` | 4.0 | The speed cap of planned paths, in m/s |
| `double maxMetersPerSecondSquared` | 6.0 | The cap on both speeding up and slowing down, in m/s² |
| `Footprint footprint` | the bumpers | The outline planned with: the bumpers, or the bumpers with a mechanism out |

## Constants

| Constant | What it is |
| --- | --- |
| `DEFAULT` | 0.85 m square bumpers, 5 cm margin, 4 m/s and 6 m/s² |

## Constructors

| Constructor | What it does |
| --- | --- |
| `PlannerConfig(marginMeters, maxMetersPerSecond, maxMetersPerSecondSquared, footprint)` | Every component, in the order of the table. A null `footprint` throws `IllegalArgumentException` with a message that says to use `Footprint.bumpers` for the bumpers alone. |

It throws `IllegalArgumentException` with `"bad planner settings"` unless all of these hold:

| Component | Must be |
| --- | --- |
| `marginMeters` | 0 or more |
| `maxMetersPerSecond`, `maxMetersPerSecondSquared` | Above 0 |

## Static methods

| Method | What it does |
| --- | --- |
| `public static PlannerConfig fromRobotFile(Map<String, Object> robot)` | `DEFAULT` with four values taken from a parsed `robot.json`. The margin is always `DEFAULT`'s, and the footprint is the bumpers. Throws `IllegalArgumentException` when a key is present but is not a number, or when the values fail the constructor's checks. |

Every key is optional.

| Key in `robot.json` | Used when absent | What it sets |
| --- | --- | --- |
| `bumperLengthMeters` | 0.85 | The footprint's length, in meters |
| `bumperWidthMeters` | 0.85 | The footprint's width, in meters |
| `onTheFlyMaxMetersPerSecond` | 4 | `maxMetersPerSecond`, in m/s |
| `onTheFlyMaxMetersPerSecondSquared` | 6 | `maxMetersPerSecondSquared`, in m/s² |

## Methods

| Method | What it does |
| --- | --- |
| `PlannerConfig withMargin(double margin)` | A copy with a different margin, in meters. |
| `PlannerConfig withLimits(double maxSpeed, double maxAccel)` | A copy with different caps, in m/s and m/s². |
| `PlannerConfig withFootprint(Footprint outline)` | A copy that plans with `outline`, one of the footprints from `Footprint.fromRobotFile`. |

## Good to know

- **The speed caps are caps.** The speed plan still applies the robot's own traction and motor limits from its `RobotConfig`, so a value above what the robot can do changes nothing.
- **A wider margin closes gaps.** The robot fits through a gap its outline and the margin on each side fit through, at the best angle.
- **The `with` methods go through the constructor**, so they throw the same `IllegalArgumentException` for a bad value.
- **`fromRobotFile` does not read the `footprints` list.** `Footprint.fromRobotFile` does that, and `Myelin.load` combines the two with `withFootprint`.

## More

- [On-the-fly paths](/concepts/on-the-fly/): how much room a plan keeps.
- [PosePlanner](/reference/plan/poseplanner/) and [Footprint](/reference/core/footprint/): what the settings feed.
- [Robot file](/files/robot-file/) and [Myelin](/reference/myelin/myelin/): where the settings come from.
