---
title: Ride a rail
description: Hold the robot on a line while the driver drives along it.
sidebar:
  label: "15. Ride a rail"
  order: 15
---

**Lesson 4.** A **rail** is a line on the field. While the driver holds a button, the robot stays on it.

## Define a rail

```java
// Red's trench: through (0, -3.03) along the field's x, facing away from the driver
Rail trench =
    Rail.through(new Translation2d(0.0, -3.03), Rotation2d.ZERO).withHeading(Rotation2d.ZERO);
```

## Follow it

```java
// When the command starts, not when the code starts: the alliance is known by then
rail = redRail.forAlliance(myelin);

// Every loop
ChassisVelocities wanted = law.wanted(rail, drive.getPose(), commanded, driver, topSpeed, dt);
commanded = assist.drive(wanted);   // the same limiter as the sticks
```

## Bind it

Use `whileTrue`. Letting go gives the sticks back.

## Good to know

- **How hard the rail pulls is a matter of feel.** Set `RAIL_PULL_IN` with your driver.
- [Rails](/robot/rails/) explains the law.

**Next:** [Add a piece camera](/setup/piece-camera/)
