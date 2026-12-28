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

## Let each path set its own ramp

Needs a Myelin newer than 2027.0.0-beta-4. `DriveFeedforwards` also carries `rampsMPSSq`: the ramp that gets each wheel to
its new speed just as the next one arrives. Pass it down with the current, and give it to the request:

```java
// Drive.java
modules[i].runVelocity(
    setpointVelocities[i], feedforwards.torqueCurrentsAmps()[i], feedforwards.rampsMPSSq()[i]);
```

```java
// Module.java: m/s² at the floor to rad/s² at the wheel
io.setDriveVelocity(
    velocity.velocity / constants.WheelRadius, feedforwardAmps, rampMPSSq / constants.WheelRadius);
```

```java
// ModuleIOTalonFX.java: a ramp of 0 is the one you set above
velocityVoltageRequest
    .withVelocity(velocityRotPerSec)
    .withAcceleration(Units.radiansToRotations(rampRadPerSecSquared))
    .withFeedForward(feedforwardAmps * DRIVE_MOTOR.R);
```

In simulation, paths finished 1.5 % sooner on a 50 Hz loop and 0.3 % sooner on a 200 Hz one. It has not run on a real robot.

## Good to know

- **Leave the drive gains' kA at 0.** The current already holds the push, and kA would add it again.
- **Put the same ramp in `ModuleIOSim`**, or the simulator drives differently from the robot.

**Next:** [Drive to a pose](/setup/drive-to-pose/)
