---
title: Drive to a tag
description: Find one AprilTag with the cameras and drive to a spot in front of it.
sidebar:
  label: "12. Drive to a tag"
  order: 12
---

**Lesson 3.** The field map gets the robot close. The tag itself gets it exact.

## Track the tag

`TagTracker` handles each photo in four steps.

1. Skip it if the tag is far away, unclear or the photo is old.
2. Place the tag from where the wheels say the robot was when the photo was taken.
3. Skip it if it is far from the guess. Three such photos in a row start the guess over.
4. Move the guess part of the way toward it.

```java
double share = Math.max(1.0 / photos, MIN_SHARE);   // the first photo is the whole guess
guess = guess.interpolate(photo, share);            // position and heading
```

## Drive to it

```java
myelin
    .driveToMeasured(() -> mapGoal)            // set off for the field map's spot
    .withMovingGoal(
        () -> {
          tracker.update();
          return tracker.getFieldGoal();       // empty until it is sure of the tag
        })
    .finishWhen(tracker::hasLock);             // do not finish on the map's spot
```

## Bind it

```java
controller.leftTrigger().whileTrue(
    new DriveToTag(drive, robot.vision, robot.myelin, BLUE_TAG, RED_TAG, TAG_TO_GOAL));
```

## More

- [Line up on a tag](/guides/moving-goals/): what `withMovingGoal` does.
- [Tag alignment](/robot/tag-alignment/): the idea in more depth.

**Next:** [Ride a rail](/setup/rail/)
