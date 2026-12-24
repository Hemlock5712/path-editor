---
title: DriverAssist
description: Teleop driving at the paths' limits. The sticks through the limiter, and nothing else.
sidebar:
  order: 3
---

`DriverAssist` takes the velocity the driver's sticks ask for, limits it to what the robot can reach this loop without spinning its wheels or tipping, and sends it to the drivetrain.

You meet it when you write a teleop drive command. The guide is [The teleop limiter](/guides/teleop-limiter/).

It is the limiter and nothing else. Help that changes what the driver asked for, such as [holding a line](/robot/rails/) or [steering onto a game piece](/robot/intake-assist/), is a matter of feel that a team tunes over a season, so it is written in the robot's own code on top of the same limiter.

## Example

```java
// In the command's constructor: one DriverAssist per command
DriverAssist assist = myelin.driverAssist();

// When the command starts
assist.reset();

// Every loop. fromTheSticks is the field-relative velocity your code worked out from the
// joysticks, in the frame the robot's pose is in. The call sends the command itself.
assist.drive(fromTheSticks);
```

## Making one

| Method | What it does |
| --- | --- |
| `myelin.driverAssist()` | The only way to make one. It has no public constructor. |

## Methods

| Method | Returns | What it does |
| --- | --- | --- |
| `reset()` | nothing | Starts from the robot's measured velocity, so a robot already moving is not asked to stop in one loop. Reads the clock. Call it when the command starts. |
| `drive(ChassisVelocities sticks)` | `ChassisVelocities` | One loop of teleop: sends the closest velocity to `sticks` the robot can reach this loop, and returns what it sent. |
| `lastCommand()` | `ChassisVelocities` | The velocity sent on the last loop. Zero before the first loop. |

`sticks` is the driver's velocity in m/s and rad/s, field-relative, in the frame the robot's pose is in. It is not turned for red.

## What each call reads and sends

| Thing | Where it comes from |
| --- | --- |
| The pose and velocity | The suppliers given to `Myelin.load`. The velocity is read at `reset()`, the pose every loop. |
| The loop time | The library's clock, `Timer.getTimestamp()` unless `withClock` is set. It is held between 0.001 s and 0.1 s. |
| The output | The `fieldOutput` given to `Myelin.load`, or the [`WheelForceDrive`](/reference/myelin/wheelforcedrive/) with each wheel's force once `withWheelForces` is set. |
| The forces | The limiter's own step this loop. |

## Good to know

- **Everything is in the robot's own field frame**: the sticks and the velocity returned.
- **The robot's limits are picked up at `reset()`.** A `myelin.withSettings` call made after the assist was created applies from its next reset.
- **A first call without `reset()` resets first.**
- **It does not detect slip.** On a floor with less grip than the robot file says, lower the grip in the robot file. See [Traction](/concepts/traction/).

## More

- [The output limiter](/concepts/output-limiter/): the rule behind the call.
- [`OutputLimiter`](/reference/follow/outputlimiter/), [`StoppingLaw`](/reference/follow/stoppinglaw/) and [`WheelForces`](/reference/follow/wheelforces/): the public pieces to build your own assist from.
- [Rails](/robot/rails/) and [Intake assist](/robot/intake-assist/): two assists built that way, in robot code.
- [The drivetrain](/start/drivetrain/): `getPose`, `getFieldVelocity` and `driveFieldVelocity` belong to your own drivetrain.
