# Bench results

The newest numbers are in [COMPARISON.md](COMPARISON.md) (2026-12-29). The longest reading is 2026-12-27, below. The rest is from 2026-10-23 on, after the library was simplified for Swerve School lesson 4. Older reports are in git
history (this file was 3,000 lines before).

## When Choreo, PathPlanner or BLine changes

```
python bench/compare.py --check    # is anything new?
python bench/compare.py            # fetch, build, tune both, race, and say what changed
```

It writes [COMPARISON.md](COMPARISON.md), and keeps every run in `comparison_history.json`. If a rival no longer builds
or finishes it stops and saves nothing: mend the wrapper first (`bench/pathplanner/PPServer.java`,
`followers/pathplanner_lib.py`, `followers/choreo.py`, `bench/bline/BLineServer.java`, `bench/bline/plan.mjs`,
`followers/bline_lib.py`).

## What is measured

- **The Bench page** (`bench/matched.py`, snapshot in `editor/app/public/bench/matched.json`): ours, Choreo, PathPlanner
  and BLine planning to the same limits (95 % of the robot's grip-or-tipping limit, 11.84 m/s², and up to
  4.5 m/s) on the same simulated robot (0.254 m modules, centre of mass 0.2 m, μ 1.5). Ten courses, plus the S-curve
  shoved halfway and on a slippery floor (μ 0.91); 10 seeds; perfect pose and wheel odometry. Ours runs the library's
  defaults with nothing set, and once more tuned as the rivals are.
- **On the fly** (`bench/h2h.py`): ours (`OnTheFly`, as the robot's `Pathfinding` commands build it) against
  PathPlannerLib's own pathfinder (its older AD* and BLine fed our route before 2026-12-27), on six fields (the 2026 field, open, narrow gaps, a U
  trap, dense clutter, a dog-leg corridor), 40 start/goal pairs each.
- A run **finishes** within 2 cm and 1° of the target, under 5 cm/s, held 0.25 s.

Reproduce (from the repo root; `lib/gradlew -p lib jar` first):

```
python bench/matched.py plans
python bench/matched.py run --procs 12 --seeds 10 --poses truth,odom --courses both
python bench/matched.py export
```

`bench/matched.py run --out FILE` and `PATHCORE_JAR=other.jar` measure another build of the library (how each cut of
the simplification was judged).

## BLine, run as it is (2026-12-29)

BLine-Lib 2027.0.0-beta.3 now runs in Java (`bench/bline/BLineServer.java`), on paths finished by BLine-Web's own Generate
(`bench/bline/plan.mjs`, branch `bline-2027` at d6d02a1c), which picks the handoff radii and the speed caps by simulating
the path. Before this it was a Python port with BLine-Web's first guess at the caps and a 0.1 m handoff.

| 10 courses x 10 seeds, perfect pose | Settled, total s | Within 5 cm, s | Slip, wheel-s | Worst waypoint miss, cm |
|---|---|---|---|---|
| BLine, the port | 37.42 | 34.06 | 21.2 | 9.4 |
| BLine, its own code and plans, tuned | 25.22 | 22.97 | 30.1 | 9.0 |

- **The port was right, its paths weren't**: given the same path the two give the same commands to 1e-9
  (`tests/test_bline_lib.py`). The time was in the handoffs and caps.
- **Handoffs are held to 0.5 m.** Left alone, Generate cuts 16 cm inside a waypoint; at 0.55 m, 10.5 cm (the rule is 10).
- **Its turning acceleration is 1500 deg/s^2**, its editor's default. With the cap lifted, as the others' is, BLine-Web's
  simulator hunts about the heading and gives the long auto 11 s.
- It is quicker than PathPlanner (26.37 s) and slower than ours (23.73 s with the defaults), last on the slalom and the
  figure eight, and the quickest of all when shoved (2.27 s).
- The Bench page has the new BLine rows; its other rows are still 2026-12-27's.

## The read-ahead on Precision-Drive's setup (2026-12-29)

Its `robot.json` (90 % share, spin caps, finish settings), motor gains, 200 Hz loop, own modules, wheel forces and Myelin's
ramps; the simulator on 1 ms ticks. 24 new random paths x 3 seeds (2 off the normal floor), and 60 on-the-fly drives whose
goal jumps 0.5 m. Against the default 0.05 s, as each path's mean change; the miss is 0.3 s after the follower says done.
The scripts were not kept.

| | 0.05 s | 0.04 s | 0.03 s | 0.02 s |
|---|---|---|---|---|
| Paths, odometry: time | 125.7 s | -1.8 % | -3.8 % (1.3 either way) | -2.2 % |
| Paths, odometry: miss at the end | 8.1 cm | -0.3 | -0.7 (0.1) | -2.0 |
| Paths, perfect pose: time | 128.5 s | -2.7 % | -4.6 % (1.6) | -2.9 % |
| Paths, perfect pose: miss at the end | 0.97 cm | 0.0 | -0.2 (0.1) | -0.4 |
| Goal jumps, odometry: time | 171.5 s | -0.8 % | -1.3 % (0.6) | -2.1 % |
| Goal jumps, odometry: miss at the end | 11.9 cm | -0.5 | -1.2 (0.2) | -0.9 (1.6) |
| Grip 1.2, told 1.2, perfect pose: time | 86.8 s | -2.6 % | -0.4 % (3.3) | |
| Grip 1.2, told 1.5, perfect pose: time | 85.4 s | 0.0 % | +6.8 % (5.2) | +15.5 % |
| Half the drive kP, 10 ms later, perfect pose: time | 84.1 s | -1.6 % | -1.3 % (1.6) | +7.0 % |

- **0.03 s is quicker and closer on the normal floor**, and wheel odometry ends closer in every case run.
- **Its cost is on a slick floor**: it still comes within 5 cm 0.05 s sooner, but takes up to 0.45 s longer to settle.
- 0.02 s is too short for a slow drivetrain or a slick floor.

**How much room each leaves** (the same 24 paths x 2 seeds, perfect pose, time against 0.05 s). "Slowdowns only" was tried in
a copy of the library: it reads 0.03 s ahead, and 0.05 s where the plan is slower there.

| | 0.04 s | 0.03 s | Slowdowns only |
|---|---|---|---|
| As planned | -2.6 % (1.0 either way) | -4.6 % (1.6) | -0.3 % (0.7) |
| Commands 20 ms later | -1.0 % (0.3) | +4.1 % (3.0) | +1.2 % (0.2) |
| Commands 40 ms later | +10.4 % (2.5) | +17.9 % (4.1) | +2.3 % (0.6) |
| Grip 1.2, told 1.5 | 0.0 % (2.4) | +6.8 % (5.2) | +0.5 % (1.2) |
| Shoved | +0.5 % (1.4) | +0.2 % (3.1) | +0.3 % (1.4) |

- **Keep 0.05 s until the robot's delay is measured.** Shorter gains 3 to 5 % if the robot is as quick as the simulated one
  and loses 10 to 18 % if it is 40 ms later.
- **Reading 0.05 s only for slowdowns keeps the room but not the time**: the time is in braking later. It does pass
  waypoints closer (worst 5.5 cm against 7.7, as planned). Not in the library.

