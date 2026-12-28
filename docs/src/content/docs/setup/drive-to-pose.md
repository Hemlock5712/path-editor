---
title: Drive to a pose
description: Drive to two spots on the field in an auto, stopping on each.
sidebar:
  label: "12. Drive to a pose"
  order: 12
---

**Lesson 2.** To stop on a spot, the robot must never go faster than it can brake from.

## Work out the speed

This is practice. Myelin does the same sum when it drives.

```java
public static double speed(double distance, double speedNow) {
  double room = Math.max(0.0, distance - speedNow * REACTION);   // m left once the brakes bite
  double canStop = Math.sqrt(2.0 * BRAKING * room);              // m/s
  double easeIn = EASE_IN * distance;                            // m/s, for the last few cm
  return Math.min(SPEED_LIMIT, Math.min(canStop, easeIn));
}
```

## Write the auto

```java
// Written for red. Myelin drives to the matching spots on blue.
routine =
    Command.sequence(
            robot.myelin.driveTo(CORNER).withTolerance(0.02, Rotation2d.fromDegrees(2.0)),
            robot.myelin.driveTo(END).withTolerance(0.02, Rotation2d.fromDegrees(2.0)))
        .named("Drive To Pose");

// In start(): tell the robot where it was put down
robot.drive.setPose(robot.myelin.forAlliance(START));
```

## Try it

```bash
./gradlew run "-Pmode=auto:Drive To Pose" -Palliance=RED_1 -PstopAfter=10
```

## More

- [Drive to a spot](/guides/drive-to-pose/): the options.
- [The stopping law](/concepts/following/#the-stop): the full version of the sum.

**Next:** [Add vision](/setup/vision/)
