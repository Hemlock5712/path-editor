---
title: Add vision
description: Correct the robot pose from AprilTags, with every trust rule in one place.
sidebar:
  label: "13. Add vision"
  order: 13
---

Two Limelights see AprilTags and correct the robot's pose. The camera code only reports, and `Vision` decides what to
trust.

## Report what the camera saw

```java
public interface VisionIO {
  @AutoLog
  public static class VisionIOInputs {
    public boolean connected = false;
    // One for each photo, with its poses
    public Frame[] frames = new Frame[0];
    // One for each tag in each photo
    public TagSighting[] sightings = new TagSighting[0];
  }
}
```

Only what goes through the inputs is logged. With the rules in `Vision`, a log replay can run new rules on old photos.

## Read the Limelights

Use the Limelight driver inside WPILib, `org.wpilib.drivers.vision.limelight`. On 2026-12-24 the WPILib beta refused
Limelight's own vendordep.

Limelight and WPILib both measure from the field's center, but Limelight's +X points at the red wall and WPILib's at
the blue wall. Turn everything half a turn, both ways.

```java
static final Rotation2d HALF_TURN = Rotation2d.k180deg;

// To the camera: our heading, for MegaTag 2
camera.setRobotOrientation(
    heading.plus(HALF_TURN).getDegrees(), Math.toDegrees(spinRate), 0, 0, 0, 0);

// From the camera: its pose
PoseEstimate megaTag2 = camera.getPoseEstimate(PoseEstimateType.MT2_CENTERED, frame);
Pose2d pose = megaTag2.pose.rotateBy(HALF_TURN);
```

## Decide what to trust

| Rule | Why |
| --- | --- |
| MegaTag 1 needs two or more tags | With one tag its pose can flip |
| Otherwise use MegaTag 2, for x and y only | It takes the heading from the robot |
| Skip MegaTag 2 above one turn per second | It trusts a heading that is changing fast |
| Skip poses off the field | They are bad readings |
| Trust far tags less and more tags more | Distance adds error |

## Ignore old photos

A photo arrives a few hundredths of a second after it was taken. When an auto sets the pose, photos from before that
moment show the old spot.

```java
// In setPose
photosGoodFrom = Timer.getTimestamp() + CAMERA_CATCH_UP_SECONDS;

// In addVisionMeasurement
if (timestampSeconds < photosGoodFrom) {
  return;
}
```

## Keep the wheels' own pose

Track a second pose from the wheels alone, with a short history. The next steps use it to find where the robot was when a
photo was taken.

**Next:** [Drive to a tag](/setup/drive-to-tag/)