## Against the newest Choreo and PathPlanner (2026-12-27)

Ours at 2027.0.0-beta-2, Choreo v2027.0.0-alpha-3 (its newest release; `main` at 58c11b35a plans the same times to
1 ms) and PathPlannerLib from `new-path` at 85cf6930 (no 2027 release yet). PathPlanner now has a robot library, so
the bench runs it: `bench/pathplanner/PPServer.java` calls its own `Motion.tick()`, nothing is ported. Simulation only.

```
python bench/pathplanner/build.py <pathplanner checkout>
python bench/matched.py make --cli choreo-cli.exe --share 0.8 --choreo-dir bench/choreo/matched80
python bench/matched.py optimise --procs 5
python bench/matched.py plans
python bench/matched.py run --procs 14 --poses truth,odom --courses both --methods ours_opt,ours_opt_ff,ours,ours_ff,ours_def,choreo_best,choreo_hold,choreo,pp_lib,pp_shipped,pp_path2
python bench/h2h.py run --limits robot --procs 12 --out bench/out/otf_robot.jsonl
```

**What was made equal.** One robot, 11.84 m/s² and 4.5 m/s. The rivals' gains and planning share were tuned on these
courses (2 seeds; best total with every run finished and every waypoint passed within 10 cm) and both got a final
hold; ours runs the library's defaults. Choreo does best planned at 80 % of the limit in place of 95 % (at 95 % it
slips 31 cm wide on the figure eight), PathPlanner at 90 %. Ours' spin acceleration cap is lifted, as Choreo has none.
Choreo and PathPlanner send wheel forces; ours is given with and without.

**Planned time**, ten courses, all at 95 %: Choreo 21.41 s, ours optimised 21.70 s, ours as drawn 22.20 s. Ours
optimised is within 0.2 % on six courses. Choreo's lead is turning: 7 % on the spin while driving and 3 % on the long
auto, where it picks the heading between waypoints and ours follows a fixed blend. With the turns taken out, ours
plans the long auto in 3.13 s against Choreo's 3.19 s.

**Driven**, 10 courses x 10 seeds, perfect pose:

| Method | Finished (of 100) | Settled, total s | Within 5 cm, total s | End error, cm: mean (worst) | Worst waypoint miss, cm | Wheel slip, wheel-s | Odometry only: end error, cm |
|---|---|---|---|---|---|---|---|
| Ours, optimised | 100 | 23.61 | **21.05** | 0.17 (1.49) | 6.2 | 35.0 | 6.9 |
| Ours, optimised + wheel forces | 100 | **23.55** | 21.64 | **0.09 (0.18)** | 6.2 | **33.0** | 5.9 |
| Ours, as drawn | 100 | 24.05 | 21.58 | 0.22 (1.21) | 6.3 | 34.9 | 6.1 |
| Ours, optimised, robot file's defaults (90 %, spin cap) | 100 | 23.90 | 21.57 | 0.18 (1.20) | 5.7 | 33.5 | 6.4 |
| Choreo, tuned (80 %, kP 14 / 10, hold) | 100 | 24.27 | 21.26 | 0.23 (0.40) | 6.3 | 44.9 | 7.4 |
| Choreo, documented gains + hold (95 %) | 100 | 25.83 | 21.07 | 0.27 (0.89) | 31.8 | 58.4 | 12.4 |
| Choreo as shipped (95 %) | 0 | never | | 19.4 | 31.8 | 50.4 | 13.6 |
| PathPlannerLib, tuned (90 %, kP 13, hold) | 100 | 26.42 | 22.55 | 0.37 (0.96) | 9.0 | 51.2 | 8.4 |
| PathPlannerLib as shipped | 0 | never | | 3.93 (10.1) | 33.9 | 49.2 | 9.5 |

"As shipped" both end their command with the robot still moving, so they never meet the finish rule.

**The read-ahead decides who is first.** Our follower reads its plan 0.05 s ahead to cover the drivetrain's lag;
ChoreoLib's documented controller reads its trajectory at the current time. Given a read-ahead for its velocities and
forces (`choreo_lead`: planned at 95 %, kP 10 / 7.5, the hold, 0.07 s), Choreo beats our defaults. Tuned the same way, ours is level with
it (0.5 % ahead). ChoreoLib has no option for this, so a team would write it. Same courses, 10 seeds:

| Method | Finished | Settled, total s | Within 5 cm, s | End error, cm: mean (worst) | Slip, wheel-s | Odometry only, cm | Shoved, s | Slippery, s |
|---|---|---|---|---|---|---|---|---|
| Ours, optimised, defaults (0.05 s) | 100 | 23.61 | 21.05 | **0.17** (1.49) | 35.0 | 6.9 | 2.99 | 3.18 |
| Ours, optimised, 0.07 s | 100 | **22.67** | 21.29 | 0.52 (**0.97**) | **33.6** | **6.5** | 2.78 | **2.86** |
| Choreo, 0.07 s | 100 | 22.79 | **20.85** | 0.30 (1.76) | 37.6 | 11.1 | **2.43** | 3.35 |

Ours by read-ahead (4 seeds, total s):

| Read-ahead, s | 0.04 | 0.05 | 0.06 | 0.07 | 0.08 |
|---|---|---|---|---|---|
| Velocities only | 24.18 | 23.63 | 23.30 | **22.67** | 22.81 |
| With wheel forces | **23.26** | 23.57 | 23.90 | 24.56 | 24.95 |

The forces do part of the read-ahead's job, so with them less is better. The default is unchanged (TODO.md).

| Settled, s | Ours, optimised | Choreo, tuned | PathPlannerLib, tuned |
|---|---|---|---|
| Straight 3 m | 1.27 | **1.24** | 1.32 |
| S-curve | 1.84 | **1.81** | 2.14 |
| Hairpin | **2.39** | 2.47 | 2.64 |
| Slalom | **2.32** | 2.39 | 2.77 |
| Long auto | **3.49** | 3.60 | 3.88 |
| Figure eight | **3.35** | 3.66 | 3.91 |
| Wall hug | **2.61** | 2.63 | 2.76 |
| Spin while driving | **2.07** | 2.25 | 2.32 |
| Fast long | 2.40 | **2.38** | 2.51 |
| Heavy robot | 1.86 | **1.84** | 2.16 |
| S-curve, shoved | 2.99 | 3.06 | **2.39** |
| S-curve, slippery floor | **3.18** | 4.43 | 3.44 |

**On the fly**, 6 fields x 40 pairs at the robot's limits. Choreo has no planner on the robot. PathPlanner ran on two
navgrids: 0.60 m from obstacles in 10 cm cells (finishes the most), and 0.70 m in 20 cm cells (the careful one).
Success: finished, touched nothing, and within 2 cm (perfect pose) or 10 cm (odometry). Each cell: success / touched something / no route.

