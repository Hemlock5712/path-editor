---
title: Draw an auto
description: Draw an auto in Myelin's editor, give its commands names, and put it on the Driver Station.
sidebar:
  label: "18. Draw an auto"
  order: 18
---

This auto shoots, drives to the depot with the arm out, drives back and shoots again. You draw it in the editor, and the
robot code only says what each name in it does.

## Draw the paths

Draw them for red. Myelin turns them for blue. See [Follow a path](/guides/follow-a-path/).

| Path | Where it goes | Events on it |
| --- | --- | --- |
| `HubToDepot` | From in front of the hub to the depot | `intake` |
| `DepotToShot` | From the depot back to the hub | `stow` |

## Put them in an auto

Make an auto named `ShootDepotShoot` with four steps: `shoot`, `HubToDepot`, `DepotToShot`, `shoot`. Then save. The editor
also writes `PathEditorNames.java`, which has every name as a constant.

## Say what each name does

```java
// At the end of Robot's constructor
myelin
    .on(
        Events.SHOOT,
        Command.parallel(shooter.spinUp(Shooter.SHOOTING_SPEED), arm.scoring())
            .named("Shoot")
            .withTimeout(Seconds.of(1.5)))   // spinUp never finishes, so the time ends it
    .on(Events.INTAKE, arm.intake())
    .on(Events.STOW, arm.stow())
    .requireAllEventsBound();                // stops here if a name has no command
```

## Put it on the Driver Station

```java
// After the commands above
myelin.addAutos((name, auto) -> addOpMode(RobotMode.AUTONOMOUS, name, auto));
```

`addOpMode` is WPILib's, from the `OpModeRobot` class that `Robot` extends. `addAutos` is Myelin's, and calls it once for each
auto.

An auto you draw later needs no new code, unless it uses a new command name.

## Try it

```bash
./gradlew run "-Pmode=auto:ShootDepotShoot" -Palliance=RED_1 -PstopAfter=10
```

## Good to know

- **Nothing feeds the shooter yet.** A shot is only the time one takes.
- **Log what the paths do.** [Step 10](/setup/drive-to-pose/) logs the path. This step adds the auto's step. See
  [Log entries](/guides/telemetry/).

## More

- [Build an auto](/guides/autos/): every option, and what to check if it goes wrong.

That is the last step.
