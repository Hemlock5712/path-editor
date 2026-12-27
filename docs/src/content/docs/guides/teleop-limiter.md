---
title: Limit the sticks
description: Keep the driver inside what the tires can hold, with the same numbers the paths use.
---

`DriverAssist` takes the velocity the driver wants and drives the closest one that does not slip or tip the robot. It
needs [`robot.json`](/files/robot-file/), and no paths.

```java
DriverAssist assist = myelin.driverAssist();   // one per command

// When the drive command starts
assist.reset();

// Every loop. wanted is in the driver's directions: forward is away from their wall.
assist.drive(wanted.toFieldRelative(myelin.driverForward()));
```

`drive` sends the velocity to the drivetrain, so do not send it yourself as well.

## What it limits

| Limit | Set in `robot.json` by |
| --- | --- |
| Speeding up, braking and cornering, before the robot slips or tips | `frictionCoefficient`, `centerOfMassHeightMeters`, `tractionShare` |
| The motors' push when speeding up | The motor keys and `massKg` |
| Spin acceleration | `maxAngularRadPerSecSquared`, or 720°/s² |

## If it goes wrong

| What happens | Likely cause |
| --- | --- |
| The wheels still spin on a full stick | `frictionCoefficient` is higher than the floor's real grip. There is no slip detection. |
| The robot stops hard when teleop starts | `reset()` is missing, so it starts from zero speed. |
| Forward is backward on one alliance | `driverForward()` is missing. |

[DriverAssist](/reference/myelin/driverassist/) has every method.
