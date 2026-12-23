---
title: Ramp each wheel
description: Use Motion Magic so no wheel speeds up faster than it can grip.
sidebar:
  label: "11. Ramp each wheel"
  order: 11
---

A sudden jump in a wheel's target speed can make it slip. **Motion Magic** ramps the target inside the motor controller,
1,000 times a second.

## Use a Motion Magic request

```java
private final MotionMagicVelocityVoltage velocityVoltageRequest =
    new MotionMagicVelocityVoltage(0.0);
```

## Set the ramp to the grip limit

Read the limit from `robot.json`, so there is one number to change.

```java
// μ·g, in m/s²
double grip = RobotFile.read(json).gripMetersPerSecondSquared();

// In wheel rotations per second²
driveConfig.MotionMagic.MotionMagicAcceleration =
    grip / (2.0 * Math.PI * constants.WheelRadius);
```

## Good to know

- **Put the same ramp in `ModuleIOSim`**, or the simulator drives differently from the robot.

**Next:** [Drive to a pose](/setup/drive-to-pose/)
