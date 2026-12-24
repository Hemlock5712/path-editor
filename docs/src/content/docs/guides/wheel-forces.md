---
title: Wheel forces
description: Send each wheel's push with the velocity, so the drive motors do not wait for an error.
sidebar:
  order: 10
---

By default the library sends the drivetrain a velocity and nothing else. **Feed-forward** also sends, for every
wheel, the force it needs to make the planned acceleration happen.

## Add a drive method that takes forces

With CTRE swerve it is the same request with two more calls.

```java
private final SwerveRequest.ApplyFieldVelocity follow =
    new SwerveRequest.ApplyFieldVelocity().withDriveRequestType(DriveRequestType.Velocity);

// velocity: field-relative
// forcesX:  each wheel's push along the field's x, newtons, in the drivetrain's module order
// forcesY:  the same along the field's y
public void driveFieldVelocity(ChassisVelocities velocity, double[] forcesX, double[] forcesY) {
  drivetrain.setControl(follow.withVelocity(velocity)
      .withWheelForceFeedforwardsX(forcesX)
      .withWheelForceFeedforwardsY(forcesY));
}
```

## Turn it on

Call this once, on `myelin`.

```java
myelin.withWheelForces(
    drive.getModuleLocations(),   // each module from the robot's center, x forward and y left, in force order
    (velocity, forcesX, forcesY) -> drive.driveFieldVelocity(velocity, forcesX, forcesY));
```

From then on every path command and the [driver assist](/guides/teleop-limiter/) send the velocity and the
forces through this method, and the velocity-only output is no longer called.

## Check it on the robot

The forces rest on four assumptions.

| Assumption | How to check |
| --- | --- |
| The module positions are measured from the center of mass | Weigh the robot with a scale under each wheel in turn. Equal readings mean the center of mass is in the middle. |
| `massKg` and `momentOfInertiaKgM2` in `robot.json` are right | Weigh the robot with battery and bumpers. |
| The center of mass height is right | See [Traction](/concepts/traction/). |
| The drive gains use the forces at all | Log the drive motors' output with the forces on and off, on the same move. |

:::caution
In CTRE's simulator (Phoenix 27.0.0-beta-1) the forces are applied with voltage gains and with torque-current gains: 50 N on a
wheel adds 0.46 V or 18.8 A. That has not been checked on a real motor. Give the robot a switch that turns the forces off, and compare logs before relying on them.
:::

## Good to know

- **Not measured on a real robot.** On the team's simulation bench, sending the forces took a quarter to a third
  off the wheel slip at the same times, and removed the overshoot at the finish.
- **On a path, a rail or the intake assist, the acceleration is the plan's.** In plain teleop it is the
  limiter's own step.
- **The share follows the weight.** A robot that is speeding up leans back, so its rear wheels get more of the
  force.
- **Friction is left out.** That is the job of the drive motors' static gain, kS.

## More

- [Feed-forward](/concepts/feed-forward/): the calculation.
- [WheelForceDrive](/reference/myelin/wheelforcedrive/) and [WheelForces](/reference/follow/wheelforces/): every method.
