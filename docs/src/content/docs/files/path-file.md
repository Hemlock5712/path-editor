---
title: Path file
description: Every key of a path.json file, with its type, unit and default.
sidebar:
  order: 1
---

A path file holds one drawn path. The editor writes `<name>.path.json` into `deploy/paths/`, and `Myelin.load` reads every one at boot.

## An example

```json
{
  "schema": 5,
  "headingMode": "hold",
  "waypoints": [
    { "x": -6, "y": -2, "tangentDegrees": 0, "headingDegrees": 0 },
    { "x": -3, "y": -1, "tangentScale": 1.2 },
    { "x": -0.5, "y": -1 }
  ],
  "rotationTargets": [
    { "meters": 2.5, "degrees": 90 }
  ],
  "facePointZones": [
    { "fromWaypoint": 1, "toWaypoint": 2, "x": 0, "y": 0, "blendMeters": 0.5 }
  ],
  "constraintZones": [
    { "fromWaypoint": 1.5, "toWaypoint": 2, "maxMetersPerSecond": 1.5 }
  ],
  "events": [
    { "name": "intakeDown", "atWaypoint": 0.5, "footprint": "intakeOut" },
    { "name": "shoot", "atMeters": 4.25 }
  ],
  "maxMetersPerSecond": 4,
  "maxMetersPerSecondSquared": 6,
  "startMetersPerSecond": 0,
  "endMetersPerSecond": 0
}
```

