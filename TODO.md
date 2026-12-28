# To do

Checked item by item on 2026-12-09 against this repository's `master` (0e3c52e, published as 2027.0.0-alpha-5) and
Precision-Drive's `main` (813e1fa, on alpha-5). What was done by then is gone from this file; git history has the
old version (written 2026-11-25 to 11-28) and the reasoning behind each item. Delete each item when it is done,
and this file when it is empty.

## The library, no robot needed

- [ ] **Rust on a Systemcore.** It builds every path and plan, and has not run or been timed there:
      `tools/robot_bench.ps1 <address>`.
- [ ] **A plan that isn't clear is still driven.** Decide what the robot does instead: most are a
      long mechanism in a corner, or a fast start beside something.
- [ ] **How far ahead the follower reads (`latencySeconds`): Joe decides.** 0.07 s in place of the default 0.05 finishes
      the ten bench courses 4 % sooner with velocities only (22.67 s against 23.61) and shoved or slippery 7 and 10 %
      sooner. It ends further off (0.52 cm against 0.17). With wheel forces it is 4 % slower: there 0.04 is best. So the
      best value depends on the forces and on the real drivetrain's lag (RESULTS.md, 2026-12-27); measure that first. At
      200 Hz with the forces 0.04 is 1.5 % sooner, and holds on a slick floor; 0.02 is 5 % sooner and 11 % later there.
- [ ] **Search the heading between waypoints.** Turning steadily leaves Choreo's plans 2.3 % quicker on 20 random turning
      courses; searching 3 to 8 headings along the path would take 0.5 to 1 % off that (RESULTS.md, "Turning").
- [ ] **250 Hz.** The follower uses the real time step, but `PathFollower.NOMINAL_LOOP_SECONDS` (0.02) is still the
      first step's length and the floor of the read-ahead, and the end-to-end `SimDrive` and its tolerances assume
      50 Hz. Run the e2e suite at 250 Hz.
- [ ] **Bench, teleop feed-forward.** RESULTS.md's "Teleop" (the feed-forward cuts wheel slip by a third to a half
      below the limit) ran the Python port of the old `AccelerationLimiter`, not the library's `OutputLimiter`.
      Make it a bench course that runs the library's.
- [ ] **Bench, feed-forward at the tipping limit.** Sharing the push by weight is worth 1.4 % on paths planned to
      95 % of the tipping limit, where equal shares gave 4 % (RESULTS.md, "How the push is shared"). To try:
      `easeInPerSecond` 24 when the feed-forward is sent (a third of the gap); a limiter budget nearer the plan's
      share while it is sent, so a launch isn't driven at 100 % of the limit; and the 250 Hz rows again.
- [ ] **Bench, a goal that really moves** (a rolling piece at 0.5 to 1 m/s). This is the case that would justify
      the state-to-state generator in RESEARCH.md item 3.
- [ ] **Predict the pose over the latency** (RESEARCH.md item 1, second half). Not tried.
- [ ] **`Plan` in the telemetry is a plain list of numbers**, which AdvantageScope doesn't draw.
- [ ] **The on-the-fly limit's default is still 6 m/s²** when a robot file has no
      `onTheFlyMaxMetersPerSecondSquared` (the bench's on-the-fly comparison and the plan fixtures are at 6;
      Precision-Drive sets 9). The editor keeps the key when it saves (checked 2026-12-09, `io.test.ts`), but has
      no field for it, so it can only be set by editing `robot.json`: add it, and `onTheFlyMaxMetersPerSecond`, to
      the editor's robot settings.
- [ ] Not checked: installing the vendordep through the WPILib VS Code "Manage Vendor Libraries" command rather than by
      copying the file.
- [ ] The editor's TypeScript follower (`editor/core/src/follow.ts`) doesn't have `commandedAcceleration`. It never
      had the moving goal, so the sim preview is unaffected; port them only if the editor needs them.

## Moving to the WPILib beta (2027.1-1.0-beta: centre origin, +X towards blue)

The library is on it. Still to do:

