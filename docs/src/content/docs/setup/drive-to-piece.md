---
title: Drive to the piece
description: Put the intake on the piece in an auto, and help the driver line up on it.
sidebar:
  label: "15. Drive to the piece"
  order: 15
---

**Lesson 5, second half.** [Step 14](/setup/find-the-piece/) knows where the piece is. This step uses it, in an auto and
for the driver.

## Drive to it in an auto

`driveToMeasured` and `withMovingGoal` work here as they did for the [tag](/setup/drive-to-tag/).

```java
myelin
    .driveToMeasured(() -> intakeOn(piece, facing))              // where it was first seen
    .withMovingGoal(() -> thisPiece.get().map(p -> intakeOn(p, facing)))
    .finishWhen(pieces::hasLock)
    .withTimeout(Seconds.of(3.0));                               // in case it is never reached
```

The goal is where the robot stands with its **intake** on the piece, not its center.

```java
private static Pose2d intakeOn(Translation2d piece, Rotation2d facing) {
  return new Pose2d(piece, facing).transformBy(PieceAssist.INTAKE.inverse());
}
```

`thisPiece` is the tracker's guess, but only while it stays within half a meter of where the piece was first seen. Once the
piece is under the bumper, the tracker moves on to the next one, and the robot should not follow it.

## Help the driver

Shift the robot sideways, across the way the driver is going. Never turn it or change its speed along the way.

```java
double offset = toPiece.dot(across);                       // meters off the intake's line
double shift = Math.clamp(KP * offset, -maxShift, maxShift);
```

Bind it with `whileTrue`, on the right trigger.

## Try it

```bash
./gradlew run "-Pmode=auto:Drive To Piece" -PstopAfter=10
```

## Good to know

- **Measure where your intake is.** Set `PieceAssist.INTAKE` to its mouth, from the robot's center.

## More

- [Intake assist](/robot/intake-assist/): the idea in more depth.

**Next:** [Add a shooter](/setup/shooter/)