Positions are in meters in the [field frame](/concepts/planning/#the-field-frame): the origin at the center of the field, +X toward the blue alliance wall. Paths are for red, whose half has a negative `x`. Angles are in degrees.

## Places along the path

| Way to write a place | Meaning |
| --- | --- |
| Waypoint-relative | The whole part is a waypoint index, counted from 0. The fraction is how far along the arc to the next waypoint: `1.5` is halfway from waypoint 1 to waypoint 2. |
| Meters | The distance from the first waypoint along the curve |

## Top-level keys

| Key | Type | Unit | Default | Read by |
| --- | --- | --- | --- | --- |
| `schema` | integer | | required | `PathFile`: the file's version, 1 to 4 |
| `headingMode` | string | | `"hold"` | What the heading does with no targets: `"hold"` or `"faceTravel"` |
| `waypoints` | list | | required, at least two | The curve |
| `rotationTargets` | list | | empty | The heading |
| `facePointZones` | list | | empty | The heading |
| `constraintZones` | list | | empty | The speed plan |
| `events` | list | | empty | The follower |
| `startFootprint` | string | | `"bumpers"` | The editor's checks and `Myelin.load` |
| `maxMetersPerSecond` | number | m/s | no cap | The speed plan |
| `maxMetersPerSecondSquared` | number | m/s² | no cap | The speed plan: speeding up and braking |
| `startMetersPerSecond` | number | m/s | 0 | The speed plan |
| `endMetersPerSecond` | number | m/s | 0 | The speed plan and the follower |

- The two maxima must be above zero if present. The start and end speeds must be zero or more.
- An `endMetersPerSecond` above zero makes a rolling end. See [Run one after another](/guides/follow-a-path/#run-one-after-another).

## waypoints

Each entry is a point the path passes through. See [The curve](/concepts/planning/#the-curve).

| Key | Type | Unit | Default | Meaning |
| --- | --- | --- | --- | --- |
| `x` | number | m | required | Field x |
| `y` | number | m | required | Field y |
| `tangentDegrees` | number | degrees | chosen automatically | Direction of travel through the point |
| `tangentScale` | number | | 1 | How long the curve keeps to the tangent. Must be above 0 |
| `headingDegrees` | number | degrees | none | The robot's heading at this waypoint |

Two neighboring waypoints may not be at the same place, except a path of exactly two waypoints at the same place, which is a turn on the spot.

## rotationTargets

Each entry is a heading to reach at a place. See [Heading](/concepts/planning/#the-heading).

| Key | Type | Unit | Default | Meaning |
| --- | --- | --- | --- | --- |
| `waypoint` | number | waypoint-relative | | Where. Set this or `meters`, not both |
| `meters` | number | m | | Where, as a distance along the path |
| `degrees` | number | degrees | required | The heading to reach |

## facePointZones

Each entry is a stretch where the robot faces a field point.

| Key | Type | Unit | Default | Meaning |
| --- | --- | --- | --- | --- |
| `fromWaypoint` | number | waypoint-relative | required | Where the zone starts |
| `toWaypoint` | number | waypoint-relative | required | Where it ends. Must be after the start |
| `x` | number | m | required | The point to face, field x |
| `y` | number | m | required | The point to face, field y |
| `blendMeters` | number | m | 0.5 | Length of the ease in and of the ease out |

## constraintZones

Each entry is a stretch with lower limits. See [The speed plan](/concepts/planning/#the-speed).

| Key | Type | Unit | Default | Meaning |
| --- | --- | --- | --- | --- |
| `fromWaypoint` | number | waypoint-relative | required | Where the zone starts |
| `toWaypoint` | number | waypoint-relative | required | Where it ends. Must be after the start |
| `maxMetersPerSecond` | number | m/s | no cap | Speed cap inside the zone |
| `maxMetersPerSecondSquared` | number | m/s² | no cap | Acceleration and braking cap inside the zone |

## events

Each entry is a named event the follower fires once as the robot passes. See [Do something along the way](/guides/events/).

| Key | Type | Unit | Default | Meaning |
| --- | --- | --- | --- | --- |
| `name` | string | | required | The event's name. Must not be blank |
| `atWaypoint` | number | waypoint-relative | | Where. Set this or `atMeters`, not both |
| `atMeters` | number | m | | Where, as a distance along the path |
| `footprint` | string | | no change | The robot's outline from this event on |

## footprint and startFootprint

A **footprint** is the robot's outline seen from above, named in [robot.json](/files/robot-file/). See [Footprints](/concepts/on-the-fly/#keeping-clear).

- **`"bumpers"` always exists** and means the bumpers alone.
- **`startFootprint`** is the outline at the start of the path. An event's `footprint` changes it from that event on.
- **They do not change how the path is followed.** The editor uses them to check clearance.
- **A name that robot.json does not have** fails at boot, in `Myelin.load`.

## Schema versions

The reader accepts schema 1 to 5. The writer always writes 5.

| Schema | What changed | How an older file is read |
| --- | --- | --- |
| 1 | The first format | |
| 2 | Added `events` | A schema 1 file has no events |
| 3 | Added `headingDegrees` on waypoints and `headingMode` | Schema 1 and 2 files read as `faceTravel`, which is what they did |
| 4 | The WPILib 2027 field frame, +X toward the blue wall | See below |
| 5 | Paths are drawn for red | See below |

Older files were drawn for blue. The reader turns one into red's version of it, so the robot drives what it did before on both
alliances:

- **Schema 4** is turned half a turn: every `x` and `y` is negated, and 180 degrees is added to every direction. On a
  [mirrored field](/guides/follow-a-path/#red-and-blue) only `x` is negated, and a direction becomes 180 degrees minus itself.
- **Schema 1 to 3** had +X toward the red wall, which is a half turn too. The two cancel, so the numbers stay as they are. On a
  mirrored field `y` and every direction are negated.

## How it is written

The writer is deterministic, so a small edit in the editor makes a small git diff.

- Numbers are rounded to 5 decimal places, and trailing zeros are dropped: `1.50000` is written `1.5`.
- Keys are always in the order shown in the example.
- Each waypoint, target, zone and event is on one line.
- Optional values that are not set are left out.

## Errors

Unknown keys are ignored. A file that cannot be used stops the robot code at boot, with an `IllegalStateException` that names the file.

Typical messages are `not a path file: no schema`, `missing 'x'` for a required key, `'tangentScale' must be a number` for a value of the wrong type, and `a path needs at least two waypoints`.

:::caution
A hand-edited file is not checked until something reads it. Open the path in the editor or run the robot code in simulation before you deploy.
:::

## More

