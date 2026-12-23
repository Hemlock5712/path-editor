---
title: Add a piece camera
description: Report the game pieces a camera sees, on the robot and in the simulator.
sidebar:
  label: "16. Add a piece camera"
  order: 16
---

A piece camera reports two angles for every piece it sees. This step adds the camera, and the
[next step](/setup/find-the-piece/) uses it.

## Report what it saw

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

## Good to know

- **It only reports.** Which piece to trust is decided in the next step, so a log replay can decide again.

**Next:** [Find the piece](/setup/find-the-piece/)
