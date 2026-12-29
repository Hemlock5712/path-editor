---
title: Run sim from a terminal
description: Start the simulator in a chosen OpMode and alliance with one command.
sidebar:
  label: "5. Run sim from a terminal"
  order: 5
---

Three options on `./gradlew run` replace the clicks in the simulator's Driver Station.

| Option | What it does |
| --- | --- |
| `-Pmode=teleop` or `"-Pmode=auto:Drive To Pose"` | Picks that OpMode and enables the robot |
| `-Palliance=RED_1` | Puts the robot at that station. `BLUE_1` without it, and `RED_1` from [step 9](/setup/stick-limiter/) on. |
| `-PstopAfter=20` | Closes the simulator after that many seconds |

## Pass the options to the program

```groovy
// build.gradle
tasks.named('run', JavaExec) {
    ['stopAfter', 'mode', 'alliance'].each { name ->
        if (project.hasProperty(name)) {
            systemProperty name, project.property(name).toString()
        }
    }
}
```

## Pick the OpMode

In `Robot.simulationStart`, find the OpMode with that name and select it.

```java
for (OpModeOption option : DriverStationSim.getOpModeOptions()) {
  if (option.getMode() == kind && option.name.equalsIgnoreCase(name)) {
    DriverStationSim.setDsAttached(true);
    DriverStationSim.setRobotMode(kind);   // both this and setOpMode, or it stays disabled
    DriverStationSim.setOpMode(option.id);
    DriverStationSim.setEnabled(true);
    DriverStationSim.notifyNewData();
    return;
  }
}
```

## Try it

```bash
./gradlew run -Pmode=teleop -Palliance=RED_1 -PstopAfter=20
```

**Next:** [Set up the swerve modules](/setup/swerve-modules/)
