---
title: Fix a problem
description: Find the error message, or what the robot did, and the cause.
---

Look for the error message first. If there is none, look for what the robot did.

## The code stops with an error

The message names the file or the name at fault.

| Message | Fix |
| --- | --- |
| `Myelin.json is for Commands v3, which this project does not have`, when it builds | The project uses Commands v2. Replace `Myelin.json` with [`Myelin-CommandsV2.json`](/start/#1-install-it). |
| `Myelin-CommandsV2.json is for Commands v2, which this project does not have`, when it builds | The project uses Commands v3. Replace it with [`Myelin.json`](/start/#1-install-it). |
| `A robot project has one Myelin: ...`, when it builds | Both files are in `vendordeps`. Delete the one the message says you don't need. |
| `path <file>: ...` or `named points in <file>: ...` | The file is damaged. Save it again from the editor. |
| `field <file>: ...` | Save the field again from the editor's Robot page. |
| `PathEditorNames doesn't match deploy/paths: ...` | Save in the editor, build, and deploy, in that order. |
| `robot.json has no such footprint: ...` | Add the footprint on the Robot page, or fix the event that uses it. |
| `Could not find frc.team5712:myelin-java` | The download moved on January 1, 2027. [Replace Myelin's file](/versions/) in `vendordeps`. |
| `events with no command bound: ...` | Bind each one with `myelin.on` in the robot's constructor, or remove it from the path. If it is meant to have no command, call `myelin.allowUnboundEvents()`. |
| `no path named X`, `no named point X`, `no footprint named X` | The message lists the names that exist. |

## It drives the wrong way

First [check the directions](/start/#check-the-directions).

| What you see | Cause |
| --- | --- |
| It heads for the wrong part of the field | The pose does not start at the field's center with +X toward the blue wall. Check the starting pose and the tag layout. |
| Right on red, backward on blue | Your drive method turns the velocity round for blue a second time. |
| Right on red, a sensible but wrong path on blue | `myelin.withMirroredField()` is missing on a mirrored field, or set on one that is not. |
| It spins as it drives | `getFieldVelocity` returns a robot-relative velocity. |

## It follows the path badly

Plot these three entries from the [log](/guides/telemetry/).

| Plot | A good run | A bad run |
| --- | --- | --- |
| `Speed` with `PlannedSpeed` | The lines lie on each other | `Speed` late everywhere: raise `latencySeconds`. Short on the straights: the plan is faster than the robot, so check the mass and motors. |
| `CrossTrack` | A few centimeters, widest in tight turns | Growing through a turn: the tires hold less than the plan thinks. Lower the friction. |
| `AlongTrack` | Near zero | Steadily negative: the robot cannot keep up. |

| What you see | Cause |
| --- | --- |
| Slow where you expected fast | A slow zone, a tight turn or a fast change of heading. The editor's speed chart shows which. |
| Crawls through a face-point zone | It turns a long way over a short blend. Lengthen the blend. |
| Overshoots or twitches at the end | [Tune the finish](/guides/tuning/#2-drive-and-adjust). |
| Never finishes | It cannot hold the tolerance, or a `finishWhen` condition never comes true. |

## Something else

Each page has its own table: [events](/guides/events/#if-it-goes-wrong), [autos](/guides/autos/#if-it-goes-wrong),
[driving to a spot](/guides/drive-to-pose/#if-it-goes-wrong), [tags](/guides/moving-goals/#if-it-goes-wrong) and
[the sticks](/guides/teleop-limiter/#if-it-goes-wrong).
