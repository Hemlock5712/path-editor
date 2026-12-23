# To do

Checked item by item on 2026-12-09 against this repository's `master` (0e3c52e, published as 2027.0.0-alpha-5) and
Precision-Drive's `main` (813e1fa, on alpha-5). What was done by then is gone from this file; git history has the
old version (written 2026-11-25 to 11-28) and the reasoning behind each item. Delete each item when it is done,
and this file when it is empty.

## The library, no robot needed

- [ ] **Planned paths that loop, in the editor.** Robots plan with `PosePlanner` now, which doesn't (rust/README.md). The
      editor's Route around still has this until it runs the Rust planner too. When `Pathfinder` runs out of refits it can return a path many times longer than
      its route, with `clear()` false, and `OnTheFly` drives it when the wide-margin plan isn't clear either. On the
      2026 field: from (-2.628883252101728, -1.0757545760176748, -2.574452337296137) moving at (-0.0067, 2.3567) m/s
      to (1.857181587894983, 2.98494998500765, -0.6558684005202368), the route is 6.1 m and the path 149.1 m. Of
      8,000 random plans (starts anywhere on the floor, half of them moving at up to 4.2 m/s) `OnTheFly` got an
      unclear path 10 times. Refuse or replace such a path, and add the case to the fixtures. It is also the
      slowest plan: 24 ms, where 99 % take under 4.5.
- [ ] **The Rust planner on a Systemcore.** Not timed or run there yet: `tools/robot_bench.ps1 <address>`.
- [ ] **The Rust planner in the editor.** Build it for the browser (`wasm32-unknown-unknown`) and use it for Route around.
      Then `Pathfinder`, its TypeScript port and its fixtures can go.
- [ ] **The Rust planner on Mac and Linux.** The vendordep has it for the Systemcore and Windows; simulations elsewhere,
      GitHub's checks included, plan with the old `Pathfinder`. `.github/workflows/rust.yml` builds the others but hasn't run yet.
      Run it, publish a vendordep with them (`-PrustLibraries`, lib/README.md), and try one on a Mac and a Linux PC.
- [ ] **A plan that isn't clear is still driven.** So was the old planner's. Decide what the robot does instead: most are a
      long mechanism in a corner, or a fast start beside something.
- [ ] **The bench still plans with `Pathfinder`** (`BenchServer`'s `pathfind` and `otf`), and the docs site's concept pages
      still explain it.
- [ ] **bench/RESULTS.md predates alpha-4.** It was last run on 2026-11-28 at 01:34, alpha-4 came out at 11:53.
      Its courses whose robot file gives no spin limits now plan their turns to 540°/s and 720°/s² (0.9 of it),
      so their times and heading numbers will have moved. Re-run it.
- [ ] **250 Hz.** The follower uses the real time step, but `PathFollower.NOMINAL_LOOP_SECONDS` (0.02) is still the
      first step's length and the floor of the read-ahead, and the end-to-end `SimDrive` and its tolerances assume
      50 Hz. Run the e2e suite at 250 Hz.
- [ ] **Bench, feed-forward on the fly.** `BenchServer` takes `"modules"` on a load, but `bench/h2h.py`'s on-the-fly
      op (`otf`) doesn't send them, so it still runs ours with the velocity alone.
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
- [ ] **The library's own telemetry is in its own frame.** Since alpha-5, `PathStatus` (what
      `withStatusListener` hands robot code) is converted to the robot's frame when `withCornerOrigin` is set, so
      a robot that logs it can overlay the path on the robot. `/Telemetry/Path/<name>/` (`Reference`, `Goal`,
      `Plan`), which `PathTelemetry` publishes and the editor's live view reads, is not: on alpha-7 it lands
      mirrored against the robot in AdvantageScope. Convert it too, or leave it until WPILib moves the origin.
      `Plan` is also a plain list of numbers, which AdvantageScope doesn't draw.
- [ ] **The on-the-fly limit's default is still 6 m/s²** when a robot file has no
      `onTheFlyMaxMetersPerSecondSquared` (the bench's on-the-fly comparison and the plan fixtures are at 6;
      Precision-Drive sets 9). The editor keeps the key when it saves (checked 2026-12-09, `io.test.ts`), but has
      no field for it, so it can only be set by editing `robot.json`: add it, and `onTheFlyMaxMetersPerSecond`, to
      the editor's robot settings.
- [ ] **The vendordep doesn't say it needs Commands v3.** The published `Myelin.json` has no `requires` entry.
      Not checked: whether GradleRIO alpha-7 handles one, and installing through the WPILib VS Code "Manage Vendor
      Libraries" command rather than by copying the file.
- [ ] The editor's TypeScript follower (`editor/core/src/follow.ts`) doesn't have `commandedAcceleration`. It never
      had the moving goal, so the sim preview is unaffected; port them only if the editor needs them.

## When WPILib moves the field origin (allwpilib PR 9590)

The editor, the fixtures and the library use WPILib 2027's frame (centre origin, +X towards blue). The WPILib
build is still alpha-7, which has the old corner origin, as does alpha-8, so the robot converts everything that
crosses between the two with `myelin.withCornerOrigin(length, width)`. On the first release with PR 9590:

- [ ] Move `lib/build.gradle` to it.
- [ ] Delete `.withCornerOrigin(...)` in Precision-Drive's `DriveMechanism`, and update `AllianceFlip` and the
      "blue corner" comments there.
- [ ] The end-to-end authoring spec (`editor/app/e2e-author/author.spec.ts`) and the editor's UI tests draw their
      paths at x < 0, now red's half. They don't depend on the side; move them if that confuses.

## For Joe to decide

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
- [ ] **Drive output, open:** whether Phoenix applies the forces with voltage drive gains at all (the module code
      is native and couldn't be read); torque current (`kDriveClosedLoopOutput = TorqueCurrentFOC`, drive gains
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

- [ ] **CTRE Phoenix 6 swerve.** The odometry rate on Systemcore, and how the native module code applies the
      wheel force feed-forward with voltage and with torque-current drive gains.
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
