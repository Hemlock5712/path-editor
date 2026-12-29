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
| 1 | [Make the template build](/setup/build/) |  |
| 2 | [Keep only your hardware](/setup/our-hardware/) |  |
| 3 | [Remove PathPlanner](/setup/no-pathplanner/) |  |
| 4 | [Use OpModes](/setup/opmodes/) |  |
| 5 | [Run sim from a terminal](/setup/sim-tools/) |  |
| 6 | [Set up the swerve modules](/setup/swerve-modules/) | 0 |
| 7 | [Run the loop faster](/setup/loop-rate/) |  |
| 8 | [Work out the grip limit](/setup/grip-limit/) | 1 |
| 9 | [Limit the sticks](/setup/stick-limiter/) | 1 |
| 10 | [Push by wheel weight](/setup/wheel-forces/) | 1 |
| 11 | [Ramp each wheel](/setup/wheel-ramp/) |  |
| 12 | [Drive to a pose](/setup/drive-to-pose/) | 2 |
| 13 | [Add vision](/setup/vision/) |  |
| 14 | [Drive to a tag](/setup/drive-to-tag/) | 3 |
| 15 | [Ride a rail](/setup/rail/) | 4 |
| 16 | [Add a piece camera](/setup/piece-camera/) |  |
| 17 | [Find the piece](/setup/find-the-piece/) | 5 |
| 18 | [Add a shooter](/setup/shooter/) |  |
| 19 | [Add an arm](/setup/arm/) |  |
| 20 | [Draw an auto](/setup/drawn-auto/) |  |

Step 7 changes how often the loop runs. If you are at 50 Hz and happy there, skip it.

:::caution
Every step has driven in the simulator on the WPILib 2027.1-1.0 beta, on both alliances. The finished code has not
driven a real robot.
:::

## Good to know

- **It is written for the WPILib 2027 beta**, Commands v3 and CTRE swerve.
  Myelin also works [on Commands v2](/start/#on-commands-v2), but these steps do not cover it.
- **No gains are given.** Measure your own robot's.
- **Already have a swerve robot?** Start at [step 9](/setup/stick-limiter/), or go straight to
  [Get started](/start/).
