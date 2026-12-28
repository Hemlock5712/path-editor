---
title: Make the template build
description: Fix the AdvantageKit swerve template so it compiles and drives on both alliances.
sidebar:
  label: "1. Make the template build"
  order: 1
---

Start from AdvantageKit's TalonFX swerve template. It needs a few fixes before it compiles.

:::caution
Myelin needs the WPILib 2027 beta. On 2026-12-23 AdvantageKit had no release for it, only for the alphas. Wait for one
before you start.
:::

## Remove what 2027 does not have

- **SysId.** Delete the SysId routine from the drive subsystem and its entries in the auto chooser.
- **The team number.** Put yours in `.wpilib/wpilib_preferences.json`.

## Point the sticks away from the driver

Poses are measured from the field's center with +X toward the blue wall, so the driver faces 0° on red and 180° on blue.

```java
/** The field heading the driver faces: 0° on red, 180° on blue. */
public static Rotation2d driverForward() {
  return MatchState.getAlliance().equals(Optional.of(Alliance.BLUE))
      ? Rotation2d.PI
      : Rotation2d.ZERO;
}

// In both joystick commands: from the driver's directions to the robot's
velocities.toRobotRelative(drive.getRotation().minus(driverForward()));
```

## Try it

```bash
./gradlew build
```

In the simulator, push the left stick up. The robot drives away from your alliance wall on blue and on red.

**Next:** [Keep only your hardware](/setup/our-hardware/)
