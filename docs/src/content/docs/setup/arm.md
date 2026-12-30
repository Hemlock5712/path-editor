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

## Make stowing the default

```java
setDefaultCommand(stow());

controller.leftBumper().whileTrue(robot.arm.intake());
controller.rightBumper().whileTrue(robot.arm.scoring());
```

:::caution
Before the arm first moves, check on the robot that its angle reads 0 straight out and grows the right way. Then try it
with low gains.
:::

## Good to know

- **Read the CANcoder's settings before you change one.** Applying a new configuration writes every field, and wipes the
  magnet offset set in Tuner X.

**Next:** [Draw an auto](/setup/drawn-auto/)
