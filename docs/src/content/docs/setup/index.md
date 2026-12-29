---
title: Build a robot
description: Build competition swerve and vision code from the AdvantageKit template, one change at a time.
sidebar:
  label: The steps
  order: 0
---

This guide starts from AdvantageKit's TalonFX swerve template and ends with Team 5712's competition swerve and vision,
a shooter, an arm and an auto. Each step is one change, and the robot builds and runs in the simulator after every one.

## The steps

| Step | What you do | Swerve School lesson |
| --- | --- | --- |
| 1 | [Move to the 2027 beta](/setup/build/) |  |
| 2 | [Keep only your hardware](/setup/our-hardware/) |  |
| 3 | [Use OpModes](/setup/opmodes/) |  |
| 4 | [Run sim from a terminal](/setup/sim-tools/) |  |
| 5 | [Set up the swerve modules](/setup/swerve-modules/) | 0 |
| 6 | [Run the loop faster](/setup/loop-rate/) |  |
| 7 | [Limit the sticks](/setup/stick-limiter/) | 1 |
| 8 | [Push by wheel weight](/setup/wheel-forces/) | 1 |
| 9 | [Ramp each wheel](/setup/wheel-ramp/) |  |
| 10 | [Drive to a pose](/setup/drive-to-pose/) | 2 |
| 11 | [Add vision](/setup/vision/) |  |
| 12 | [Drive to a tag](/setup/drive-to-tag/) | 3 |
| 13 | [Ride a rail](/setup/rail/) | 4 |
| 14 | [Find the piece](/setup/find-the-piece/) | 5 |
| 15 | [Drive to the piece](/setup/drive-to-piece/) | 5 |
| 16 | [Add a shooter](/setup/shooter/) |  |
| 17 | [Add an arm](/setup/arm/) |  |
| 18 | [Draw an auto](/setup/drawn-auto/) |  |

Step 6 changes how often the loop runs. If you are at 50 Hz and happy there, skip it.

:::caution
Every step from step 4 on has driven in the simulator on the WPILib 2027.1-1.0 beta, and the finished code on both
alliances. Steps 1 to 3 have only been compiled. None of it has driven a real robot.
:::

## Good to know

- **It is written for the WPILib 2027 beta**, Commands v3 and CTRE swerve.
  Myelin also works [on Commands v2](/start/#on-commands-v2), but these steps do not cover it.
- **No gains are given.** Measure your own robot's.
- **Already have a swerve robot?** Start at [step 7](/setup/stick-limiter/), or go straight to
  [Get started](/start/).
