---
title: Commands v2
description: Use the library in a robot project written with Commands v2.
sidebar:
  order: 11
---

A robot project has Commands v2 or Commands v3, never both. The other pages use v3. On v2, build a `MyelinV2` in place
of a `Myelin`, and every method on it has the same name.

:::caution
`MyelinV2` needs version 2027.0.0-beta-2 or later. See [Versions](/versions/).
:::

## Load the library

Do this once, in the drivetrain subsystem's constructor.

```java
import frc.team5712.myelin.*;

MyelinV2 myelin = MyelinV2.load(
    this,                                       // the drivetrain, the Subsystem every command requires
    () -> getPose(),                            // where the robot is
    () -> getFieldVelocity(),                   // how fast, field-relative
    velocity -> driveFieldVelocity(velocity));  // how to drive
```

## Build an autonomous

```java
import static frc.robot.PathEditorNames.*;

// Bind the events first. A group reads what its commands require when it is built.
myelin.on(Events.INTAKE_DOWN, intake.lower())
    .requireAllEventsBound();

// Each path is a Commands v2 command, so it goes in a group like any other
Command auto = Commands.sequence(
    myelin.follow(Paths.TO_REEF),
    shooter.shoot(),
    myelin.driveTo(Points.DEPOT, Rotation2d.k180deg));
```

An [auto](/guides/autos/) made in the editor runs the same way, with `myelin.auto(Autos.TWO_SHOTS)`. It can run a
command that is bound to an event more than once, which a v2 group you write yourself cannot.

## Read the other pages

| Where a page says | Use |
| --- | --- |
| `Myelin` | `MyelinV2` |
| `PathCommand` | `PathCommandV2` |
| `Mechanism` | `Subsystem` |
| `Scheduler.getDefault()` | `CommandScheduler.getInstance()` |
| `.named("...")` at the end of a chain | Nothing. A v2 group does not need a name. |

## Let an event outlast its path

An event's command ends when the path ends. To run it on its own, bind a `ScheduleCommand`.

```java
// The path no longer holds the intake, and the command keeps going after the path
myelin.on(Events.INTAKE_DOWN, new ScheduleCommand(intake.lower()));
```

:::caution
If the path is in a group that also uses the intake, this cancels the group.
:::

## Good to know

- **A path holds what its events use.** It requires the drivetrain and the subsystems of its events' commands.
- **Default commands wait.** An intake that one of the path's events uses does not run its default command during that
  path.
- **Another command for that intake cancels the path**, the same as another command for the drivetrain.
- **The robot drives the same on both.** v2 and v3 run the same path code.
- **It has run in simulation only**, not on a real robot.

## More

- [Follow a path](/guides/follow-a-path/): the command's options.
- [Do something along the way](/guides/events/): when an event fires.
- [Myelin](/reference/myelin/myelin/) and [PathCommand](/reference/myelin/pathcommand/): every method.