- [ ] Move the robot template and Precision-Drive (AdvantageKit's 27.0.0-beta-1 is out):
      delete `.withCornerOrigin(...)`, and the rest of the list in `lib/MIGRATION.md`.
- [ ] Draw paths on red's side in the editor (its own change). The authoring spec
      (`editor/app/e2e-author/author.spec.ts`) and the editor's UI tests already draw at x < 0, red's half.
      Claude's planning changes with it: `DRAWN_FOR` in `editor/app/src/plan/spots.ts`.

## Planning cycles, on the Plan page and with Claude (editor/app/src/plan, editor/mcp)

It finds the fastest cycle, and the fastest route through several points of interest, plays them on the Plan page and in Claude, and saves them.
Game pieces are left out on purpose (Joe, 2026-12-26): only paths between points. Next, in this order:

- [ ] **The 2027 field, before kickoff (2027-01-09).** The spots (`bench/fields/match_2026.json`), the bumps, the trench
      (`cycles.ts`, and its height in `field.ts`) and the 3D floor are 2026's. A quick way to put a new field in, and a practice run of it.
- [ ] Defense that moves. What-ifs (`compare_what_ifs`) park a robot in the way; next is one that drives at yours: how soon it
      can reach each part of a route, and what stopping or going round costs. Then where two robots' routes meet, and timing
      a whole alliance's routes together.
- [ ] **Claude on the web** (Joe, 2026-12-26: a goal, not an extra). It needs Myelin hosted online, as a remote MCP server a
      team adds by link. Each team's plans kept apart (today `~/.myelin/plans` is one person's), and a way to save with no
      folder to write to: download the paths, or GitHub. The viewer and the planner should carry over as they are.
- [ ] **Match logs** (Joe, 2026-12-26, for after the above): read a match's log, split it into cycles, show where the
      time went (driving, picking up, scoring, waiting) against the planned cycle, and say what to improve first.

Smaller things, any time:

