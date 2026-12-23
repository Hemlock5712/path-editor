---
title: Run the loop faster
description: Run the robot loop at 200 Hz and sample odometry at 250 Hz.
sidebar:
  label: "7. Run the loop faster"
  order: 7
---

WPILib runs the robot loop 50 times a second. This step runs it 200 times a second, and samples the wheels and gyro
250 times a second.

## Set the two rates

```java
// Constants.java. Everything that steps once a loop uses this.
public static final double loopPeriodSecs = 0.005;   // 200 Hz

// Drive.java
static final double ODOMETRY_FREQUENCY = 250.0;      // Hz, needs CAN FD
```

`Robot` gives the period to its superclass.

## Fix what assumed 50 Hz

A WPILib controller assumes a 20 ms loop unless you tell it.

```java
new ProfiledPIDController(kP, 0.0, kD, constraints, Constants.loopPeriodSecs);
```

Step the module simulation at 1 kHz, as the motor controllers do, whatever the loop rate is.

```java
private static final double STEP_SECS = 0.001;
private static final int STEPS_PER_LOOP = (int) Math.round(Constants.loopPeriodSecs / STEP_SECS);
```

:::caution
This rate has run in the simulator only. Nobody has measured the whole loop on a Systemcore. Watch for loop overrun
warnings, and raise `loopPeriodSecs` if they keep coming.
:::

**Next:** [Work out the grip limit](/setup/grip-limit/)
