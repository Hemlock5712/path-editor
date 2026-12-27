---
title: PathCommand
description: The one Commands v3 command that drives the robot along a drawn or planned path.
sidebar:
  order: 2
---

`PathCommand` drives the robot along a path: one drawn in the editor, one planned around the field's obstacles when the command starts, or the second then the first.

You do not construct one: `follow`, `driveTo`, `driveToMeasured` and `driveToThenFollow` on [`Myelin`](/reference/myelin/myelin/) each return one. The guides are [Follow a path](/guides/follow-a-path/) and [Go around obstacles](/guides/drive-to-pose/#go-around-obstacles). On Commands v2 it is `PathCommandV2`, with the same options: see [Commands v2](/guides/commands-v2/).

## Example

```java
// A looser finish for a spot that does not need to be exact
PathCommand toDepot = myelin.driveTo(Points.DEPOT, Rotation2d.k180deg)
    .withTolerance(0.05, Rotation2d.fromDegrees(2));

// mapGoal is the field map's spot, as the robot measures poses. tracker is the robot's own tag filter (/robot/tag-alignment/).
PathCommand align = myelin.driveToMeasured(() -> mapGoal)
    .withMovingGoal(tracker::getFieldGoal)
    .finishWhen(tracker::hasLock);   // not done until the tag was really seen
```

## Options

Each returns the same command, so they chain. Set them when you build the command.

| Method | Default | What it does |
| --- | --- | --- |
| `withMovingGoal(Supplier<Optional<Pose2d>> goal)` | none | The end of the path follows this goal: a pose as the robot measures it, in the frame of the robot's own pose, never turned for red. Read every loop, and an empty value keeps the last goal. Give it a goal that is already filtered, such as the one in [Aligning on a tag](/robot/tag-alignment/). |
| `finishWhen(BooleanSupplier ready)` | none | The robot drives to the end and holds it, and the command does not finish until `ready` returns `true`. A path with a rolling end ignores it. |
| `withTolerance(double meters, Rotation2d heading)` | 0.02 m and 1°, or what `withSettings` set | Finished only once the robot is within `meters` of the goal, within `heading` of its heading, and stopped. |
| `withFootprint(Supplier<String> footprintName)` | `Myelin.withFootprint`, or `"bumpers"` | A planned path plans with this [footprint](/concepts/on-the-fly/#keeping-clear) from `robot.json`. Read once, when the command starts. An unknown name throws `NoSuchElementException` then. It changes nothing on a drawn path. |

### On each kind of command

| Built by | `withMovingGoal`, `finishWhen`, `withTolerance` | `withFootprint` |
| --- | --- | --- |
| `follow` | Apply to the drawn path's end. | No effect. |
| `driveTo`, `driveToMeasured` | Apply to the planned path's end. | Applies. |
| `driveToThenFollow` | Apply to the drawn path's end, not to the drive to its start. | Applies to the drive to the start. |

### What a moving goal does

| When | What happens |
| --- | --- |
| The goal moves more than 2 cm or 2° | The rest of the path is planned again from the robot's progress to the goal, with no obstacles. |
| The robot is within 0.3 m of the end | It drives straight to the goal. |
| A planned path's goal is more than 0.10 m from where the path was planned to | The whole path is planned again around the obstacles, at most once every 0.2 s. A drawn path does not know the obstacles. |
| A planned path starts and the supplier already has a value | That value is where the first plan goes. |

## What the command does

| Moment | A drawn path | A planned path |
| --- | --- | --- |
| Built | Its follower is made. No path work is left for the start. | Nothing. |
| Starts | Reads the clock, the pose, the velocity and the alliance, and starts the follower. | Reads the alliance and the footprint, then the clock, the pose and the velocity, and plans. This takes a few milliseconds. |
| Each loop | Reads the pose, the velocity and the clock, takes one follower step, sends the velocity, publishes telemetry, and forks the command bound to each event that fired. | The same without events, and it plans again when the robot is more than 0.2 m off the path, at most once every 0.5 s. |
| Finishes | Sends zero velocity, with zero wheel forces if those are in use. On a rolling end it sends nothing. | Sends zero velocity. From `driveToThenFollow` it waits one loop, then follows the drawn path from its own last command. |
| No route | Does not apply. | Sends zero velocity and ends at once, without throwing. A `driveToThenFollow` does not go on to its path. |
| Canceled | Stops the follower, sends zero velocity and marks the path as no longer active in telemetry. | The same. After a `driveToThenFollow` hand-over, the cancel goes to the drawn path. |

## The hand-over after a rolling end

A **rolling end** is a drawn path whose end speed is above zero.

| Step | What happens |
| --- | --- |
| The path finishes | It finishes as the robot passes the end, sends nothing more, and leaves its last commanded velocity with the `Myelin`. |
| A drawn path starts within 0.1 s, on the library's clock | It starts from that velocity in place of the measured one, so the chain has no stop in it. The velocity is taken once. |
| Nothing starts within 0.1 s | The velocity is dropped, and the next drawn path starts from the measured velocity. |
| A planned path starts | It always starts from the measured velocity. |

## For logging and tests

| Method | Returns | What it gives |
| --- | --- | --- |
| `follower()` | `PathFollower` | The follower driving the robot. A drawn path has one from the moment the command is built. A planned path has one once it has started, and a new one after each re-plan. `null` before a planned path's first start and when no route was found. |
| `onTheFly()` | `OnTheFly` | A planned path's current run: its last plan, its re-plan count and why it failed. `null` on a drawn path and before the first start. |

## Command methods

The scheduler calls `run` and `onCancel`. Robot code does not.

| Method | What it does |
| --- | --- |
| `name()` | The path's file name from `follow`, `"Pathfind"` from `driveTo(Pose2d)` and `driveToMeasured`, `"Pathfind <point>"` from `driveTo` with a point, `"Pathfind to <path>"` from `driveToThenFollow`. Also the telemetry table's name. |
| `requirements()` | The one `Mechanism` given to `Myelin.load`. |
| `run(Coroutine coroutine)` | Everything in "What the command does". Each start resets the follower, so the command can run again after it finishes or is canceled. |
| `onCancel()` | The "Canceled" row above. |

## Good to know

- **A forked event command ends when the path command ends**, unless it has finished first. Start a long action near the end of a path from your own command sequence.
- **Give a command that uses `finishWhen` a timeout.** If `ready` never becomes `true`, the command never finishes and the drivetrain stays held at the goal.
- **`withTolerance` on a drawn path makes a new follower.** Call `follower()` after the options, not before.
- **Commands with the same name share one telemetry table.** Two `driveTo(Pose2d)` commands are both named `"Pathfind"`.
- **Planning is the only path work after boot.** It has not been timed on a roboRIO.

## More

- [Run one after another](/guides/follow-a-path/#run-one-after-another), [Line up on a tag](/guides/moving-goals/) and [Do something along the way](/guides/events/): the guides for each option.
- [The follower](/concepts/following/), [On-the-fly paths](/concepts/on-the-fly/) and [Events](/guides/events/#when-it-runs): how it works.
- [Log entries](/guides/telemetry/): the entries under `/Telemetry/Path/<name>/`.
