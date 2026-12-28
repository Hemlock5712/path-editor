---
title: WheelForceDrive
description: The one-method interface for a drivetrain that takes wheel forces along with a velocity.
sidebar:
  order: 7
---

`WheelForceDrive` is a drivetrain output that takes two things each loop: the velocity to drive at, and the force each wheel should push with, which is the [feed-forward](/concepts/following/#wheel-forces).

You meet it when you call `withWheelForces` on [`Myelin`](/reference/myelin/myelin/). [Tune it](/guides/tuning/#3-send-wheel-forces) shows how.

## Example

```java
// One method, so a lambda that calls your drivetrain is enough.
// getModuleLocations and driveFieldVelocity are your own drivetrain's methods.
myelin.withWheelForces(
    drive.getModuleLocations(),   // in your drivetrain's own module order
    (velocity, forcesX, forcesY) -> drive.driveFieldVelocity(velocity, forcesX, forcesY));
```

```java
// The drivetrain's side with CTRE's swerve. fieldVelocityRequest is the one from Get started.
public void driveFieldVelocity(ChassisVelocities velocity, double[] forcesX, double[] forcesY) {
  drivetrain.setControl(fieldVelocityRequest.withVelocity(velocity)
      .withWheelForceFeedforwardsX(forcesX)
      .withWheelForceFeedforwardsY(forcesY));
}
```

## Method

| Method | What it does |
| --- | --- |
| `void drive(ChassisVelocities fieldVelocity, double[] forcesXNewtons, double[] forcesYNewtons)` | Called once every loop while a [`PathCommand`](/reference/myelin/pathcommand/) runs, and by every [`DriverAssist`](/reference/myelin/driverassist/) drive call. When a path stops or is canceled it is called with zero velocity and zero forces. |

| Argument | Unit | Meaning |
| --- | --- | --- |
| `fieldVelocity` | m/s, rad/s | The velocity to drive at, field-relative, in the frame the robot's pose is in. |
| `forcesXNewtons` | N | Each wheel's force along the field's x axis, one value per module. |
| `forcesYNewtons` | N | Each wheel's force along the field's y axis, in the same order. |

## Good to know

- **The arrays are in the order of the module locations** you gave to `withWheelForces`. The forces are field-relative, like the velocity, not robot-relative.
- **Friction is not included.** It is left to the drive motors' static gain, kS, and their velocity loops.
- **The module locations are treated as measured from the center of mass.** On a robot whose weight sits well off-center, each wheel's share will be off by that much.

## Check it on the robot

Put the robot on blocks and check the sign and the module order first. Then check what the forces rest on.

| Assumption | How to check |
| --- | --- |
| The module positions are measured from the center of mass | Weigh the robot with a scale under each wheel in turn. Equal readings mean it is in the middle. |
| `massKg` and `momentOfInertiaKgM2` in `robot.json` are right | Weigh the robot with battery and bumpers. |
| The drive gains use the forces at all | Log the drive motors' output with the forces on and off, on the same move. |

:::caution
It has not run on a real robot. In CTRE's simulator (Phoenix 27.0.0-beta-1), 50 N on a wheel adds 0.46 V with voltage
gains or 18.8 A with torque-current gains. Give the robot a switch that turns the forces off.
:::

## More

- [Following a path](/concepts/following/#wheel-forces): what the forces are.
- [Tune it](/guides/tuning/#3-send-wheel-forces): how to turn them on.
