---
title: Set up the swerve modules
description: Convert the drive gains to wheel units, set the slip current, and correct for coupling.
sidebar:
  label: "6. Set up the swerve modules"
  order: 6
---

**Lesson 0.** Three settings in the template need your robot's numbers.

## Convert the drive gains

Tuner X gives drive gains per motor rotation. `ModuleIOTalonFX` works in wheel rotations, so multiply each one by the
drive gear ratio.

```text
kP for the wheel = kP from Tuner X × drive gear ratio
kV for the wheel = kV from Tuner X × drive gear ratio
```

## Set the slip current high

Leave `kSlipCurrent` as a safety ceiling only. A low limit also cuts the push the robot needs on a diagonal.

:::caution
Nothing in the code limits wheel slip until [step 9](/setup/stick-limiter/). Drive gently on a real robot until then.
:::

## Take out the coupling

Turning a module also rolls its wheel a little. This is **coupling**, and Tuner X gives its ratio.

```java
// Wheel turns for each turn of the module
couplingRatio = constants.CouplingGearRatio / constants.DriveMotorGearRatio;

// Take it out of what the drive reads
double wheelTurns =
    drivePosition.getValueAsDouble() - couplingRatio * turnPosition.getValueAsDouble();

// Add it to what the drive is told
double velocityRotPerSec =
    UnitConversions.radiansToRotations(velocityRadPerSec)
        + couplingRatio * turnVelocity.getValueAsDouble();
```

Correct the drive velocity and the odometry samples the same way.

**Next:** [Run the loop faster](/setup/loop-rate/)
