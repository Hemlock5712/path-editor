---
title: Limit the sticks
description: Add Myelin and send the driver sticks through its driver assist.
sidebar:
  label: "9. Limit the sticks"
  order: 9
---

**Lesson 1.** Add the Myelin library, describe the robot to it, and send the sticks through its limiter.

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

`myelin.driverForward()` replaces the `driverForward()` from [step 1](/setup/build/).

## Start on red

Until now the robot started out facing away from blue's drivers. Myelin's paths are drawn for red and turned for blue, so
from here the code starts on red too. Change both of these:

```java
// Drive.java: facing away from red's drivers
private static final Pose2d START_POSE = Pose2d.ZERO;

// Robot.simulationStart: the alliance the simulator uses without -Palliance
AllianceStationID.valueOf(System.getProperty("alliance", "RED_1"))
```

On a real robot on blue, the sticks are now backwards until an auto or a camera sets the pose.

## Try it

```bash
./gradlew run -Pmode=teleop -PstopAfter=20
```

## More

- [Limit the sticks](/guides/teleop-limiter/): what the assist limits.
- [Get started](/start/#2-connect-your-drivetrain): every method the library needs.

**Next:** [Push by wheel weight](/setup/wheel-forces/)
