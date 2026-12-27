---
title: Work out the grip limit
description: Find the hardest the robot can accelerate before it slips or tips.
sidebar:
  label: "8. Work out the grip limit"
  order: 8
---

**Lesson 1.** A robot that accelerates too hard either slips its wheels or tips over. Plan to 90% of whichever comes
first.

## Write the sum

```java
public static double limit(double grip, double centerToWheels, double balanceHeight) {
  double slips = grip * 9.81;                              // m/s²
  double tips = 9.81 * centerToWheels / balanceHeight;     // m/s²
  return 0.9 * Math.min(slips, tips);
}
```

| Input | What it is |
| --- | --- |
| `grip` | How well the wheels hold the carpet. No units. |
| `centerToWheels` | From the robot's center to the line between two wheels, in meters |
| `balanceHeight` | How high the center of mass is, in meters |

## Good to know

- **This is practice.** Nothing calls it. Myelin does the same sum for all four wheels in the
  [next step](/setup/stick-limiter/).
- [Traction](/concepts/planning/#the-traction-limit) has the full version.

**Next:** [Limit the sticks](/setup/stick-limiter/)
