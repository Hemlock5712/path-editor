# Ours against the newest Choreo, PathPlanner and BLine

Written by `python bench/compare.py` on 2026-12-29; run it again rather than editing this. Simulation only: nothing here has run on a robot. What is measured, and the longer reading, are in [RESULTS.md](RESULTS.md).

Ours at 1cceefc, Choreo v2027.0.0-alpha-3, PathPlanner new-path 404adf9b, BLine-Lib v2027.0.0-beta.3 on paths from BLine-Web bline-2027 d6d02a1c. Tuned for this run: Ours, tuned: read 70 ms ahead; Choreo: planned at 80%, kP 14 / 10; Choreo, read ahead: planned at 90%, kP 10 / 7.5, read 50 ms ahead; PathPlanner: 92.5% of the limit, kP 13, across 0.5; BLine: planned at 95%, handoffs up to 0.5 m, kP 4, across 0.5, turning 8. The first two rows are ours on its defaults. ChoreoLib has no read-ahead of its own: a team would write it into its controller. Ours has one.

## Since the last comparison

Against 2026-12-27 (ours dce86c8, Choreo v2027.0.0-alpha-3, PathPlanner new-path 85cf6930). The seeds are the same, so a changed number is a changed library.

- PathPlanner, 0.60 m grid: clean runs, at rest, perfect pose: 81.25 -> 83.75 % (better)
- PathPlanner, 0.70 m grid: clean runs, at rest, perfect pose: 83.33 -> 81.67 % (worse)
- Ours: clean runs, at rest, wheel odometry: 77.08 -> 75.83 % (worse)
- Ours + wheel forces: clean runs, at rest, wheel odometry: 77.08 -> 73.75 % (worse)
- PathPlanner, 0.70 m grid: clean runs, at rest, wheel odometry: 55.42 -> 54.17 % (worse)
- Ours: clean runs, already moving, odometry: 76.39 -> 75.00 % (worse)
- Ours + wheel forces: clean runs, already moving, odometry: 83.33 -> 84.72 % (better)
- PathPlanner, 0.60 m grid: clean runs, already moving, odometry: 58.33 -> 54.17 % (worse)
- PathPlanner, 0.70 m grid: clean runs, already moving, odometry: 56.94 -> 50.00 % (worse)
- Ours: clean runs, goal moves, perfect pose: 100.00 -> 98.61 % (worse)
- PathPlanner, 0.60 m grid: clean runs, goal moves, perfect pose: 86.11 -> 88.89 % (better)
- PathPlanner, 0.70 m grid: clean runs, goal moves, perfect pose: 80.56 -> 83.33 % (better)
- Ours: clean runs, goal moves, odometry: 86.11 -> 79.17 % (worse)
- PathPlanner, 0.60 m grid: clean runs, goal moves, odometry: 61.11 -> 70.83 % (better)
- PathPlanner, 0.70 m grid: clean runs, goal moves, odometry: 63.89 -> 66.67 % (better)

## Planned paths

Totals over the ten courses. Planned: Choreo 21.43 s, Ours 21.57 s. PathPlanner and BLine make no timed plan.

| | Finished | Settled, s | Within 5 cm, s | End error, cm: mean (worst) | Worst waypoint miss, cm | Odometry only: end error, cm |
|---|---|---|---|---|---|---|
| Ours | 100 of 100 | 23.73 | **20.94** | 0.12 (1.44) | 6.2 | 7.1 |
| Ours + wheel forces | 100 of 100 | 23.47 | 21.54 | 0.09 (0.19) | 6.3 | 6.1 |
| Ours, tuned | 100 of 100 | **22.55** | 21.18 | 0.51 (0.97) | 7.0 | 6.6 |
| Choreo | 100 of 100 | 24.42 | 21.25 | 0.20 (0.30) | 6.8 | 7.5 |
| Choreo, read ahead | 100 of 100 | 22.88 | 20.97 | 0.29 (0.86) | 6.1 | 8.6 |
| PathPlanner | 100 of 100 | 26.37 | 22.41 | 0.36 (1.01) | 9.9 | 9.1 |
| BLine | 100 of 100 | 25.22 | 22.97 | 0.67 (0.79) | 9.0 | 5.9 |

| Settled, s | Ours | Ours + wheel forces | Ours, tuned | Choreo | Choreo, read ahead | PathPlanner | BLine |
|---|---|---|---|---|---|---|---|
| straight 3m | 1.27 | 1.25 | 1.16 | 1.27 | **1.10** | 1.31 | 1.25 |
| s curve | 1.83 | 1.81 | 1.71 | 1.83 | **1.68** | 2.14 | 1.80 |
| hairpin | 2.39 | 2.37 | **2.25** | 2.49 | 2.28 | 2.64 | 2.40 |
| slalom | 2.32 | 2.31 | **2.19** | 2.42 | 2.23 | 2.75 | 2.82 |
| long auto | 3.47 | 3.45 | **3.34** | 3.59 | 3.51 | 3.87 | 3.71 |
| figure eight | 3.35 | 3.42 | **3.29** | 3.67 | 3.46 | 3.93 | 4.09 |
| wall hug | 2.61 | 2.59 | 2.48 | 2.65 | **2.48** | 2.74 | 2.55 |
| spin while driving | 2.23 | 2.07 | **2.00** | 2.25 | 2.21 | 2.33 | 2.34 |
| fast long | 2.40 | 2.39 | 2.28 | 2.41 | **2.27** | 2.51 | 2.43 |
| heavy robot | 1.85 | 1.81 | 1.85 | 1.84 | **1.67** | 2.16 | 1.83 |
| hit mid path | 3.19 | 3.10 | 2.81 | 3.04 | 2.51 | 2.39 | **2.27** |
| low grip s curve | 3.16 | 3.07 | **2.85** | 4.42 | 3.40 | 3.45 | 2.91 |

## On the fly

Clean runs / touched something / no route. Choreo and BLine have no planner on the robot. PathPlanner runs on two grids: 0.60 m from obstacles in 10 cm cells, and 0.70 m in 20 cm cells.

| | Ours | Ours + wheel forces | PathPlanner, 0.60 m grid | PathPlanner, 0.70 m grid |
|---|---|---|---|---|
| At rest, perfect pose (240) | 240 / 0 / 0 | 240 / 0 / 0 | 201 / 39 / 0 | 196 / 10 / 34 |
| At rest, wheel odometry (240) | 182 / 8 / 0 | 177 / 4 / 0 | 141 / 41 / 0 | 130 / 10 / 34 |
| Already moving, odometry (72) | 54 / 9 / 0 | 61 / 5 / 0 | 39 / 23 / 0 | 36 / 14 / 9 |
| Goal moves, perfect pose (72) | 71 / 1 / 0 | 72 / 0 / 0 | 64 / 8 / 0 | 60 / 3 / 9 |
| Goal moves, odometry (72) | 57 / 3 / 0 | 60 / 2 / 0 | 51 / 9 / 0 | 48 / 1 / 9 |

At rest with a perfect pose, on the pairs both did cleanly, ours is 3.8% quicker than the 0.60 m grid and 9.0% quicker than the 0.70 m one. Median plan: ours 0.90 ms, PathPlanner 0.12 ms.
