---
title: Follower settings
description: Every setting that changes how the robot follows a path, with its default.
sidebar:
  order: 2
---

These nineteen settings change how the robot follows a path. [Tune it](/guides/tuning/) covers which to change first.

## Where to set them

Set them in the `"follower"` section of [the robot file](/files/robot-file/#follower), by the names below. The robot reads that section at boot, and the editor's simulated preview reads the same section, so what the editor shows is what the robot will do.

```json
"follower": { "easeInPerSecond": 8.0, "latencySeconds": 0.07 }
```

To change one in code instead, on top of the file, use `myelin.withSettings(s -> s.latencySeconds(0.07))`. The editor cannot
see a setting changed that way. The class is `FollowerConfig`.

## Settings

| Setting | Type | Default | What it is |
| --- | --- | --- | --- |
| `latencySeconds` | `double` | 0.05 s | How late the drivetrain answers a command. The plan is read this far ahead in plan time, and never less than one 0.02 s loop. The stopping law leaves this much reaction time. Measure it on the robot. |
| `crossTrackKp` | `double` | 5.0 | Sideways m/s per meter off the path. |
| `headingKp` | `double` | 5.0 | rad/s per radian of heading error. |
| `brakeMetersPerSecondSquared` | `double` | NaN | The stopping law's deceleration, m/s². NaN means the robot's traction limit, so the robot brakes as hard as the plan does. Lower it if the robot overshoots. |
| `easeInPerSecond` | `double` | 12.0 | The ease-in line at the finish, m/s per meter left. |
| `headingEaseInPerSecond` | `double` | 5.0 | The same for heading, rad/s per radian left. |
| `positionToleranceMeters` | `double` | 0.02 m | Finished: this close to the goal. |
| `headingToleranceRadians` | `double` | `Math.toRadians(1.0)` | Finished: this well turned. |
| `holdMeters` | `double` | 0.015 m | Once the finish has stopped on the goal (inside its 3 mm deadband), it leaves the robot alone until it is this far off, so pose noise doesn't have it nudging, and a swerve's modules turning, every loop. Set it to about 5× the pose's noise. Never more than 0.75 × the tolerance. |
| `holdRadians` | `double` | `Math.toRadians(0.75)` | The same for heading, past the 0.3° deadband. Never more than 0.75 × the tolerance. |
| `settledMetersPerSecond` | `double` | 0.05 m/s | Finished: also measured slower than this. |
| `settleSeconds` | `double` | 0.1 s | Finished: all of that held for this long. Raise it if the next command starts while the robot is still rocking. |
| `finishRadiusMeters` | `double` | 0.3 m | Within this of a stopping end the follower stops reading the plan and drives straight at the goal with the stopping law. |
| `goalMoveMeters` | `double` | 0.02 m | A moving goal that has moved less than this, and turned less than `goalMoveRadians`, is the same goal: the path is not planned again. |
| `goalMoveRadians` | `double` | `Math.toRadians(2.0)` | See `goalMoveMeters`. Raise both if a camera's goal has the robot re-planning every loop. |
| `replanMeters` | `double` | 0.20 m | An on-the-fly drive plans again, round the obstacles, when the robot is knocked further than this off its path. |
| `replanCooldownSeconds` | `double` | 0.5 s | At most one such re-plan per this long. |
| `goalReplanMeters` | `double` | 0.10 m | An on-the-fly drive plans again when its moving goal is further than this from the goal the path was planned to. |
| `goalReplanCooldownSeconds` | `double` | 0.2 s | At most one such re-plan per this long. |

## Good to know

- **The defaults have not been tuned on a real robot.** They come from the team's DriveToPose command and from sweeps on the bench's simulated drivetrain.
- **The spin limits are not follower settings.** To change them, set `maxAngularRadPerSec` and `maxAngularRadPerSecSquared` in [the robot file](/files/robot-file/).
- **A robot's own [rail](/robot/rails/) takes the same config.** It uses the reaction time, ease-in slopes and spin limits.

:::note
No setter checks its value. A negative gain or a zero tolerance is accepted, and the follower will misbehave. Change one setting at a time.
:::

## More

- [The follower](/concepts/following/): what each setting does in a step.
- [The stopping law](/concepts/following/#the-stop): the brake and ease-in settings.
- [`PathCommand`](/reference/myelin/pathcommand/): its `withTolerance` sets the finish tolerances for one command.
