---
title: FollowerConfig
description: The eight follower settings a team may change, with their defaults.
sidebar:
  order: 2
---

`frc.team5712.path.follow.FollowerConfig` is a record that holds the robot model and the nineteen settings a team may change for [`PathFollower`](/reference/follow/pathfollower/).

Robot code rarely makes one: [`Myelin`](/reference/myelin/myelin/) holds the one that every [`PathCommand`](/reference/myelin/pathcommand/) and [`DriverAssist`](/reference/myelin/driverassist/) uses, and `myelin.withSettings` changes it. [Tuning](/guides/tuning/) covers which settings to change and in what order.

## Where to set them

Set them in the `"follower"` section of [the robot file](/files/robot-file/#follower), by the names below. The robot reads that section at boot, and the editor's simulated preview reads the same section, so what the editor shows is what the robot will do.

```json
"follower": { "easeInPerSecond": 8.0, "latencySeconds": 0.07 }
```

`myelin.withSettings` still changes them in code, on top of the file. The editor cannot see a setting changed that way.

## Example

```java
// What Myelin starts with: the defaults. myelin.robot() is the robot file.
FollowerConfig config = FollowerConfig.defaults(myelin.robot());

// The defaults with two settings changed.
// These numbers show the shape of the call. They are not values to copy.
FollowerConfig measured = FollowerConfig.builder(myelin.robot())
    .latencySeconds(0.04)
    .positionToleranceMeters(0.03)
    .build();
```

## Settings

These are the record's components. Each has an accessor of the same name.

| Component | Type | Default | What it is |
| --- | --- | --- | --- |
| `robot` | [`RobotConfig`](/reference/core/robotconfig/) | required | The robot model: the limiter's motor curve, spin lever, traction limit and spin limits. |
| `latencySeconds` | `double` | 0.05 s | How late the drivetrain answers a command. The plan is read this far ahead in plan time, and never less than one 0.02 s loop. The stopping law leaves this much reaction time. Measure it on the robot. |
| `crossTrackKp` | `double` | 5.0 | Sideways m/s per meter off the path. |
| `headingKp` | `double` | 5.0 | rad/s per radian of heading error. |
| `brakeMetersPerSecondSquared` | `double` | NaN | The stopping law's deceleration, m/s². NaN means the robot's traction limit, so the robot brakes as hard as the plan does. Lower it if the robot overshoots. |
| `easeInPerSecond` | `double` | 12.0 | The ease-in line at the finish, m/s per meter left. |
| `headingEaseInPerSecond` | `double` | 5.0 | The same for heading, rad/s per radian left. |
| `positionToleranceMeters` | `double` | 0.02 m | Finished: this close to the goal. |
| `headingToleranceRadians` | `double` | `Math.toRadians(1.0)` | Finished: this well turned. |
| `holdMeters` | `double` | 0.015 m | Once the finish has stopped on the goal (inside its 3 mm deadband), it leaves the robot alone until it is this far off, so pose noise doesn't have it nudging, and a swerve's modules turning, every loop. Set it to about 5× the pose's noise. The width used is `holdWidthMeters()`. |
| `holdRadians` | `double` | `Math.toRadians(0.75)` | The same for heading, past the 0.3° deadband. The width used is `holdWidthRadians()`. |
| `settledMetersPerSecond` | `double` | 0.05 m/s | Finished: also measured slower than this. |
| `settleSeconds` | `double` | 0.1 s | Finished: all of that held for this long. Raise it if the next command starts while the robot is still rocking. |
| `finishRadiusMeters` | `double` | 0.3 m | Within this of a stopping end the follower stops reading the plan and drives straight at the goal with the stopping law. |
| `goalMoveMeters` | `double` | 0.02 m | A moving goal that has moved less than this, and turned less than `goalMoveRadians`, is the same goal: the path is not planned again. |
| `goalMoveRadians` | `double` | `Math.toRadians(2.0)` | See `goalMoveMeters`. Raise both if a camera's goal has the robot re-planning every loop. |
| `replanMeters` | `double` | 0.20 m | An on-the-fly drive plans again, round the obstacles, when the robot is knocked further than this off its path. |
| `replanCooldownSeconds` | `double` | 0.5 s | At most one such re-plan per this long. |
| `goalReplanMeters` | `double` | 0.10 m | An on-the-fly drive plans again when its moving goal is further than this from the goal the path was planned to. |
| `goalReplanCooldownSeconds` | `double` | 0.2 s | At most one such re-plan per this long. |

## Constructor

| Constructor | What it does |
| --- | --- |
| The record's canonical constructor | Public, with all eighteen components in the order above. It checks nothing. The builder is the usual way to make a config. |

## Static methods

| Method | Returns | What it does |
| --- | --- | --- |
| `defaults(RobotConfig robot)` | `FollowerConfig` | The defaults for a robot. |
| `builder(RobotConfig robot)` | `FollowerConfig.Builder` | A builder with every setting at its default. |
| `fromRobotFile(RobotConfig robot, Map<String, Object> robotFile)` | `FollowerConfig` | The defaults, with whatever the parsed robot file's `"follower"` section sets. Throws `IllegalArgumentException` for a key that is not a setting or not a number. `Myelin.load` calls this. |

## Instance methods

| Method | Returns | What it does |
| --- | --- | --- |
| `toBuilder()` | `FollowerConfig.Builder` | A builder that starts from this config's values. |
| `maxOmegaRadPerSec()` | `double` | The spin cap in use, rad/s: `robot.spinCapRadPerSec()`, the robot's `maxAngularRadPerSec`, or 540°/s if it has none. The plan uses the same. |
| `maxAlphaRadPerSecSquared()` | `double` | The spin acceleration cap in use, rad/s²: `robot.spinAccelCapRadPerSecSquared()`, the robot's `maxAngularRadPerSecSquared`, or 720°/s² if it has none. The plan uses `tractionShare` of the same. Used by the limiter and the heading's stopping law. |
| `brakeDecel()` | `double` | The stopping law's deceleration in use, m/s²: `brakeMetersPerSecondSquared`, or the robot's traction limit when that is NaN. |
| `holdWidthMeters()` | `double` | The hold in use, m: `holdMeters`, but at most 0.75 × `positionToleranceMeters` and at least the 3 mm deadband. A robot holding the goal is then always inside the tolerance, so the path finishes. 1.5 cm at the defaults; 7.5 mm at a 1 cm tolerance. |
| `holdWidthRadians()` | `double` | The same for heading: `holdRadians`, at most 0.75 × `headingToleranceRadians`, at least 0.3°. 0.75° at the defaults; 0.375° at a 0.5° tolerance. |

## FollowerConfig.Builder

Every setting starts at its default. Each setter returns the builder, except `set`.

| Method | Sets |
| --- | --- |
| `latencySeconds(double v)` | `latencySeconds`, seconds |
| `crossTrackKp(double v)` | `crossTrackKp` |
| `headingKp(double v)` | `headingKp` |
| `brakeMetersPerSecondSquared(double v)` | `brakeMetersPerSecondSquared`, m/s². NaN for the traction limit. |
| `easeInPerSecond(double v)` | `easeInPerSecond` |
| `headingEaseInPerSecond(double v)` | `headingEaseInPerSecond` |
| `positionToleranceMeters(double v)` | `positionToleranceMeters`, meters |
| `headingToleranceRadians(double v)` | `headingToleranceRadians`, radians |
| `holdMeters(double v)`, `holdRadians(double v)` | The hold at the goal, meters and radians |
| `settledMetersPerSecond(double v)`, `settleSeconds(double v)` | What stopped means at the finish |
| `finishRadiusMeters(double v)` | Where the finish takes over, meters |
| `goalMoveMeters(double v)`, `goalMoveRadians(double v)` | When a moving goal counts as moved |
| `replanMeters(double v)`, `replanCooldownSeconds(double v)` | When an on-the-fly drive plans again after a shove |
| `goalReplanMeters(double v)`, `goalReplanCooldownSeconds(double v)` | When it plans again because its goal moved |
| `set(String name, double v)` | The setting with that component name. Returns `true`, or `false` for an unknown name, so it does not chain. For option maps such as the bench's and the robot file's. |
| `build()` | Returns the `FollowerConfig`. |

## Good to know

- **The defaults have not been tuned on a real robot.** They come from the team's DriveToPose command and from sweeps on the bench's simulated drivetrain.
- **The spin limits are not follower settings.** To change them, set `maxAngularRadPerSec` and `maxAngularRadPerSecSquared` in [the robot file](/files/robot-file/).
- **The builder's constructor is private.** Use `FollowerConfig.builder(robot)` or `toBuilder()`.
- **A robot's own [rail](/robot/rails/) takes the same config.** It uses the reaction time, ease-in slopes and spin limits.

:::note
No setter checks its value. A negative gain or a zero tolerance is accepted, and the follower will misbehave. Change one setting at a time.
:::

## More

- [The follower](/concepts/the-follower/): what each setting does in a step.
- [The stopping law](/concepts/stopping-law/): the brake and ease-in settings.
- [`PathCommand`](/reference/myelin/pathcommand/): its `withTolerance` sets the finish tolerances for one command.
