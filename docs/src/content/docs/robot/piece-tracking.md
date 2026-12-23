---
title: Tracking a game piece
description: Turn a camera's angles into one steady spot on the field. Robot code you own and tune.
sidebar:
  order: 2
---

A detector reports where pieces are in each photo. Used raw, those spots flicker and jump. `PieceTracker` follows
one piece and keeps one steady guess of where it is.

This is **robot code, not part of the library**. Its numbers depend on your camera and your game piece.

## The approach

1. **Follow the line of sight to the floor.** The camera gives two angles. Where that line meets the height of
   the piece's center is the piece.
2. **Keep the piece in the wheels' pose**, as the [tag tracker](/robot/tag-alignment/) keeps its tag.
3. **Follow one piece.** It is the one already tracked, or else the nearest.
4. **Blend and skip strays** the same way as the tag tracker.
5. **Forget it when it is gone.** A piece not seen for half a second was picked up or pushed away.

## The code

| Class | Job |
| --- | --- |
| `CameraRay` | Turns two angles into a spot on the floor |
| `PieceTracker` | Picks the piece, blends the photos and forgets |
| `PieceIO` | What the camera reports. It decides nothing, so a log replay can decide again. |

### Turn the angles into a spot

```java
// An arrow from the lens toward the piece: 1 m forward, then turned the way the camera is turned
double right = Math.tan(Math.toRadians(txDegrees));
double up = Math.tan(Math.toRadians(tyDegrees));
Translation3d arrow = new Translation3d(1.0, -right, up).rotateBy(robotToCamera.getRotation());

Translation3d lens = robotToCamera.getTranslation();
double drop = lens.getZ() - pieceHeight;    // how far down the piece is, meters
double arrows = drop / -arrow.getZ();       // how many arrows long the line is
return Optional.of(lens.plus(arrow.times(arrows)).toTranslation2d());
```

Before the last two lines, `CameraRay` returns empty if the line looks level or up. It never meets the floor.

:::note
Left and right are sharp. Distance comes from how steeply the line points down, so far away a small angle error is
a big distance error.
:::

### Pick the piece in each photo

```java
Translation2d near = guess != null ? guess : robotThen.get().getTranslation();

// Of the pieces in this photo within MAX_DISTANCE_METERS, take the closest to near
.min(Comparator.comparingDouble(piece -> piece.getDistance(near)))
```

### Blend it in

```java
photos++;
double share = Math.max(1.0 / photos, MIN_SHARE);   // the first photo is the whole guess
guess = guess == null ? photo : guess.interpolate(photo, share);
lastSeen = timestamp;
```

### Read it

| Method | What it gives |
| --- | --- |
| `getFieldPiece()` | The piece on the field, or empty with no piece |
| `hasLock()` | True after three good photos. It stays true when the piece goes under the bumper. |
| `reset()` | Forgets the piece. Call it whenever you set the robot's pose. |

## The numbers

Constants at the top of `PieceTracker`. None has been set on a real robot.

| Constant | Starts at | Raise it and | Lower it and |
| --- | --- | --- | --- |
| `MIN_CONFIDENCE` | 0.5 | Fewer false pieces, more missed ones | More of both |
| `MAX_DISTANCE_METERS` | 3.0 m | Sees pieces sooner, with worse distances | Waits until the distance is better |
| `MAX_AGE_SECONDS` | 0.25 s | Uses later photos | Skips more when the camera is slow |
| `MIN_SHARE` | 0.2 | Follows each photo more closely | Steadier, slower to settle |
| `STRAY_METERS` | 0.25 m | Two pieces close together can blend into one | Skips more good photos of a far piece |
| `STRAYS_TO_RESTART` | 3 | Slower to give up a wrong guess | Changes piece more easily |
| `PHOTOS_TO_LOCK` | 3 | A later, safer lock | Locks on fewer photos |
| `FORGET_AFTER_SECONDS` | 0.5 s | A picked-up piece lingers | Loses the piece when the detector misses a few photos |

Get the camera's height and tilt right before you touch any of these. A wrong tilt puts every piece too near or
too far, and no number here fixes that.

## What to log

`PieceTracker` publishes under `Pieces/`. The camera's own reports are logged there too.

| Entry | What it tells you |
| --- | --- |
| `Photos` | How many photos the guess is built from |
| `Locked` | Whether it has had enough good photos |
| `Field` | The piece on the field, to draw on the field view |

Reading a log:

- **`Field` slides as the robot closes in.** A little is normal, because near photos are better. A lot means the
  tilt or the piece's height is wrong.
- **`Photos` keeps dropping back.** The guess is starting over. Look for false detections, or two pieces close
  together.

## What it does not do

- **It does not detect anything.** The camera's pipeline does.
- **It does not follow two pieces.** It gives you one.
- **It does not tell kinds of piece apart.** The kind is in the camera's report, and nothing uses it yet.

## More

- [Find the piece](/setup/find-the-piece/): the setup step that adds this.
- [Intake assist](/robot/intake-assist/): what uses the piece.
- [Aligning on a tag](/robot/tag-alignment/): the same blend for a tag.
