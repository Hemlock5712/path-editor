---
title: Remove PathPlanner
description: Take the last of PathPlanner out of the template before adding Myelin.
sidebar:
  label: "3. Remove PathPlanner"
  order: 3
---

The template sets PathPlanner up for its autos. This guide uses Myelin instead. [Step 1](/setup/build/) took out
PathPlanner's library and code, so only its files are left.

## Delete these

- The `deploy/pathplanner` folder. Keep `deploy` itself for your own files.
- The comment about `AutoBuilder` in `RobotContainer`

## Good to know

- **The robot has no path autos for now.** [Myelin](/setup/stick-limiter/) adds its library in step 9 and the
  first auto follows in [step 12](/setup/drive-to-pose/).

## Try it

```bash
./gradlew build
```

**Next:** [Use OpModes](/setup/opmodes/)
