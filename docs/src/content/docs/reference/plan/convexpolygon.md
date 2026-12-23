---
title: ConvexPolygon
description: One obstacle, as a convex polygon.
sidebar:
  order: 6
---

`ConvexPolygon` is one obstacle: a **convex** polygon, meaning one with no dents.

Robot code does not normally use it. Obstacles come from `field.json` through `FieldMap`, which `Myelin.load` reads at boot. You meet it when building a `FieldMap` in code for a test. See [Pathfinding](/guides/pathfinding/).

Package: `frc.team5712.path.plan`. All coordinates and distances are in meters.

## Example

```java
// an L shape: the dent at (1, 1) is filled in by the hull
ConvexPolygon shape = ConvexPolygon.of(new double[][] {
    {0, 0}, {2, 0}, {2, 1}, {1, 1}, {1, 2}, {0, 2}});

System.out.println(shape.size());                        // 5 corners, not 6
```

## Static factories

There is no public constructor.

| Method | What it does |
| --- | --- |
| `public static ConvexPolygon of(double[][] points)` | The **convex hull** of the points: the smallest convex polygon that contains them all, like a rubber band stretched around them. Each point is `{x, y}` in meters, in any order. Points inside the hull or along its edges are dropped. Throws `IllegalArgumentException` with `"a polygon needs at least three distinct corners"` when the hull has fewer than three corners, for example when all the points are on one line. |

## Corners

| Method | What it does |
| --- | --- |
| `int size()` | The number of corners. |
| `double x(int i)` | The X of corner `i`, in meters. Corners are numbered from 0, counter-clockwise. Throws `ArrayIndexOutOfBoundsException` for an index outside `0` to `size() - 1`. |
| `double y(int i)` | The Y of corner `i`, in meters. Throws the same as `x`. |

## Good to know

- **A dented shape is planned around as its hull**, which is on the safe side. The corners are stored in counter-clockwise order, and a polygon cannot be changed once made.

:::note
`ConvexPolygon` has no `equals` of its own. Two polygons with the same corners are different objects and do not compare equal.
:::

## More

- [Pathfinder](/concepts/pathfinder/): how the shapes are used.
- [FieldMap](/reference/plan/fieldmap/): the class that holds them.
- [Field file](/files/field-file/): where obstacles are written.