| Case | Ours | Ours + wheel forces | PathPlannerLib, 0.60 m | PathPlannerLib, 0.70 m |
|---|---|---|---|---|
| At rest, perfect pose (240) | **240 / 0 / 0** | **240 / 0 / 0** | 195 / 45 / 0 | 200 / 6 / 34 |
| At rest, wheel odometry (240) | **185 / 9 / 0** | **185 / 4 / 0** | 143 / 43 / 0 | 133 / 5 / 34 |
| Already moving, odometry (72) | 55 / 9 / 0 | **60 / 5 / 0** | 42 / 21 / 0 | 41 / 13 / 9 |
| Goal jumps, perfect pose (72) | **72 / 0 / 0** | **72 / 0 / 0** | 62 / 10 / 0 | 58 / 5 / 9 |
| Goal jumps, odometry (72) | **62 / 3 / 0** | 60 / 2 / 0 | 44 / 13 / 0 | 46 / 1 / 9 |

- **Time**, on pairs both did cleanly, perfect pose: ours is 5.5 % quicker than the 0.60 m grid (195 pairs) and 11 %
  than the 0.70 m one (200). With odometry they are level (0.3 % slower, 3.8 % quicker).
- **Planning**: ours 0.8 ms, PathPlanner's 0.1 ms, medians on this PC. Both are far under a 20 ms loop.
- **PathPlanner's touches** come from leaving its route, not from the route, which keeps the distance asked for. Its
  setpoint limiter works in the robot's frame, so a turning robot spends grip just to keep going straight and swings
  wide. Slower turns didn't help. It has no acceleration setting: held to the old 6 m/s² by giving it less grip, it
  touched something in 19 of 48 runs, against 5 of 48 at the robot's limits, so that comparison was dropped.
- **This found a stall in ours, now fixed** (the wheel-force rows are with the fix): see the next section.

Until this run `matched.py optimise` planned for a robot 10 % slower than the race's: the robot file it wrote had no
wheel-speed cap, and the editor gives such a file 90 % of top speed. Ours optimised in the older table below has that.

## Turning: a grip rule for four wheels, and a steady turn (2026-12-27)

Two changes to the planner. The grip rule was `F + T <= A` (drive push plus spin push, as if every wheel were the worst
one); it is now what four wheels can give together (`rust/src/profile.rs`). And a path that starts and ends stopped turns
at a steady rate in place of a blend that starts and stops. The follower's limiter uses the new rule, and the wheel forces
share the spin push by weight too. A driver's limiter has not changed.

32 random courses (seed 7: 8 straight with a turn, 12 curved without, 12 curved with), planned at 95 % of the limit. The
scripts were not kept.

| planned, total s | Choreo | before | now |
|---|---|---|---|
| straight with a turn (8) | 10.56 | 11.25 | 10.82 |
| curved with a turn (12) | 24.80 | 25.93 | 25.37 |
| no turn (12) | 22.89 | 22.92 | 22.92 |

The 20 with a turn, driven (3 seeds, perfect pose, total s to settle; in brackets, to come within 5 cm):

| | before | now |
|---|---|---|
| ours, the defaults | 41.07 (36.07) | 40.80 (35.16) |
| ours, sending wheel forces | 40.92 (37.09) | 39.93 (36.09) |
| ours, read 0.07 s ahead | 39.03 (36.62) | 38.29 (35.79) |
| Choreo, read 0.07 s ahead | 40.35 (33.92) | |
| Choreo, its gains tuned on these courses (2 seeds) | 38.88 | |

What looked like costs, checked again (2026-12-28; the robot's own modules, 200 Hz, wheel forces and Myelin's ramps sent):

- **Odometry and sliding are the same as before**: 160 matched runs, +0.2 cm (95 %: 0.24 either way) and +0.2 cm a wheel (0.33
  either way). Every one of the 20 courses is quicker.
- **On the fly, odometry does end a little further off**, as the wheels work nearer their grip. 240 drives from rest with wheel
  forces: +0.6 cm (95 %: 0.17 either way; median 4.9 -> 5.8 cm) at 50 Hz with no ramps and a 95 % share, 624.4 -> 616.4 s. As
  Precision-Drive drives them (200 Hz, ramps, 90 %, 4 m/s and 9 m/s²): +0.13 cm (0.09 either way), 651.7 -> 646.0 s.
- **The same with a goal that jumps** (2026-12-29; odometry only, no wheel forces, 240 drives): +0.55 cm (95 %: 0.20 either
  way), 647.5 -> 636.4 s, clean runs 184 -> 178. Of the comparison's 72 drives 5 went from under the 10 cm limit to 10.3 to
  10.8 cm (62 -> 57). With a perfect pose the end is as close as before and 2 of 240 touch something, against 1.
- **The spin while driving without wheel forces** (5 seeds) is the read-ahead: at the default 0.05 s it went from 2.13 to
  2.24 s, at 0.07 s from 2.08 to 2.00. With the forces, 2.14 -> 2.07 s at 0.05.
- **A wrong friction number.** The plan uses more of the grip it is told of, so telling it 1.5 on a 1.2 floor slides each wheel
  36 cm, against 25 before. Told 1.2 it is 23 against 17, and 0.85 s sooner. Measure the friction.

The ten courses of the page: 23.60 -> 23.77 s with the defaults, all of it that one course; 23.74 -> 23.47 s with wheel
forces. On the fly, 72 drives from rest: 182.2 -> 180.4 s.

