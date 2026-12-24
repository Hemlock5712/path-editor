---
title: Keep only your hardware
description: Delete the template code for motors, encoders and gyros your robot does not have.
sidebar:
  label: "2. Keep only your hardware"
  order: 2
---

The template supports several motors and gyros. Keep the ones on your robot and delete the rest.

## Choose what stays

This guide's robot has TalonFX drive motors, TalonFX turn motors, CANcoders and a Pigeon 2.

| Keep | Delete |
| --- | --- |
| `ModuleIOTalonFX` | The other real `ModuleIO` classes |
| `GyroIOPigeon2` (`GyroIOPigeon` in the beta template) | The other real `GyroIO` classes |
| `ModuleIOSim`, `ModuleIO`, `GyroIO` | The vendordeps nothing imports any more, such as Redux |

## Good to know

- **Keep the interfaces.** `ModuleIO` and `GyroIO` are what the simulator and log replay stand in for.
- **Delete, do not comment out.** Git keeps the old code.

## Try it

```bash
./gradlew build
```

**Next:** [Remove PathPlanner](/setup/no-pathplanner/)
