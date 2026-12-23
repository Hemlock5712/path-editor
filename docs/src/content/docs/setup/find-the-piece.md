---
title: Find the piece
description: Turn camera angles into a spot on the floor and help the driver reach it.
sidebar:
  label: "17. Find the piece"
  order: 17
---

**Lesson 5.** The camera knows which way the piece is. The floor tells you how far.

## Turn the angles into a spot

Draw a line from the lens toward the piece and follow it down to the height of the piece's center.

```java
double right = Math.tan(Math.toRadians(txDegrees));
double up = Math.tan(Math.toRadians(tyDegrees));
Translation3d arrow = new Translation3d(1.0, -right, up).rotateBy(robotToCamera.getRotation());

double drop = lens.getZ() - pieceHeight;       // how far down the piece is, meters
double arrows = drop / -arrow.getZ();          // how many arrows long the line is
return lens.plus(arrow.times(arrows)).toTranslation2d();
```

`PieceTracker` blends the spots from photo to photo, as the tag tracker does.

## Help the driver

Shift the robot sideways, across the way the driver is going. Never turn it or change its speed along the way.

```java
double offset = toPiece.dot(across);                       // meters off the intake's line
double shift = Math.clamp(KP * offset, -maxShift, maxShift);
```

## Drive to it in an auto

`driveToMeasured` and `withMovingGoal` work here as they did for the [tag](/setup/drive-to-tag/).

## More

- [Piece tracking](/robot/piece-tracking/) and [Intake assist](/robot/intake-assist/): the ideas in more depth.

**Next:** [Add a shooter](/setup/shooter/)