**What each module is asked for**, every 20 ms, on four of the courses: the largest step in a module's velocity is
0.37 m/s (0.33 before; Choreo's requests, 1.54), and the top speed asked is the motors' own.

**Motion Magic on the drive motors** (an onboard ramp between requests), the same 20 courses at the default 90 % share, 2
seeds, wheel forces sent, the ramp's own feed-forward off. The robot code runs its own modules, as Precision-Drive-2027
does (`own_modules`), with the simulator on 1 ms ticks. "Myelin's" is `follow/WheelRamps.java`: each wheel reaches this
request as the next one comes. Total s to settle, and in brackets how far odometry ends off, cm:

| | loop | before, ramp at the grip limit | now, no ramp | now, ramp at the grip limit | now, Myelin's |
|---|---|---|---|---|---|
| grip 1.5 | 50 Hz | 40.89 (3.4) | 40.16 (4.7) | 39.82 (3.5) | 39.21 (3.3) |
| grip 1.5 | 200 Hz | 41.10 (3.3) | 40.17 (3.8) | 40.14 (3.6) | 40.01 (3.6) |
| grip 1.2 | 50 Hz | 42.13 (14.3) | 42.17 (19.8) | 41.85 (18.1) | 41.93 (16.6) |
| grip 1.2 | 200 Hz | 42.04 (14.7) | 41.91 (19.3) | 41.85 (18.9) | 41.73 (18.6) |

- **At 50 Hz Myelin's ramps are worth 1.5 %, at 200 Hz 0.3 %**: a request every 5 ms is already a small step.
- The grip 1.2 rows plan for 1.5: a wrong friction number, not a cost of the change (above).
- With the centre of mass 5 cm higher (50 Hz, 4 seeds, 4 ms ticks): 41.33 -> 39.74 s.
- Taking two loops over each change in place of one: 39.05 -> 41.92 s at a 95 % share.
- A module that scales its speed by the steering error changes it by more than Myelin knows. So no ramp is
  under a quarter of the grip limit, which costs no time.
- **The read-ahead at 200 Hz**, 2 seeds, the robot file told the floor's real friction. In brackets, odometry, cm:

  | | 0.01 s | 0.02 | 0.03 | 0.04 | 0.05 (default) |
  |---|---|---|---|---|---|
  | grip 1.5 | 37.89 (2.6) | 37.99 (2.6) | 38.60 (3.1) | 39.43 (3.5) | 40.01 (3.6) |
  | grip 1.2 | | 43.62 | 40.82 | 40.61 | 40.94 (3 seeds) |

  0.03 is 3.5 % sooner than the default at 1.5 and no later at 1.2.

## Braking feed-forward for the speed the robot has (2026-12-27)

With wheel forces on and the goal moved mid-drive, 5 of 72 runs stood about 8 cm short for 2 to 6 s. The follower reads
the plan by position, `U(s)`, so what it should feed forward is `dU/dt = U'·ds/dt`. It sent `U'·U`, which is that only
for a robot at the plan's speed. A robot that had stopped still got the full braking, and stood where its velocity
loops' pull `K·u` equalled `m·a`: at a command of 0.235 m/s for the bench robot, and the stalled runs sat at 0.234 to
0.236. The follower now sends the share `(ds/dt) / U` of the braking and of `v²κ`, at most all of it, and the same for
spin. At rest that is nothing, so there is nowhere to stand still. The finish law had the same fault on soft velocity
loops: it braked for the speed commanded, not the robot's.

Same seeds, wheel forces on, before and after. Without wheel forces every number is unchanged.

| | Before | After |
|---|---|---|
| Goal jumps, perfect pose (72): total time, s / slowest against no wheel forces | 210.4 / +6.0 s | 190.0 / +0.5 s |
| At rest, perfect pose (240): total time, s | 629.5 | 624.4 |
| Ten courses, optimised: settled, s / wheel slip, wheel-s | 23.74 / 33.6 | 23.55 / 33.0 |
| Ten courses as drawn, drive kP 3 (3 seeds) | 24.25 | 24.07 |
| the same, kP 1 | 24.56 | 24.09 |
| the same, kP 0 | 25.09 | 24.15 |
| the same, speed readings off by 0.15 m/s and 0.15 rad/s (1 sigma) | 24.25 | 23.94 |

`PathFollowerTest.theFeedForwardNeverHoldsAStoppedRobotStill` starts a stopped robot every 2 cm along four paths on
three drive loops; before the fix 359 of the first three paths' 3,057 never arrived.

## The page: 10 courses, perfect pose (2026-10-23)

| Method | Finished (of 100) | First on | Total time, s | End error, cm | Wheel slip, wheel-s | Odometry only: end error, cm | Shoved / slippery floor: time, s (end error, cm) |
|---|---|---|---|---|---|---|---|
| Ours, optimised | 100 | 5 | 24.32 | 0.08 | 34.6 | 6.7 | 3.13 (0.1) / 2.97 (0.2) |
| Ours, as drawn | 100 | 1 | 24.68 | 0.07 | 34.9 | 6.0 | 2.90 (0.1) / 2.89 (0.2) |
| Choreo + final hold | 100 | 1 | 25.83 | 0.27 | 58.4 | 12.4 | 2.73 (0.0) / 3.51 (0.1) |
| Choreo (ChoreoLib as shipped) | 0 | 0 | never | 19.4 | 50.4 | 13.6 | never (45) / never (84) |
| PathPlanner path2 | 99 | 3 | 27.39 | 1.29 | 28.9 | 5.8 | 2.47 (1.5) / 2.30 (0.4) |
| BLine | 100 | 0 | 37.42 | 0.73 | 21.2 | 5.8 | 3.62 (0.7) / 3.55 (0.7) |

Planned time over the ten courses: Choreo 21.41 s, ours optimised 21.83 s, ours as drawn 22.20 s. path2 wins the
straight, the hairpin and the long fast course; Choreo + hold the spin while driving. Ours brakes as hard as its plan
(the library's default, the traction limit), so shoved or on a slippery floor it recovers more slowly than path2 and
Choreo + hold. The rivals' gains are in `matched.py`.

**An unknown robot.** The planner keeps believing the bench robot while the simulated one changes: centre of mass
0.15, 0.25 or 0.30 m, μ 1.2 or 1.0, +20 or +40 ms latency, velocity gain halved or doubled, 68 kg, slow steering
(10 courses × 6 seeds each). Ours, optimised and as drawn, finished every run on every one, worst end error 0.30 cm.

## After the API rewrite: ours against PathPlanner `new-path` (2026-11-28)

The robot-facing API was rewritten on 2026-11-28 (lib/MIGRATION.md). The bench drives the follower underneath it
(`PathFollower`, through `BenchServer`), which the rewrite did not touch apart from removing the averaged moving
goal. This section is the check that nothing moved, and the comparison Joe asked for.

```
lib/gradlew -p lib jar
python bench/matched.py run --procs 12 --seeds 10 --poses truth,odom --courses both --methods ours,ours_ff,pp_path2 --out bench/out/rewrite_after.json
PATHCORE_JAR=<a jar built from 5420364, before the rewrite> python bench/matched.py run --procs 6 --seeds 10 --poses truth,odom --courses both --methods ours,ours_ff --out bench/out/rewrite_before.json
```

**Before against after.** Ours as drawn and ours with the feed-forward, 12 courses, 10 seeds, both poses: 480
runs. Every stored number is the same to the last digit (6,960 numbers compared; the two wall-clock timings left
out). The rewrite changed no result here, and the table at the top of this file reproduces exactly.

**PathPlanner.** The bench's port is of `mjansen4857/pathplanner`, branch `new-path`, commit `af86ef2b`
(2026-09-09), which was still that branch's head on 2026-11-28 (`git ls-remote`). It is a Python port of the GUI's
Dart follower (`path2_path_follower.dart`), tuned as described in `matched.py`; that branch has no robot-side
library to run. Both plan to the same limits (11.84 m/s², 4.5 m/s) on the same simulated robot. Everything below
is simulation: nothing here has run on a robot.

Ten courses, 10 seeds each, perfect pose:

| | Ours, as drawn | Ours + feed-forward | PathPlanner path2 |
|---|---|---|---|
| Finished (of 100) | 100 | 100 | 99 |
| Total time to settle, s | 24.68 | 24.56 | 27.39 |
| Total time to within 5 cm, s | 21.60 | 22.21 | 25.44 |
| End error, cm: mean (worst run) | 0.07 (0.23) | 0.10 (0.19) | 1.29 (2.41) |
| Off its own path, cm RMS (worst run's peak) | 1.48 (6.6) | 1.53 (6.5) | 1.19 (8.1) |
| Overshoot past the end, cm | 2.79 | 0.00 | 0.15 |
| Wheel slip, wheel-s | 34.9 | 35.2 | 28.9 |

Settle time by course, s (lower is better; the faster of the two in bold):

| Course | Ours, as drawn | path2 |
|---|---|---|
| Straight 3 m | 1.27 | **1.21** |
| S-curve | **1.86** | 2.38 |
| Hairpin | 2.44 | **2.33** |
| Slalom | **2.41** | 3.36 |
| Long auto | **3.53** | 4.79 |
| Figure eight | **3.62** | 3.69 |
| Wall hug | 2.64 | **2.52** (9 of 10 finished) |
| Spin while driving | 2.62 | **2.39** |
| Fast long | 2.40 | **2.35** |
| Heavy robot | **1.89** | 2.37 |

The S-curve with the robot disturbed:

| | Ours, as drawn | path2 |
|---|---|---|
| Shoved halfway: settle, s (end error, cm) | 2.90 (0.13) | **2.47** (1.51) |
| Shoved: furthest off its path, cm | 59.7 | **29.4** |
| Slippery floor (μ 0.91): settle, s (end error, cm) | 2.89 (0.17) | **2.30** (0.42) |
| Slippery floor: overshoot past the end, cm | 53.7 | **0.07** |

Wheel odometry in place of a perfect pose (the true end error is then mostly odometry drift, the same for
both): end error 6.0 cm ours, 5.6 cm with the feed-forward, 5.8 cm path2; off its own path 3.7 cm RMS ours,
2.5 cm path2. Shoved, with odometry, neither finishes: a shove moves the robot without turning its wheels, and
ours ends 74 cm from the goal, path2 33 cm.

Where each wins:

- **Ours is more accurate at the end**: 0.07 cm against 1.29 cm, and it finished every run. path2's end error
  is close to its 2 cm finish tolerance on most courses.
- **Ours is faster overall** (24.68 s against 27.39 s), by a lot on the S-curve, slalom, long auto and the heavy
  robot. path2 is faster on five courses, by 2 to 9 %: the straight, the hairpin, the wall hug, the spin and the
  fast long course.
- **path2 holds its path a little more tightly** (1.19 against 1.48 cm RMS) and **slips the wheels less** (28.9
  against 34.9 wheel-s).
- **path2 recovers better when disturbed.** Shoved, it is back sooner and strays half as far. On the slippery
  floor ours runs 54 cm past the end before coming back; path2 does not overshoot. Ours brakes as hard as its
  plan, which the floor cannot give.
- **Ours overshoots a stopping end by about 3 cm** without the feed-forward; with it, none.
- With wheel odometry the two are level on end error.

**Time against the plan.** Ours plans 22.20 s over the ten courses (the figure above, 2026-10-23; the planner is
unchanged and its fixtures still match bit for bit). The robot is within 5 cm of the end at 21.60 s and settled
at 24.68 s: about a quarter of a second of settling per course. path2 has no time plan to compare against (it
has no trajectory).

**Compute time.** Ours, measured by the library's own tests on this PC (JDK 25, other work running): one
follower step 3.0 µs warm (worst 308 µs in 6,980 steps), `start()` 7 µs, a path build 0.24 ms warm, an
on-the-fly plan 1.2 ms median (1.7 ms at the 95th percentile). **PathPlanner's was not measured.** The bench's
port is Python, so timing it says nothing about PathPlanner; `gen_ms` and `max_step_ms` in the result files are
wall time through Python and a pipe for both. Timing it for real needs its Java: the branches in Joe's fork that
carry path2 into PathPlannerLib (`new-path-2027`, `new-path-2027-commands-v3`, `path2-2027-1`, all later than
`new-path`), built, with a harness that steps `FollowDynamicPath`'s controller. Not done.

Not rerun: ours optimised, Choreo and BLine (unchanged code, and Choreo needs its CLI), and the on-the-fly
head to head (`bench/h2h.py`), whose PathPlanner side is the 2027 branch's AD*, not `new-path`.

## Loop rate and acceleration feed-forward (2026-11-25)

Ours as drawn on the 12 courses above (the ten plus shoved and slippery), 6 seeds, the follower otherwise at its
defaults. "250 Hz" runs the robot loop at the odometry rate (`LP.main_period = 0.004`); "feed-forward" sends
`PathFollower.commandedAcceleration()` to the wheels as force (`OursV2(ff=True)`), worked out by the library's own
`WheelForces`, the class the follow commands use (`withWheelForces`):
`python bench/matched.py run --seeds 6 --methods ours,ours_ff --poses truth,odom --courses both --out out/ff.json`.

The plant adds the force as volts on a voltage velocity loop. A torque-current drive loop has not been simulated.

**Where the acceleration comes from (2026-11-26, later the same day; the tables below this paragraph are from
before it).** The feed-forward was first the step the limiter had just taken: one command minus the last. The
commands follow the measured pose (the correction across the path, and the last centimetres' ease-in), so that
difference carries the pose's noise: standing on its goal with a pose wobbling by 4 mm, the robot was asked for
up to 12 m/s². In the CTRE simulator it twitched on its goal and a drive-to-pose took 7 s to finish. It is now
the plan's own acceleration (`PathFollower.commandedAcceleration`), which asks for under 2 m/s² in the same
test. The same change stops a launch being fed at 100 % of the limit while the command catches up with the
plan's lead. With it, on the six courses of "How hard to plan" below (4 seeds, perfect pose; total time, s /
wheel slip, wheel-s / overshoot summed, cm):

| Planned at | Velocity only | With the feed-forward |
|---|---|---|
| 6 m/s² | 15.02 / 14.0 / 22.7 | 15.06 / 9.7 / 15.4 |
| 9 m/s² | 14.20 / 17.7 / 25.9 | 14.22 / 13.4 / 15.2 |
| 11.2 m/s² | 13.95 / 17.0 / 30.9 | 14.04 / 16.5 / 14.1 |

It no longer makes a path faster: the earlier 1 to 4 % came from feeding the launch's catch-up at the full limit.
What it buys is grip: a quarter to a third less wheel slip and no overshoot at the same time, so planning at 9
with it (14.22 s, 13.4) beats planning at 6 without it (15.02 s, 14.0) on both. On the 12 courses at the
tipping limit it is 31.46 s against 31.83 s with the same slip (51.8 against 52.2).

**How the push is shared between the wheels (2026-11-26).** The first version gave every wheel a quarter of
mass x acceleration. A robot speeding up leans back: at 6 m/s² this one's front wheels carry half their share of
the weight, and a quarter of the push is more than their grip. They spun, and the feed-forward kept pushing a
spinning wheel where the velocity loop alone backs off. `WheelForces` now gives each wheel the share of the push
that it carries of the weight (from the robot file's centre of mass height), so every wheel uses the same fraction
of its grip.

On paths planned at 6 m/s² (6 seeds, perfect pose; time, s / overshoot, cm / wheel slip, wheel-s):

| Course | Velocity only | Equal shares | Shared by weight (as shipped) |
|---|---|---|---|
| `tag_align_moving_goal` (time to settle) | 2.00 / 0.9 / 1.12 | 1.95 / 0.0 / 1.44 | 1.96 / 0.0 / 0.34 |
| `three_piece_chain` (time to settle) | 4.76 / 0.8 / 4.25 | 4.73 / 0.0 / 4.75 | 4.74 / 0.0 / 3.11 |
| `intake_drive_through` (time to the piece; miss in place of overshoot) | 1.42 / 0.4 / 1.24 | 1.40 / 0.4 / 1.51 | 1.38 / 0.4 / 0.75 |

Shared by weight keeps the time and slips 27 to 70 % less than sending no feed-forward at all.

On the 12 courses planned to 95 % of the tipping limit (11.84 m/s²):

| | Total time, s (perfect pose) | Cross-track rms, cm | Wheel slip, wheel-s | Odometry only: time, s / end error, cm |
|---|---|---|---|---|
| 50 Hz, velocity only | 31.83 | 4.06 | 52.2 | 28.98 / 12.1 |
| 50 Hz + feed-forward, equal shares | 30.59 | 4.10 | 52.2 | 29.20 / 13.9 |
| 50 Hz + feed-forward, shared by weight (as shipped) | 31.40 | 4.14 | 52.4 | 29.34 / 12.1 |
| 250 Hz, velocity only | 30.86 | 4.45 | 49.2 | 28.66 / 12.2 |
| 250 Hz + feed-forward, equal shares (not run again) | 29.70 | 4.47 | 48.9 | 28.89 / 13.4 |

Here the wheel slip is the same whatever is sent, and sharing by weight gives back most of the time (1.4 % faster
than velocity only, against 4 %). What the traces show (a straight, wheel by wheel):

- **The slip at the limit isn't the feed-forward's.** At 11.84 m/s² the wheels the robot leans off carry 7 N each
  (of 147 at rest). The drive motors' velocity loops push every wheel by the same speed error, so those wheels are
  asked for 50 to 150 N and slide, with or without feed-forward. Only a plan with more margin from tipping, or a
  drivetrain that shares its own correction by weight, would stop it.
- **The follower launches at 100 % of the limit, not the plan's 95 %.** The limiter's budget is the whole
  grip-or-tipping limit (so feedback has room), and the first commands use all of it to catch up with the plan's
  50 ms lead. With velocity only, the wheels' lag softens that. With feed-forward the robot really does it: 12.5
  m/s² for the first quarter second, the loaded wheels sliding the whole time.
- **Equal shares were faster at the finish because the robot lagged into it.** It ran 0.3 m/s behind its command
  and braked at 10 m/s² almost to the goal; sharing by weight it follows the command, and so the ease-in, and
  creeps the last 5 cm. A steeper ease-in (`easeInPerSecond` 24 for 12) gives a third of that back (29.14 s against
  29.45 s over 11 of the courses, 3 seeds) for 3 % more slip. The rest is not explained.

**A softer drive velocity loop.** The velocity loop pushes every wheel by the same speed error, so its share is
equal whatever the feed-forward's is. With the feed-forward doing the work, the loop's gain can come down (the
plant's `drive_kp`, 3 V per m/s; 3 seeds on 11 of the limit courses, 4 on the three 6 m/s² ones; total time, s /
wheel slip, wheel-s):

| | At the tipping limit | At 6 m/s² |
|---|---|---|
| Velocity only, gain 3 | 29.81 / 49.2 | 8.40 / 6.60 |
| Velocity only, gain 1 | 31.52 / 50.7 | 8.60 / 6.62 |
| Feed-forward, gain 3 | 29.45 / 49.4 | 8.32 / 4.19 |
| Feed-forward, gain 1 | 29.21 / 48.2 | 8.26 / 4.00 |
| Feed-forward, gain 0.3 | 29.01 / 47.7 | 8.24 / 3.94 |
| Feed-forward, gain 0 | 28.89 / 47.5 | 8.22 / 3.89 |

With the feed-forward, a softer loop is faster and slips less on both sets (3 % faster at the limit with gain 0,
where gain 3 gave 1.2 %); without it, a softer loop is only slower. The plant's back-EMF still acts as a velocity
gain of 2.6 V per m/s at gain 0, so this is not "no feedback". On the robot this is the drive motors' kP.

**How hard to plan** (2026-11-26). One limit for speeding up and slowing down, from the old DriveToPose's 6 m/s²
up to the robot's traction limit (11.2), with the feed-forward sent. Six courses at 4 m/s (`straight_3m`,
`s_curve`, `hairpin`, `tag_align_moving_goal`, `three_piece_chain`, `intake_drive_through`), 4 seeds; totals:

| Limit, m/s² | Time, s (perfect pose) | Wheel slip, wheel-s | Wheel odometry off at the end, cm (sum) | Odometry only: time, s |
|---|---|---|---|---|
| 6 | 14.84 | 9.1 | 29.0 | 14.66 |
| 7 | 14.47 | 10.7 | 29.5 | 14.28 |
| 8 | 14.18 | 12.4 | 28.4 | 14.02 |
| 9 | 14.00 | 14.3 | 29.6 | 13.86 |
| 10 | 13.93 | 15.9 | 33.8 | 13.76 |
| 11.2 | 13.86 | 16.8 | 36.1 | 13.70 |

6 to 9 is 5.7 % faster with the odometry no further off. 9 to 11.2 is 1 % more (the 4 m/s cap and the motors
take over) and the odometry drifts 22 % further. No run overshot at any limit. Precision-Drive's `robot.json`
sets 9 (`onTheFlyMaxMetersPerSecondSquared`); the library's default with no key stays 6.

**Game pieces: the newest photo, or a filter** (2026-11-26; `PieceFilterTest.theFilterAgainstTheNewestPhoto`
prints this, so it is re-run with every build). The intake assist at full stick (3 m/s) toward pieces seen by a
simulated camera with Precision-Drive's geometry: angles good to 0.3°, a photo every 33 ms that is 40 ms old, a
fifth of detections missing and a false one in 1 photo of 20 unless said. 300 runs each; mean miss, cm / worst
miss, cm / the nudge's jitter, m/s² rms / changes of piece per run:

| Case | Newest photo as it comes, plain choice | `PieceFilter`, sticky choice |
|---|---|---|
| One piece, 25 cm to the side | 0.2 / 8.4 / 7.0 / 0.9 | 0.1 / 1.2 / 5.6 / 0 |
| One piece, clean camera | 0.1 / 0.3 / 6.9 / 0.5 | 0.1 / 0.3 / 5.6 / 0 |
| One piece, half the detections missing | 0.9 / 43.8 / 7.1 / 1.4 | 0.2 / 4.8 / 5.6 / 0 |
| One piece, a false detection in 1 photo of 4 | 0.7 / 21.3 / 7.9 / 3.1 | 0.2 / 4.5 / 5.7 / 0 |
| Two pieces about equally in line | 0.5 / 22.8 / 8.6 / 5.5 | 0.1 / 2.0 / 5.9 / 0 |
| Two pieces, at 1.5 m/s | 0.2 / 7.0 / 7.7 / 10.7 | 0.1 / 0.4 / 3.4 / 0 |
| One piece well off to the side (0.9 m at 2.6 m) | 1.2 / 89.5 / 7.4 / 1.4 | 2.6 / 95.1 / 6.7 / 0 |

The average miss is the same either way: a camera's error shrinks with the square of the distance, so the last
few photos before the piece are good whatever came before. The filter is for the bad runs: a piece lost for a
few photos, a false detection, two pieces the choice swaps between. The worst miss falls from 20 to 45 cm to
under 5 cm, the piece being chased never changes, and the nudge is a fifth to a half smoother. The last row is
the assist's own reach, not the tracking: the piece leaves the 30° the assist will help within before the
capped nudge gets there, 2 % of the time with either.

**The nudge: aim at the piece** (2026-11-27, Joe's choice; the table above was run with the first nudge). The
first nudge got the intake onto the piece's line as fast as the grip allowed and then drove straight: for a
piece 25 cm to the side seen 2.2 m out at 3 m/s, a 25° swerve of the travel, lined up 1.2 m early. Now it keeps
the driver's speed and turns their direction to point at the piece: sideways speed = `EAGERNESS` x side ÷ ahead
x the driver's speed (`PieceAssist.nudge`). The same experiment, filtered, one piece 25 cm to the side at 3 m/s
(`PieceFilterTest.aMisSetCameraAndTheEagerness` prints it):

| Eagerness | Mean miss, cm | Worst miss, cm | Taken within 5 cm | Most the travel is turned |
|---|---|---|---|---|
| 1 (lined up only on arrival) | 0.2 | 4.3 | 100 % | 6.6° |
| 1.5 (as shipped) | 0.2 | 0.6 | 100 % | 9.1° |
| 2 | 0.2 | 0.7 | 100 % | 11.9° |
| 3 | 0.3 | 1.4 | 100 % | 17.2° |

Across the seven cases of the table above it takes the piece as often as the first nudge did (100 % in every
case but the piece well off to the side, 98 % as before) and the sideways jitter is halved (2.7 to 2.9 m/s² rms
for 5.6 to 5.9).

**Is the piece's place steady enough?** A camera set up wrong, so every photo is off the same way (same case,
eagerness 1.5):

| Camera | Mean miss, cm | Worst miss, cm | Taken within 5 cm |
|---|---|---|---|
| as the robot code believes | 0.2 | 0.6 | 100 % |
| tilted 1° more / less | 0.1 / 0.2 | 0.6 / 2.6 | 100 % |
| tilted 2° more / less | 0.2 / 0.3 | 2.7 / 4.5 | 100 % |
| turned 1° to one side | 0.7 | 1.3 | 100 % |
| turned 2° to one side | 1.4 | 2.1 | 100 % |

A tilt error is a range error (2° is half a metre at 2.5 m), and the nudge barely needs the range: side ÷ ahead
is the piece's direction, which the camera is sure of. A camera turned to one side is a real sideways error, so
it shows: about 0.7 cm per degree. Measure the camera's yaw with more care than its tilt.

**Teleop** (a scratch run, not a bench course: 20 s of full-stick direction changes through the Python port of
AccelerationLimiter, 6 seeds; wheel slip, wheel-s / wheel odometry off at the end, cm / mean speed error, m/s):

| Limiter's traction limit | Velocity only | + equal shares | + shared by weight |
|---|---|---|---|
| 11.2 m/s² (the robot's) | 23.7 / 10.0 / 0.28 | 24.9 / 11.4 / 0.22 | 23.0 / 7.1 / 0.19 |
| 8 m/s² | 17.8 / 3.2 / 0.22 | 19.4 / 3.5 / 0.16 | 12.6 / 3.1 / 0.15 |
| 6 m/s² | 8.6 / 2.5 / 0.17 | 10.2 / 2.3 / 0.12 | 3.6 / 2.7 / 0.12 |

Tried and no help: capping or scaling the feed-forward (0.8 x, or at the plan's 6 m/s²), averaging it over two
loops, letting the lean follow the command late (20 to 200 ms), `latencySeconds` 0.02 to 0.04 (slower and more
slip at the limit), and blends of the two shares (a straight trade of one set's time for the other's slip).

**A noisy goal.** `tag_align_moving_goal` with the goal estimate re-sent every loop with gaussian noise, as a camera
gives it (6 seeds, perfect pose; time to settle on the true goal, 2.00 s with no noise):

| Noise (1 sigma) | As given (`bindGoal(goal)`) | Averaged (`bindGoal(goal, 0.5)`, `OursV2(goal_smoothing=0.5)`) |
|---|---|---|
| 1 cm | 4.09 s (5 of 6) | 2.00 s (6 of 6) |
| 2 cm | never (0 of 6) | 2.02 s (6 of 6) |
| 4 cm | never (0 of 6) | 2.18 s (6 of 6) |

`intake_drive_through` at 4 cm of noise: the piece is passed 0.7 cm off averaged, 3.1 cm as given.

## The finish: what a stop costs (2026-12-23)

A path that stops at its end takes longer than its plan, because the next command waits until the follower says it
is finished. `bench/finish.py` measures that wait (`lost`: finished minus the plan's time) for 12 paths (the ten
above, a 1 m straight and a 2 m move with a 60° turn) planned at 6, 9 and 11.84 m/s². Perfect pose; errors are the
true robot's. "Quicker rule" is `settledMetersPerSecond` 0.2 for 0.05 and `settleSeconds` 0.04 for 0.1. "Worst after"
is the furthest from the end in the second after it said it was finished.

```
python bench/finish.py sweep | stop | check | robots | noise | disturbed
```

360 runs each (10 seeds; the settings were picked on another seed; the plans average 2.16 s):

| | Lost, ms | Past the end, cm: mean (worst) | Worst after, cm / ° | Off its path, cm: mean of the peaks | Wheel slip, wheel-s |
|---|---|---|---|---|---|
| As shipped, velocity only | 202 | 1.6 (4.7) | 1.49 / 0.70 | 2.6 | 2.79 |
| + quicker rule | 60 | 1.6 (4.7) | 1.95 / 0.77 | 2.6 | 2.79 |
| Look-ahead 70 ms | 150 | 0.3 (1.7) | 1.50 / 0.52 | 4.5 | 2.73 |
| Feed-forward | 246 | 0.0 (0.0) | 0.18 / 0.74 | 2.7 | 2.41 |
| **Feed-forward + quicker rule** | **79** | **0.0 (0.0)** | **0.76 / 0.82** | 2.7 | 2.41 |
| Feed-forward + quicker rule, look-ahead 40 ms | 56 | 0.0 (0.0) | 0.73 / 0.73 | 1.9 | 2.42 |
| Feed-forward + quicker rule, look-ahead 30 ms | 37 | 0.0 (0.7) | 0.74 / 0.76 | 1.9 | 2.51 |

Lost, ms, on robots the planner has wrong (planned at 9 m/s², 4 seeds), and disturbed (all three limits, 10 seeds):

| | As shipped | + quicker rule | FF + quicker rule | the same, 40 ms | the same, 30 ms |
|---|---|---|---|---|---|
| +20 ms of delay | 361 | 256 | 73 | 60 | 166 |
| +40 ms of delay | 695 | 563 | 234 | 296 | 371 |
| Softer drive loop (half the gain) | 313 | 180 | 91 | 62 | 45 |
| Stiffer drive loop (twice the gain) | 134 | 38 | 77 | 57 | 43 |
| Centre of mass 0.25 m | 265 | 155 | 105 | 70 | 48 |
| μ 1.0 | 591 | 492 | 402 | 535 | 687 |
| 68 kg | 255 | 87 | 83 | 61 | 46 |
| Pose jitter, 4 mm and 0.2° (as planned) | 301 | 75 | 79 | 62 | 40 |
| S-curve, shoved | 895 | 818 | 645 | 783 | 923 |
| S-curve, slippery floor | 891 | 790 | 746 | 936 | 1142 |

- **The feed-forward alone makes the finish later**, not earlier: with nothing to overshoot, the robot eases the last
  centimetre in and waits longer to be under 5 cm/s. What it buys is a stop that can be trusted early.
- **The rule is most of the wait.** With the feed-forward, finishing at 0.2 m/s leaves the robot within 0.8 cm. With
  velocity only it can be 2 cm off (2.2 on a robot with less grip or a jittery pose), and still 1.6 cm of overshoot.
- **Leave the look-ahead at 50 ms.** 30 to 40 ms is 20 to 40 ms quicker on the robot as planned, and slower on one
  that answers 40 ms later than planned or has less grip.
- Every run finished. A steeper ease-in (20 for 12) and a steeper heading ease-in (10 for 5) made no useful
  difference with any of these.

Not measured: a real robot, wheel odometry, a camera's jumps, or a torque-current drive loop. Nothing in the library
was changed: all of it is `withWheelForces` and two keys in `robot.json`'s `"follower"` section.

## On the fly at 6 m/s², against the older AD* (before 2026-12-27)

Six fields × 40 pairs, every planner at 4 m/s and 6 m/s². Success = finished, no bumper contact, within 2 cm
(perfect pose) or 10 cm (odometry). Time is the median to settle (perfect pose) or to finish (odometry).

| Case | Ours: success / contact | PathPlanner AD* + hold | BLine fed our route | Ours: median time, plan |
|---|---|---|---|---|
| At rest, perfect pose (240) | **240 / 0** | 223 / 17 | 228 / 10 | 2.89 s, 1.3 ms |
| At rest, wheel odometry (240) | **196 / 3** | 166 / 29 | 152 / 15 | 2.93 s |
| Already moving 1.5-3.5 m/s, odometry (72) | **55 / 9** | 13 / 41 | 36 / 26 | 2.87 s |
| Goal jumps 0.5 m at 1 s, perfect pose (72) | **72 / 0** | 67 / 4 | (no pathfinder) | 2.72 s |
| Goal jumps 0.5 m at 1 s, odometry (72) | **63 / 0** | 49 / 11 | (no pathfinder) | 2.77 s |
| Re-plan forced at 1 s, odometry (72) | 64 / 0 | | | 2.84 s |

PathPlanner's median plan is 30-60 ms (a Python port of AD*, run in one go rather than on a thread); BLine has no
pathfinder of its own. With a perfect pose ours never touches anything; with odometry alone, drift larger than the
margins still lets a few runs touch.

## Sources

| What | Repository, branch, commit | Files ported |
|---|---|---|
| BLine follower | github.com/edanliahovetsky/BLine-Lib, `wpilib-2027`, 44022501faa981e5cbb9ea9492d8ac4bc67acdc5 (2026-10-15, "2027 beta.3") | `following/Follower`, `TranslationProgress`, `RotationProgress`, `TranslationGuidance`, `HolonomicController`, `HolonomicRateLimiter`; `path/PreparedPath`, `Path` (waypoint expansion); README gains |
| BLine, run as it is | BLine-Lib tag `v2027.0.0-beta.3` (the commit above); BLine-Web `bline-2027`, d6d02a1c48c8a2bf2f46dd0028f9d9b0575316b2 (2026-11-11) | none ported: built by `bench/bline/build.py`, `src/core` bundled by `bench/bline/plan.mjs` |
| BLine defaults, curve tool | github.com/edanliahovetsky/BLine-Web, `bline-2027`, 57127fd43ae5d8f650160a68bf37afb2bc0b49c1 | `core/config/projectConfig.ts` (0.45 m handoff, 3 cm / 2 deg tolerances), `core/pathProfile/curveProfile.ts` |
| PathPlanner | github.com/mjansen4857/pathplanner, `2027`, 7fbd7980c5f81874d56a5b64c39fb8d8c3037352 (2026-10-03) | `path/PathPlannerPath`, `trajectory/PathPlannerTrajectory`, `PathPlannerTrajectoryState`, `config/RobotConfig`, `ModuleConfig`, `util/GeometryUtil`, `controllers/PPHolonomicDriveController`, `commands/FollowPathCommand`; Kraken X60 FOC numbers from `lib/trajectory/dc_motor.dart` |
| BLine-Web corner seeding | same BLine-Web commit | `core/constraints/autoVelocityConstraints.ts` (`createAutoVelocitySolveSetup`, `buildCorners`, `seedCapsFromCorners`, `segmentCapsFromSolvedCaps`, `roundConstraintValue`), `core/bend/cornerBend.ts` (read for the fillet geometry) |
| Choreo, ChoreoLib | github.com/SleipnirGroup/Choreo, tag `v2027.0.0-alpha-3`, 3a9e15f022f081c93420c3ccc712fd1809e49d9e (2026-09-11); release binary `Choreo-v2027.0.0-alpha-3-Windows-x86_64-standalone.zip` | `choreo-cli.exe` (run to generate); `choreolib/.../trajectory/Trajectory.java`, `SwerveSample.java`, `auto/AutoTrajectory.java`; `docs/choreolib/getting-started.md` (follower gains); `src-core/src/spec/*.rs` (file formats) |
| PathPlanner pathfinding | same PathPlanner commit | `pathfinding/LocalADStar`, `commands/PathfindingCommand`, `path/PathPlannerPath.waypointsFromPoses`, `path/Waypoint.autoControlPoints`; navgrid rule from `Writerside/topics/gui-Navigation-Grid-Editor.md` |
| PathPlannerLib, run as it is | github.com/mjansen4857/pathplanner, `new-path`, 85cf6930c58b1dade83a60078a79c68d77fe523c (2026-12-27) | none ported: `pathplannerlib/core` built by `bench/pathplanner/build.py` |
| PathPlanner path2 (pre-release) | github.com/mjansen4857/pathplanner, `new-path`, af86ef2b55b502c7929884f08ff2b7214035b9fb (2026-09-09); no PathPlannerLib release ships it yet | `lib/path2/simulation/path2_path_follower.dart` (FollowDynamicPath's controller), `path2_simulator.dart` (the GUI's time), `swerve_setpoint_generator.dart`, `swerve_math.dart`, `lib/path2/waypoint.dart`, `graph.dart` (handoff and end-tolerance defaults); PathPlannerLib `util/swerve/SwerveSetpointGenerator.java` at the 2027 commit above (the robot side, with PathConstraints). Read as data only |
| DriveToPose, AccelerationLimiter | this repo, `bench/reference/DriveToPose.java`, `AccelerationLimiter.java` | `execute`, `isFinished`, `limit` |
| Plant | this repo, `bench/alignsim` (plant, odometry, params, geom) | |
