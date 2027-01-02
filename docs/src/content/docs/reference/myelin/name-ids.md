---
title: PathId, AutoId, EventId, PointId
description: The small interfaces that the editor's generated name enums implement.
sidebar:
  order: 8
---

`PathId`, `AutoId`, `EventId` and `PointId` let robot code name a path, an auto, an event or a named point with a constant instead of a string.

You do not implement them: the editor writes `PathEditorNames` into your robot project on every save, and its enums do. [Generated names](/files/generated-names/) describes that file.

## Example

```java
import static frc.robot.PathEditorNames.*;   // frc.robot is the default package

PathCommand toMiddle = myelin.follow(Paths.TO_MIDDLE);                        // a PathId
myelin.on(Events.INTAKE_DOWN, intake.lower());                            // an EventId
PathCommand toDepot = myelin.driveTo(Points.DEPOT, Rotation2d.k180deg);   // a PointId

// The string form does the same thing, but is only checked when the robot program runs
PathCommand same = myelin.follow("ToMiddle");
```

## The interfaces

All are in `frc.team5712.myelin`.

| Interface | Method | Returns | Generated enum |
| --- | --- | --- | --- |
| `PathId` | `String fileName()` | The path file's name without `.path.json`. | `PathEditorNames.Paths` |
| `AutoId` | `String autoName()` | The auto file's name without `.auto.json`. | `PathEditorNames.Autos` |
| `EventId` | `String eventName()` | The event's name as the path files spell it. | `PathEditorNames.Events` |
| `PointId` | `String pointName()` | The named point's name as the editor shows it. | `PathEditorNames.Points` |

## Where each is accepted

Every method that takes one also takes the plain name as a `String`.

| Type | Methods on [`Myelin`](/reference/myelin/myelin/) |
| --- | --- |
| `PathId` | `follow`, `driveToThenFollow`, `path` |
| `AutoId` | `auto` |
| `EventId` | `on` |
| `PointId` | `driveTo`, `point` |

## What catches a wrong name

| Mistake | What happens |
| --- | --- |
| A misspelled constant, such as `Paths.TO_REFE` | The code does not build. |
| A path renamed or deleted in the editor | The constant changes or disappears, and every line that used it stops building. |
| A misspelled string, such as `"ToRefe"` | The code builds, and the robot program throws `NoSuchElementException` when it reaches that line. |
| Paths deployed without rebuilding the code, or the other way around | `Myelin.load` throws `IllegalStateException` at boot and lists the stale constants. |

## Good to know

- **The constant and its name are not the same text.** In the library's test copy of the generated file, `Paths.S_CURVE` carries `SCurve`, `Events.INTAKE_DOWN` carries `intakeDown`, and `Points.SCORE_L` carries `Score L`.
- **The boot check finds the class by its package.** `Myelin.load` looks for `PathEditorNames` in the Java package the project file names, and checks it if it is compiled in.
- **The package can change.** The editor's project settings set it.
- **A project saved before the package was renamed imports `frc.team5712.path.wpilib`.** Save the project in the editor once to regenerate the file.

:::note
`PathEditorNames.java` is rewritten on every save in the editor. Do not edit it by hand.
:::

## More

- [`Myelin`](/reference/myelin/myelin/): the methods that take these types, and the boot check.
- [Do something along the way](/guides/events/): binding commands to events.
