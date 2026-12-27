---
title: Push by wheel weight
description: Send each drive motor the current its wheel needs, with the velocity.
sidebar:
  label: "10. Push by wheel weight"
  order: 10
---

**Lesson 1.** When the robot speeds up, its weight moves onto the back wheels, so they can push harder. Myelin works out
each wheel's share.

## Ask for the shares

```java
myelin.withFeedforwards(Drive.getModuleTranslations(), drive::runFieldVelocity);
```

`runFieldVelocity` gets a second version that also takes `DriveFeedforwards`.

## Send them to the motors

```java
// Module.java: the wheel only pushes the way it points
feedforwardAmps *= getAngle().minus(velocity.angle).getCos();
```

```java
// ModuleIOTalonFX.java, with voltage control: current times the motor's winding resistance is volts
velocityVoltageRequest
    .withVelocity(velocityRotPerSec)
    .withFeedForward(feedforwardAmps * DRIVE_MOTOR.R);
```

## Good to know

- **The order of the modules matters.** The currents come back in the order of the locations you gave.
- [Wheel forces](/guides/tuning/#3-send-wheel-forces) lists what to check on a real robot.

**Next:** [Ramp each wheel](/setup/wheel-ramp/)
