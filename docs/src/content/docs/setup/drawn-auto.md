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

## Write the shot

A shot sets both targets, waits until they are reached, feeds, and puts both away. If it isn't ready in 1.5 seconds, it
skips the feed. This is the middle of `Shoot.java`:

```java
return Command.noRequirements(
        coroutine -> {
          arm.setPosition(Arm.SCORING);
          shooter.setVelocity(Shooter.SHOOTING_SPEED);
          var ready =
              coroutine.waitUntil(
                  () -> arm.isAt(Arm.SCORING) && shooter.isAt(Shooter.SHOOTING_SPEED),
                  Seconds.of(1.5));
          if (!ready.timedOut()) {
            coroutine.wait(Seconds.of(0.5)); // TODO: feed it
          }
          putAway.run();                     // stows the arm and stops the wheel
        })
    .whenCanceled(putAway)
    .named("Shoot");
```

It has no requirements, so a trigger that moves the arm makes it skip that shot. If it held the arm, the trigger would end
the whole auto.

## Say what each name does

```java
// At the end of Robot's constructor
myelin
    .on(Events.SHOOT, Shoot.create(arm, shooter))
    .on(Events.INTAKE, arm.intake())   // stays out until the stow event
    .on(Events.STOW, arm.stow())
    .requireAllEventsBound();          // stops here if a name has no command
```

## Put it on the Driver Station

```java
// After the commands above
myelin.addAutos((name, auto) -> addOpMode(RobotMode.AUTONOMOUS, name, auto));
```

An auto you draw later needs no new code, unless it uses a new command name.

## Try it

```bash
./gradlew run "-Pmode=auto:ShootDepotShoot" -Palliance=RED_1 -PstopAfter=10
```

## Good to know

- **Nothing feeds the shooter yet.** Once it is ready, a shot is only a half-second wait.
- **Log what the paths do.** [Step 10](/setup/drive-to-pose/) logs the path. This step adds the auto's step. See
  [Log entries](/guides/telemetry/).

## More

- [Build an auto](/guides/autos/): every option, and what to check if it goes wrong.

That is the last step.
