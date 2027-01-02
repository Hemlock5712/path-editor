---
title: Add an arm
description: Move an arm to set angles with a TalonFX and a CANcoder on its shaft.
sidebar:
  label: "17. Add an arm"
  order: 17
---

The arm uses the same pattern as the [shooter](/setup/shooter/), with a **CANcoder** on the arm's shaft. The arm knows its
angle as soon as it turns on.

## Use the CANcoder for feedback

```java
config.Feedback.FeedbackRemoteSensorID = encoder.getDeviceID();
config.Feedback.FeedbackSensorSource = FeedbackSensorSourceValue.RemoteCANcoder;
config.Feedback.RotorToSensorRatio = GEAR_RATIO;   // motor turns for each arm turn
```

## Hold it up

```java
config.MotorOutput.NeutralMode = NeutralModeValue.Brake;   // on coast it falls when disabled
config.Slot0.GravityType = GravityTypeValue.Arm_Cosine;    // needs 0 to be straight out
```

## Move it with the bumpers

Like the shooter's, each command sends its angle once and the motor holds it. The arm stows when both bumpers are let go.

```java
controller.leftBumper().onTrue(robot.arm.intake());
controller.rightBumper().onTrue(robot.arm.scoring());
controller.leftBumper().or(controller.rightBumper()).onFalse(robot.arm.stow());
```

## Stow it when the robot is disabled

Add the arm to `disabledStart` in `Robot`, so it doesn't go back to an old angle when enabled.

```java
arm.setPosition(Arm.STOWED);
shooter.setVelocity(0.0);
```

:::caution
Before the arm first moves, check on the robot that its angle reads 0 straight out and grows the right way. Then try it
with low gains.
:::

## Good to know

- **Read the CANcoder's settings before you change one.** Applying a new configuration writes every field, and wipes the
  magnet offset set in Tuner X.

**Next:** [Draw an auto](/setup/drawn-auto/)
