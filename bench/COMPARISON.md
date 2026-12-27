# Ours against the newest Choreo and PathPlanner

Written by `python bench/compare.py` on 2026-12-27; run it again rather than editing this. Simulation only: nothing here has run on a robot. What is measured, and the longer reading, are in [RESULTS.md](RESULTS.md).

Ours at dce86c8, Choreo v2027.0.0-alpha-3, PathPlanner new-path 85cf6930. Tuned for this run: Ours, tuned: read 70 ms ahead; Choreo: planned at 80%, kP 14 / 10; Choreo, read ahead: planned at 90%, kP 10 / 7.5, read 50 ms ahead; PathPlanner: 92.5% of the limit, kP 13, across 0.5. The first two rows are ours on its defaults. ChoreoLib has no read-ahead of its own: a team would write it into its controller. Ours has one.

## Since the last comparison

Against 2026-12-27 (ours 29143e2, Choreo v2027.0.0-alpha-3, PathPlanner new-path 85cf6930). The seeds are the same, so a changed number is a changed library.

Nothing moved by 1 % or more.

## Planned paths

Totals over the ten courses. Planned: Choreo 21.43 s, Ours 21.70 s. PathPlanner makes no timed plan.

| | Finished | Settled, s | Within 5 cm, s | End error, cm: mean (worst) | Worst waypoint miss, cm | Odometry only: end error, cm |
|---|---|---|---|---|---|---|
| Ours | 100 of 100 | 23.61 | 21.05 | 0.17 (1.49) | 6.2 | 6.9 |
| Ours + wheel forces | 100 of 100 | 23.55 | 21.64 | 0.09 (0.18) | 6.2 | 5.9 |
| Ours, tuned | 100 of 100 | **22.67** | 21.29 | 0.52 (0.97) | 7.0 | 6.5 |
| Choreo | 100 of 100 | 24.43 | 21.25 | 0.20 (0.32) | 6.8 | 7.4 |
| Choreo, read ahead | 100 of 100 | 22.88 | **20.97** | 0.29 (0.86) | 6.1 | 8.6 |
| PathPlanner | 100 of 100 | 26.38 | 22.41 | 0.36 (0.99) | 9.9 | 9.1 |

| Settled, s | Ours | Ours + wheel forces | Ours, tuned | Choreo | Choreo, read ahead | PathPlanner |
|---|---|---|---|---|---|---|
| straight 3m | 1.27 | 1.25 | 1.16 | 1.27 | **1.10** | 1.31 |
| s curve | 1.84 | 1.81 | 1.71 | 1.83 | **1.68** | 2.14 |
| hairpin | 2.39 | 2.37 | **2.25** | 2.49 | 2.28 | 2.64 |
| slalom | 2.32 | 2.31 | **2.19** | 2.42 | 2.23 | 2.75 |
| long auto | 3.49 | 3.47 | **3.38** | 3.59 | 3.51 | 3.87 |
| figure eight | 3.35 | 3.43 | **3.30** | 3.67 | 3.46 | 3.93 |
| wall hug | 2.61 | 2.59 | 2.48 | 2.65 | **2.48** | 2.74 |
| spin while driving | **2.07** | 2.13 | 2.07 | 2.25 | 2.21 | 2.33 |
| fast long | 2.40 | 2.39 | 2.28 | 2.41 | **2.27** | 2.51 |
| heavy robot | 1.86 | 1.81 | 1.85 | 1.85 | **1.67** | 2.16 |
| hit mid path | 2.99 | 2.96 | 2.78 | 3.04 | 2.51 | **2.39** |
| low grip s curve | 3.18 | 3.07 | **2.86** | 4.42 | 3.40 | 3.56 |

## On the fly

Clean runs / touched something / no route. Choreo has no planner on the robot. PathPlanner runs on two grids: 0.60 m from obstacles in 10 cm cells, and 0.70 m in 20 cm cells.

| | Ours | Ours + wheel forces | PathPlanner, 0.60 m grid | PathPlanner, 0.70 m grid |
|---|---|---|---|---|
| At rest, perfect pose (240) | 240 / 0 / 0 | 240 / 0 / 0 | 195 / 45 / 0 | 200 / 6 / 34 |
| At rest, wheel odometry (240) | 185 / 9 / 0 | 185 / 4 / 0 | 143 / 43 / 0 | 133 / 5 / 34 |
| Already moving, odometry (72) | 55 / 9 / 0 | 60 / 5 / 0 | 42 / 21 / 0 | 41 / 13 / 9 |
| Goal moves, perfect pose (72) | 72 / 0 / 0 | 72 / 0 / 0 | 62 / 10 / 0 | 58 / 5 / 9 |
| Goal moves, odometry (72) | 62 / 3 / 0 | 60 / 2 / 0 | 44 / 13 / 0 | 46 / 1 / 9 |

At rest with a perfect pose, on the pairs both did cleanly, ours is 5.5% quicker than the 0.60 m grid and 11.0% quicker than the 0.70 m one. Median plan: ours 0.78 ms, PathPlanner 0.12 ms.
