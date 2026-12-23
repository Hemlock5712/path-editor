---
title: QuinticSpline
description: The smooth curve through the waypoints, one quintic piece between each pair.
sidebar:
  order: 11
---

`QuinticSpline` draws the smooth curve through a list of waypoints, with one quintic piece between each pair of neighbors.

You can treat this class as a black box. `Path.build` makes the spline, `PathGeometry.spline()` returns it, and nearly all code reads the curve by distance through `PathGeometry` or `Path.sample`.

Package: `frc.team5712.path.core`.

## Example

```java
QuinticSpline spline = myelin.path("ToReef").geometry().spline();

int pieces = spline.segmentCount();

double[] out = new double[8];
spline.evaluate(0, 0.5, out);                       // halfway in u along the first piece
double x = out[0];
double y = out[1];
```

## What it is built from

The path's waypoints. `Path.build` throws `IllegalArgumentException` for fewer than two, or when two neighbors are at the same
place (closer than a micrometer).

## Methods

Pieces and waypoints are numbered from 0. Piece `k` runs from waypoint `k` to waypoint `k + 1`, and its parameter `u` runs from 0 to 1.

| Method | What it does |
| --- | --- |
| `int segmentCount()` | The number of pieces, which is the number of waypoints minus one. |
| `double chordMeters(int k)` | The straight-line distance between waypoints `k` and `k + 1`, in meters. |
| `void evaluate(int k, double u, double[] out)` | Evaluates piece `k` at `u` and writes eight values into `out[0]` to `out[7]`. `out` must have at least eight elements. |
| `double speed(int k, double u)` | The length of the first derivative on piece `k` at `u`: meters of arc per unit of `u`. |

## What evaluate writes

The derivatives are with respect to `u`, not distance and not time.

| Index | Value |
| --- | --- |
| `out[0]`, `out[1]` | x and y, in meters |
| `out[2]`, `out[3]` | The first derivatives of x and y |
| `out[4]`, `out[5]` | The second derivatives of x and y |
| `out[6]`, `out[7]` | The third derivatives of x and y |

## How tangents are chosen

| Waypoint | Tangent when `tangentRadians` is `NaN` |
| --- | --- |
| Interior | The slope of the parabola through the waypoint and its two neighbors, weighted by chord length |
| Interior, with its two chords pointing in exactly opposite directions | The path doubles straight back and the tangent follows the next chord |
| First or last | The neighbor's tangent mirrored across the chord between them |
| Both ends of a two-waypoint path | Straight along the chord |

## Good to know

- **The pieces meet smoothly**, with the same position, the same direction and the same curvature, so the robot never has to jerk its wheels at a waypoint.
- **The spline is parameterized by `u`**, not by distance. Use it directly only if you need the raw pieces.
- **It uses each waypoint's position, `tangentRadians` and `tangentScale`.** It ignores `headingRadians`.
- **The methods do not check `k` or the length of `out`.** An index out of range throws `ArrayIndexOutOfBoundsException`. A `u` outside 0 to 1 is not rejected and extends the piece's polynomial past its end.

## More

- [The curve](/concepts/the-curve/): the math.
- [PathGeometry](/reference/core/pathgeometry/): the same curve by distance.
