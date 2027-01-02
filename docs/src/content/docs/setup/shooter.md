---
title: Add a shooter
description: Build the first mechanism on a TalonFX whose readings all go in the log.
sidebar:
  label: "16. Add a shooter"
  order: 16
---

`LoggedTalonFX` is used like CTRE's `TalonFX`. Everything it reads goes through the log, so a mechanism needs no IO layer
of its own.

## Make the motor

```java
protected final LoggedTalonFX motor = new LoggedTalonFX(21, TunerConstants.kCANBus);
```

Each getter returns a plain number, read once a loop.

```java
motor.getVelocity();   // CTRE's own: motor.getVelocity().getValueAsDouble()
```

## Read every device once a loop

Call this in `Robot`, before the scheduler runs. Mechanisms never call it.

```java
LoggedHardware.refreshAll();
```

## Write the commands

Each one sends the speed once and finishes. The motor holds it until it gets another.

```java
/** Spins up to the speed. */
public Command spinUp(double rotationsPerSecond) {
  return run(coroutine -> setVelocity(rotationsPerSecond)).named("SpinUp");
}
```

So the button also says what happens when it is let go.

```java
controller
    .faceUp()
    .onTrue(robot.shooter.spinUp(Shooter.SHOOTING_SPEED))
    .onFalse(robot.shooter.stop());
```

## Stop it when the robot is disabled

The motor keeps its last speed, and would spin back up to it when enabled. In `Robot`:

```java
@Override
public void disabledStart() {
  shooter.setVelocity(0.0);
}
```

## Check that it is at speed

`isAt` is true only if this speed was the last one sent, and the wheel has reached it.

```java
public boolean isAt(double rotationsPerSecond) {
  return velocityRequest.Velocity == rotationsPerSecond
      && Math.abs(motor.getVelocity() - rotationsPerSecond) <= TOLERANCE;
}
```

## Good to know

- **Leave out a default command.** It would run as soon as `spinUp` finished, and stop the wheel.
- **A speed that keeps changing is different.** To aim while driving, send it every loop.
- **Tune the gains on the robot.** Gains that work in the simulator are only placeholders.

**Next:** [Add an arm](/setup/arm/)
