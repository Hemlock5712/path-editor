---
title: Make the template build
description: Fix the AdvantageKit swerve template so it compiles and drives on both alliances.
sidebar:
  label: "1. Make the template build"
  order: 1
---

Start from AdvantageKit's TalonFX swerve template. On WPILib 2027 alpha-7 it needs a few fixes before it compiles.

## Remove what alpha-7 does not have

- **SysId.** Delete the SysId routine from the drive subsystem and its entries in the auto chooser.
- **The team number.** Put yours in `.wpilib/wpilib_preferences.json`.

## Point the sticks away from the driver

Poses on alpha-7 are measured from the blue corner, so the driver faces 0° on blue and 180° on red.

```java
/** The field heading the driver faces, from the blue corner: 0° on blue, 180° on red. */
public static Rotation2d driverForward() {
  return MatchState.getAlliance().equals(Optional.of(Alliance.RED))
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
