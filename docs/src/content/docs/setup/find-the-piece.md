---
title: Find the piece
description: Turn a camera's two angles into a spot on the floor and keep track of it.
sidebar:
  label: "14. Find the piece"
  order: 14
---

**Lesson 5, first half.** The camera knows which way the piece is. The floor tells you how far.

## Report what the camera saw

A piece camera reports two angles for every piece it sees.

```java
public static record PieceDetection(
    double timestamp,    // when the photo was taken, seconds
    double txDegrees,    // right of the picture's center
    double tyDegrees,    // above the picture's center
    double confidence,   // how sure the detector was, 0 to 1
    int classId) {}      // which kind of piece
```

## Write it twice

| Class | Where the angles come from |
| --- | --- |
| `PieceIOLimelight` | The Limelight's detector |
| `PieceIOSim` | Pieces placed on the simulated field |

Both only report. Which piece to trust is decided by the tracker, so a log replay can decide again.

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

## Keep track of it

`PieceTracker` blends the spots from photo to photo, as the [tag tracker](/setup/drive-to-tag/) does. It follows one piece,
and forgets it when it has not been seen for a while.

## Try it

```bash
./gradlew run -Pmode=teleop -PstopAfter=20
```

The simulator puts pieces on the floor. Watch `Pieces/Field` in AdvantageScope. The robot does not drive to them until the
next step.

## More

- [Piece tracking](/robot/piece-tracking/): the idea in more depth.

**Next:** [Drive to the piece](/setup/drive-to-piece/)
