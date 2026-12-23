---
title: Limit the sticks
description: Add Myelin and send the driver sticks through its driver assist.
sidebar:
  label: "9. Limit the sticks"
  order: 9
---

**Lesson 1.** Add the Myelin library, describe the robot to it, and send the sticks through its limiter.

## Add the library

1. [Install the vendordep](/start/install/).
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
// Robot.java. withCornerOrigin is for alpha-7, whose poses start at the blue corner.
myelin =
    Myelin.load(drive, drive::getPose, drive::getFieldVelocity, drive::runFieldVelocity)
        .withCornerOrigin(Fields.DEFAULT_FIELD.length, Fields.DEFAULT_FIELD.width);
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

`myelin.driverForward()` replaces the `driverForward()` from [step 1](/setup/build/).

## More

- [Teleop limiter](/guides/teleop-limiter/): what the assist limits.
- [What your drivetrain provides](/start/drivetrain/): every method the library needs.

**Next:** [Push by wheel weight](/setup/wheel-forces/)
