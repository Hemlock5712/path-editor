---
title: Use OpModes
description: Replace RobotContainer with one small class for each thing the Driver Station can pick.
sidebar:
  label: "3. Use OpModes"
  order: 3
---

An **OpMode** is one entry on the Driver Station's list: teleop, or one auto. Each is its own class, and WPILib finds
them by their annotation.

## Move the subsystems to Robot

`Robot` makes the subsystems and the controller. Set the drive's default command here, so it exists in every mode.

```java
public class Robot extends LoggedOpModeRobot {
  public final Drive drive;
  public final CommandGamepad controller = new CommandGamepad(0);
```

## Put the buttons in teleop

```java
@Teleop(name = "Teleop")
public class TeleopOpMode extends PeriodicOpMode {
  public TeleopOpMode(Robot robot) {
    // Bindings made here are removed when the mode ends
    robot.controller
        .faceRight()
        .onTrue(robot.drive.run(coroutine -> robot.drive.stopWithX()).named("StopWithX"));
  }
}
```

## Write an auto

```java
@Autonomous(name = "Feedforward Characterization")
public class FeedforwardCharacterization extends PeriodicOpMode {
  private final Command routine;

  public FeedforwardCharacterization(Robot robot) {
    routine = DriveCommands.feedforwardCharacterization(robot.drive);
  }

  @Override
  public void start() {
    Scheduler.getDefault().schedule(routine);
  }

  @Override
  public void end() {
    Scheduler.getDefault().cancel(routine);
  }
}
```

Then delete `RobotContainer`.

Autos made in Myelin's editor need no class. [Two lines](/guides/autos/#run-it-on-the-robot) put them all on the list.

**Next:** [Run sim from a terminal](/setup/sim-tools/)
