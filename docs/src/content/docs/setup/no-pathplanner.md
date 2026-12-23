---
title: Remove PathPlanner
description: Take PathPlanner out of the template before adding Myelin.
sidebar:
  label: "3. Remove PathPlanner"
  order: 3
---

The template sets PathPlanner up for its autos. This guide uses Myelin instead, so PathPlanner comes out.

## Delete these

- The `AutoBuilder` setup in the drive subsystem's constructor
- `LocalADStarAK`
- The `deploy/pathplanner` folder
- The PathPlanner vendordep

## Good to know

- **The robot has no path autos for now.** [Myelin](/setup/stick-limiter/) adds its library in step 9 and the
  first auto follows in [step 12](/setup/drive-to-pose/).

## Try it

```bash
./gradlew build
```

**Next:** [Use OpModes](/setup/opmodes/)
