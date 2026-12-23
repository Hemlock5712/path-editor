---
title: Add a shooter
description: Build the first mechanism on a TalonFX whose readings all go in the log.
sidebar:
  label: "18. Add a shooter"
  order: 18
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

```java
/** Spins up to the speed and holds it. Never finishes. */
public Command spinUp(double rotationsPerSecond) {
  return runRepeatedly(() -> setVelocity(rotationsPerSecond)).named("SpinUp");
}
```

## Good to know

- **Make stopping the default command.** A TalonFX keeps its last request until it gets another.
- **Tune the gains on the robot.** Gains that work in the simulator are only placeholders.

**Next:** [Add an arm](/setup/arm/)
