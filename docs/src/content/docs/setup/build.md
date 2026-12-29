---
title: Make the template build
description: Fix the AdvantageKit swerve template so it compiles and drives on both alliances.
sidebar:
  label: "1. Make the template build"
  order: 1
---

Start from AdvantageKit's TalonFX swerve template, for Commands v3. It needs a few fixes before it compiles.

:::note
On 2026-12-29 AdvantageKit's beta release had only its Skeleton template to download. The swerve template is in
[AdvantageKit's source code](https://github.com/Mechanical-Advantage/AdvantageKit/tree/main/template_projects/sources/talonfx_swerve).
Its files hold Commands v2 and v3 side by side: keep the parts marked `COMMANDS_V3`, and take `DriveCommands` from the
`talonfx_swerve_commandsv3` folder next to it.
:::

## Use the betas

| Library | Version |
| --- | --- |
| WPILib (GradleRIO in `build.gradle`) | 2027.1-1.0-beta |
| Phoenix 6 | 27.0.0-beta-1 |
| AdvantageKit | 27.0.0-beta-1 |

## Take out what has no beta

On 2026-12-24 two of the template's libraries had only alpha versions, and the WPILib beta refuses to build with those.

| Library | Delete |
| --- | --- |
| PathPlanner | Its vendordep, `LocalADStarAK`, and its config and setup in the drive subsystem |
| Studica (the NavX gyro) | Its vendordep and `GyroIONavX` |

## Make it yours

- **The team number.** Put yours in `.wpilib/wpilib_preferences.json`.
- **SysId.** This guide does not use it. Delete the routine from the drive subsystem and its entries in the auto chooser.

## Point the sticks away from the driver

Poses are measured from the field's center with +X toward the blue wall, so the driver faces 0° on red and 180° on blue.

```java
/** The field heading the driver faces: 0° on red, 180° on blue. */
public static Rotation2d driverForward() {
  return MatchState.getAlliance().equals(Optional.of(Alliance.BLUE))
      ? Rotation2d.k180deg
      : Rotation2d.ZERO;
}

// In both joystick commands: from the driver's directions to the robot's
velocities.toRobotRelative(drive.getRotation().minus(driverForward()));
```

Start the pose at 180° too, so a real robot facing away from blue's drivers has its sticks the right way round. On red
they are backwards until an auto or a camera sets the pose. [Step 9](/setup/stick-limiter/) starts on red instead.

```java
// Drive.java: give this to the pose estimator
private static final Pose2d START_POSE = new Pose2d(Translation2d.ZERO, Rotation2d.k180deg);
```

## Try it

```bash
./gradlew build
```

In the simulator, push the left stick up. The robot drives away from your alliance wall on blue and on red.

**Next:** [Keep only your hardware](/setup/our-hardware/)
