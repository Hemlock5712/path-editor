---
title: Limit the sticks
description: Work out the grip limit, add Myelin, and send the driver sticks through its limiter.
sidebar:
  label: "7. Limit the sticks"
  order: 7
---

**Lesson 1.** Work out how hard the robot can accelerate. Then add the Myelin library, describe the robot to it,
and send the sticks through its limiter.

## Work out the grip limit

A robot that accelerates too hard either slips its wheels or tips over. Plan to 90% of whichever comes first.

```java
public static double limit(double grip, double centerToWheels, double balanceHeight) {
  double slips = grip * 9.81;                              // m/s²
  double tips = 9.81 * centerToWheels / balanceHeight;     // m/s²
  return 0.9 * Math.min(slips, tips);
}
```

| Input | What it is |
| --- | --- |
| `grip` | How well the wheels hold the carpet. No units. |
| `centerToWheels` | From the robot's center to the line between two wheels, in meters |
| `balanceHeight` | How high the center of mass is, in meters |

**This is practice.** It is not in our robot code, because Myelin does the same sum for all four wheels.
[Traction](/concepts/planning/#the-traction-limit) has the full version.

## Add the library

1. [Install the vendordep](/start/).
2. Write your robot's numbers in `deploy/paths/robot.json`. See [Robot file](/files/robot-file/).

## Give it the drivetrain

```java
// Drive.java: field-relative, like the pose
public void runFieldVelocity(ChassisVelocities field) {
  runVelocity(field.toRobotRelative(getRotation()));
}

public ChassisVelocities getFieldVelocity() {
  return getChassisVelocities().toFieldRelative(getRotation());
}
```

```java
// Robot.java
myelin =
    Myelin.load(drive, drive::getPose, drive::setPose, drive::getFieldVelocity, drive::runFieldVelocity);
```

## Send the sticks through it

```java
DriverAssist assist = myelin.driverAssist();

assist.reset();   // when the command starts
while (true) {
  // velocities: what the driver asked for, in the driver's directions
  assist.drive(velocities.toFieldRelative(myelin.driverForward()));
  coroutine.yield();
}
```

`myelin.driverForward()` is the field heading the driver faces: 0° on red, 180° on blue. It replaces the template's own
alliance check.

## Know where the pose starts

The pose starts at the field's center, facing 0°. That is away from red's drivers, so red's sticks are right from the
start. On a real robot on blue, they are backwards until an auto or a camera sets the pose.

## Try it

```bash
./gradlew run -Pmode=teleop -PstopAfter=20
```

## More

- [Limit the sticks](/guides/teleop-limiter/): what the assist limits.
- [Get started](/start/#2-connect-your-drivetrain): every method the library needs.

**Next:** [Push by wheel weight](/setup/wheel-forces/)
