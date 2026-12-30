---
title: Run the loop faster
description: Run the robot loop at 200 Hz, with odometry and motor requests at 250 Hz.
sidebar:
  label: "6. Run the loop faster"
  order: 6
---

WPILib runs the robot loop 50 times a second. This step runs it 200 times a second, and samples the wheels and gyro
and sends the motors their requests 250 times a second.

## Set the two rates

```java
// Constants.java. Everything that steps once a loop uses this.
public static final double loopPeriodSecs = 0.005;   // 200 Hz

// Drive.java
static final double ODOMETRY_FREQUENCY = 250.0;      // Hz, needs CAN FD
```

`Robot` gives the period to its superclass.

## Send the requests faster too

Phoenix sends each motor its latest request on its own timer, 100 times a second unless told. A faster loop alone does
not change that.

```java
// ModuleIOTalonFX.java: above the loop rate, so no loop's request is skipped
private static final double REQUEST_FREQUENCY = Drive.ODOMETRY_FREQUENCY;

private final VelocityVoltage velocityVoltageRequest =
    new VelocityVoltage(0.0).withUpdateFreqHz(REQUEST_FREQUENCY);
```

Do the same for every request in the class.

## Keep each loop short

- **Read each module's signals in one call.** Give them all to one `BaseStatusSignal.refreshAll`. Phoenix takes more time
  for each call than for each signal.
- **Send each kind of request once at startup**, asking for no motion. The first one takes a few milliseconds, which the
  first loop of a match should not pay for.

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

**Next:** [Limit the sticks](/setup/stick-limiter/)