- [ ] Gearing: check the tired battery (`TIRED_OHMS` in `editor/app/src/plan/gearing.ts`, WPILib's 0.02 ohm) against a
      match log. It leaves out brownouts and supply current limits. Thrifty Swerve's ratios aren't in `modules.ts`.
- [ ] Measure the bounce on a robot (`SAG_METERS` and `DAMPING` in `editor/app/src/sim/bump.ts`): the bump speeds Claude's
      planning picks rest on them.
- [ ] A team's own robot model in Claude's 3D view: today it is our 2026 robot, or a plain chassis of the right size.
- [ ] In the Claude app's regular chat every conversation shares one server, so the project opened and the robot described
      in one carry into the next. Give the planning tools the folder and the robot themselves.
- [ ] The editor doesn't notice a path Claude saves while it has the project open: saving from the editor then puts its
      own copy back over a replaced one. Watch the folder, and ask.

## For Joe to decide

- [ ] **Myelin's wheel ramps for the sticks too?** Only paths send them (`DriveOutput`): the sticks keep the motors' own.
- [ ] **The plan's new grip rule for the sticks too?** Simulated: 3 cm further and 2° more turned 0.4 s after a full stick
      with a turn, for 0 to 24 % more wheel slip. A straight stick is the same. `OutputLimiter`'s `addUp`.

- [ ] **Slower over a bump, or in a sharp turn?** Optimise doesn't look at either. In the simulated run (2026-12-23):
      over the bump, full speed is quickest, but with a turn near it the robot comes off course by 10 cm (curve) to
      23 cm (turn just after); at 2.5 m/s it is 1 cm, for 0.26 s more. The spring is a guess: from half to four times as
      soft, full speed gave 3 to 25 cm and 2.5 m/s stayed at 1 cm. In a sharp turn, slower than planned never helps with the
      robot file's grip. With 20 % less grip, an optimised turn goes 4 to 9 cm wide; 10 % slower through it is 0.5 cm,
      for 0.04 to 0.08 s at 90 and 120 degrees.
- [ ] **Two kinds of feed-forward.** `DriverAssist.drive` (plain teleop) sends the limiter's whole step, up to
      the limit without its margin. The rail and the piece assist, in Precision-Drive's `AssistDrive` since
      alpha-5, send the plan's part, held to the traction limit with its margin, and so does `driveTowardPiece`
      with no piece in view, where the command is the same as plain `drive`. Whether they should match is a
      driver-feel question.
- [ ] **The piece nudge comes on in one or two loops** (the limiter's rate, 12.8 m/s², though only to about
      0.4 m/s for a piece 25 cm off). Not smoothed: do drivers feel it?
- [ ] **The finish's ease-in default.** The library's is 12 per second, picked on the Python plant, whose velocity
      loop is stiffer. In the CTRE simulator, with Precision-Drive's example drive gains, 12 twitched after
      arriving (up to 0.4 m/s, finishing 0.6 s late); 8 twitched half as much and finished soonest; 6 least but
      arrived later. Precision-Drive sets 8 (`robot.json`, `"follower"`). Reconsider the default once the robot
      shows which is right.
- [ ] **`sim` still ships in the robot's jar** (`FollowerSim`, `SimDrivetrain`). Left in, as proposed.
- [ ] **Two `DriveToPose`s in a row lose about a quarter second at the corner** against the old command: the
      library's finish waits for the robot to be under 5 cm/s for 0.1 s, the old one moved on the moment it was
      inside the tolerance. The legs themselves take the same time. An auto that shouldn't stop at a corner wants
      one path, or a rolling end, not two commands. Fine as it is unless an auto says otherwise.

## On the robot (Precision-Drive)

- [ ] **The wheel forces, in this order:** that they do something with the voltage drive gains (Start flips them,
      logged as `Drivetrain/WheelForcesSent`; compare the drive motors' output); wheel slip and odometry drift
      with them on and off; a lower drive kP with them on (RESULTS.md, "A softer drive velocity loop": 3 % at
      the limit with less slip). Try the softer kP only with the forces on.
- [ ] **Drive output, open:** Phoenix does apply the forces with voltage drive gains in its own simulator
      (27.0.0-beta-1: 50 N a wheel adds 0.46 V, or 18.8 A with torque-current gains); see it on a real motor. Torque current (`kDriveClosedLoopOutput = TorqueCurrentFOC`, drive gains
      retuned in amps, needs Phoenix Pro, never simulated); and CTRE's comment that the forces "should include
      friction", which ours don't, so check the drive kS covers it.
- [ ] **WheelForces' assumptions** (its class comment lists them): module positions measured from the centre of
      mass, a stiff frame, the lean following the command at once, rotor inertia left out. Measure where the
      centre of mass is, front to back and side to side, not only its height.
- [ ] **`DriveToPose` at 9 m/s², both ways** (Joe, 2026-11-26). Check that it still stops on a tag: the old comment
      said braking harder than 6 cost accuracy there. The second leg of "Drive To Pose" (a quarter turn in 1.5 m)
      is 0.13 s behind the old command in the simulator; not looked into.
- [ ] **Tune the finish's ease-in** (8 now; see "For Joe to decide").
- [ ] **The hand-over between paths** (a path that ends still moving leaves its command; one that starts within
      0.1 s carries on from it). 0.1 s is five loops at 50 Hz, a guess. Widen or narrow it once a real auto shows
      what happens between commands.
- [ ] **The rail** (`frc.robot.assist`): never run on a robot, or in the simulator with held buttons, and no bench
      course exercises one, so its wheel slip has never been measured. Set its pull-in with a driver:
      `DriveTuning.RAIL_PULL_IN` is 0.5, a starting point with nothing measured behind it. Also unreviewed by a
      driver: the 0.5 m/s it settles at with the stick released (`RailLaw.SETTLE_METERS_PER_SECOND`), and that a
      push away from the line is ignored.
- [ ] **The piece filter's numbers are guesses** (`PieceFilter`; RESULTS.md, "Game pieces"): the camera's angle
      noise (0.3°: watch a still piece and take the spread), and whether the range is off the same way photo after
      photo (a wrong piece height or camera tilt; the filter allows half a metre for it). Two pieces in one line
      of sight less than half a metre apart are taken for one.
- [ ] **Teleop on red, with a driver.** `TeleopDrive` turns the sticks into field directions itself, and nobody
      has driven it on red with the sticks, in the simulator or on a robot.
- [ ] **Slip gate** (RESEARCH.md item 4).

## Swerve School

- [ ] The videos copy their on-screen code from Precision-Drive (`precision-1-DriveToPose`,
      `precision-2-DriveToTag`, and on). List which chapters show `AccelerationLimiter`, the old `DriveToPose`,
      `AllianceFlip` and `TagTracker`, and redo those to match `main`.

## Research to confirm with open web access

The research in RESEARCH.md could not open arxiv.org, Chief Delphi, docs.wpilib.org, pathplanner.dev,
choreo.autos, CTRE's doc sites or ssl.robocup.org. Papers were checked from abstracts and search summaries only.

- [ ] **CTRE Phoenix 6 swerve.** The odometry rate on Systemcore, and the 27.0.0-beta-1 coupling fix: before it, the coupling was
      applied backwards on inverted drive motors (the template inverts its right side). Phoenix's simulator has no
      coupling, so compare odometry on the robot, turning the modules on the spot.
- [ ] **Systemcore.** Its real CPU, whether the kernel is PREEMPT_RT, and whether WPILib 2027 runs the main loop
      at 250 Hz. RESEARCH.md assumes roughly a Raspberry Pi CM5.
- [ ] **Team practice that could not be sourced:** Team 254's 2024 traction control, Team 1690's skid detection,
      and anything from the 2026 season (6328's `RobotCode2026Public` was not read).
- [ ] **Read in full, not from the abstract:** Purwin & D'Andrea 2006 and the TIGERs Mannheim 2023 team
      description (the bang-bang moving-target method), Berscheid & Kröger 2021 (Ruckig), Becker et al. (the MAP
      controller, source of the "four times lower lateral error" figure), Liniger et al. 2015 (delay prediction).
- [ ] **Three sources with 2026 dates the session could not open at all:** arXiv 2604.19275 (PREEMPT_RT on a
      Raspberry Pi 5), arXiv 2610.12196 (MAP2) and the RSS 2026 swerve MPC paper. Confirm they exist and say what
      RESEARCH.md says they say.

## Decided: Precision-Drive against this library (2026-11-25)

Where the two repositories did the same job, each difference was checked on the bench (12 matched courses, 6
seeds). All of it is in place now; kept for the reasons.

| Same job | Precision-Drive | This library | Which is right |
|---|---|---|---|
| Field origin and red flip | blue corner; `(L - x, W - y, heading + 180)` | centre; `(-x, -y, heading + 180)` | **The library's origin, for WPILib 2027** (allwpilib PR 9590, merged 2026-11-07: centre origin, +X towards blue) |
| Motor limit when speeding up | scales the whole acceleration vector | caps only the part along the travel | **The library's.** Precision-Drive's rule: 2 % slower, cross-track 5.6 cm against 4.1 |
| Sharing grip between driving and spin | `hypot(a, alpha x base radius)` | `a + alpha x I / (m r)` | **Either.** No measurable difference (31.72 s against 31.83 s, same slip). Keep the library's: it is the worst wheel's case and the planner uses the same one |
| Finish: brake and ease-in | 6 m/s² and 6 /s | the traction limit and 12 /s | **The library's on a path planned to the limit** (Precision-Drive's is 14 % slower to settle on the straight and no more accurate). On a move planned at 6 m/s², Precision-Drive's has no overshoot and a third of the wheel slip: set the path's acceleration, not the finish law |
| A stray goal estimate | ignored unless 3 in a row agree | restarted on the first | **Precision-Drive's.** It is `TagFilter`'s rule |
| Filtering a tag's position | a Kalman filter per axis, noise growing with distance, in the odometry frame | an equal-weight average | **Precision-Drive's.** It is `TagFilter`, in Precision-Drive since alpha-5 |
| Finished | in tolerance and slower than 5 cm/s, at once; 2° | the same held for 0.1 s; 1° | **The library's** (the hold stops a robot passing through the tolerance from finishing) |
