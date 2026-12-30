---
title: Move to the 2027 beta
description: Move the AdvantageKit swerve template to the WPILib 2027 beta and take out PathPlanner.
sidebar:
  label: "1. Move to the 2027 beta"
  order: 1
---

Start from AdvantageKit's TalonFX swerve template, for Commands v3. It needs a few fixes before it compiles.

:::note
On 2026-12-30 AdvantageKit's beta release had only its Skeleton template to download. The swerve template is in
[AdvantageKit's source code](https://github.com/Mechanical-Advantage/AdvantageKit/tree/main/template_projects/sources/talonfx_swerve).
Its files hold Commands v2 and v3 side by side: keep the parts marked `COMMANDS_V3`, and take `DriveCommands` from the
`talonfx_swerve_commandsv3` folder next to it.
:::

## Use the betas

| Library | Version |
| --- | --- |
| WPILib (GradleRIO in `build.gradle`) | 2027.1-1.0-beta |
| Phoenix 6 | 27.0.0-beta-1 |
| AdvantageKit | 27.0.0-beta-1 |

## Take out what has no beta

On 2026-12-30 PathPlanner had only an alpha version, and the WPILib beta refuses to build with that.

| Library | Delete |
| --- | --- |
| PathPlanner | Its vendordep, `LocalADStarAK`, its setup in the drive subsystem and the `deploy/pathplanner` folder |

The NavX library, Studica, has a beta now. Use 2027.1.1-beta-1 if your template came with an older one.

Keep the `deploy` folder itself. [Myelin](/setup/stick-limiter/) replaces PathPlanner in step 7, and the first auto that
drives to a spot comes in [step 10](/setup/drive-to-pose/).

## Make it yours

- **The team number.** Put yours in `.wpilib/wpilib_preferences.json`.
- **SysId.** This guide does not use it. Delete the routine from the drive subsystem and its entries in the auto chooser.

## Try it

```bash
./gradlew build
```

**Next:** [Keep only your hardware](/setup/our-hardware/)
