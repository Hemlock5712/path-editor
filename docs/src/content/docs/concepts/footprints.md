---
title: Footprints
description: How the library describes a robot with a mechanism sticking out past its bumpers.
sidebar:
  order: 18
---

With an intake down or an arm out, the robot is bigger than its bumpers. A **footprint** is a named outline: the
bumpers plus how far a mechanism reaches past them to the front, back, left and right.

## What it does

Name each footprint in [the robot file](/files/robot-file/). The footprint `bumpers` always exists.

```json
{
  "bumperLengthMeters": 0.85,
  "bumperWidthMeters": 0.85,
  "footprints": [
    { "name": "intakeOut", "frontMeters": 0.3, "retractSeconds": 0.4 },
    { "name": "armUp", "frontMeters": 0.15, "backMeters": 0.1 }
  ]
}
```

1. A [path event](/concepts/path-events/) with a `footprint` key switches the outline. A path that begins with a
   mechanism already out carries `startFootprint`.
2. From the event on, the editor draws the new outline. Its clearance checks, its optimizer and its Route around
   tool all use it.
3. When a later event switches to a smaller outline, the editor keeps the larger one for its `retractSeconds`.
4. At boot, `Myelin.load` builds a [planner](/concepts/pathfinder/) for each footprint. It
   stops the robot program if a path names a footprint that `robot.json` does not have.
5. The planner works out which headings the footprint fits at everywhere on the field, and turns the robot on the
   way where it has to. Then it checks the footprint itself along the finished path.
6. Robot code chooses the footprint with `withFootprint`, on `myelin` for every command or on one command.
   Without it, commands plan with `bumpers`.

```java
// Read when each command starts
myelin.withFootprint(() -> intake.isOut() ? "intakeOut" : "bumpers");
```

:::caution
The footprint is read once, when the command starts. Start the command with the largest outline the robot will
have during it.
:::

## The numbers

| Name | Value | Unit | What it is |
| --- | --- | --- | --- |
| `bumperLengthMeters` | 0.85 | m | Bumper length when the robot file does not set it |
| `bumperWidthMeters` | 0.85 | m | Bumper width when the robot file does not set it |
| `name` | required | | What events and robot code call it. Unique, and not `bumpers`. |
| `frontMeters`, `backMeters`, `leftMeters`, `rightMeters` | 0 | m | How much further than the bumpers it reaches on that side. Must be 0 or more. |
| `retractSeconds` | 0 | s | How long the mechanism takes to come back in |
| Planner margin | 0.05, and 0.15 where there is room | m | Kept from every obstacle |

A robot file that breaks these rules fails at boot with a message naming the footprint.

## What it does not do

- **It does not move the mechanism.** Your robot code still deploys and retracts the intake.
- **It does not change how a drawn path is followed.** The path's footprint keys are there for the editor's
  checks.
- **It has not been tried on a real robot.** The behavior here comes from the library's unit tests on the 2026
  field.

## More

- [On-the-fly paths](/concepts/on-the-fly/) and the [path file](/files/path-file/)
- [Footprint](/reference/core/footprint/) and [PosePlanner](/reference/plan/poseplanner/)
- [Myelin](/reference/myelin/myelin/) and [PathCommand](/reference/myelin/pathcommand/): `withFootprint`.
