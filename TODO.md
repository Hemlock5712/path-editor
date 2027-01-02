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
      200 Hz with the forces, on Precision-Drive's setup, 0.03 is 3.8 % sooner than 0.05, but 18 % later if the robot
      answers 40 ms later than the simulated one (0.04: 10 %). Keep 0.05 until it is measured (RESULTS.md, 2026-12-29).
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

- [ ] Move the robot template (Precision-Drive's `clean/18-drawn-auto` is on it):
      delete `.withCornerOrigin(...)`, and the rest of the list in `lib/MIGRATION.md`.
- [ ] Move the template and Precision-Drive to 2027.0.0-beta-5 and turn the poses typed in them to red
      (`lib/MIGRATION.md`). Until then, don't save their paths in the editor: beta-4 and older can't read them.

## Match review, the pit check and tuning on the robot

Planned with Joe on 2026-12-28. Parts 1 and 2 are being built, and part 3's page is. The parts are in the order to do them; the 2027
field (below) still comes first. The rule for all of it: **a path is never lost or written over without asking.**

The robot writes one log. Myelin reviews the paths in it, [frc-agent-toolkit](https://github.com/j0n5m1th/frc-agent-toolkit)
reviews the robot's health (brownouts, CAN, loop time, swerve modules), and Claude uses both.

### 1. Myelin's data in the match log

Today a match log made by AdvantageKit has none of it: `PathTelemetry` logs through WPILib's `Telemetry`, which AdvantageKit
27.0.0-beta-1 doesn't record. **Structs, not protobuf**: a plan is a list of same-size samples, which is what a struct array is,
AdvantageScope and the toolkit read them, and AdvantageKit warns that the first protobuf or record of a type can take over 100 ms.

- [ ] **`Plan` as a struct array**: distance, pose, time and speed for each sample. Write the `Struct` by hand, so it isn't a
      record. Names can't go in a struct: `PlanEvents` stays a list of strings.
- [ ] **`PlanPoses` as a `Pose2d[]`**, which AdvantageScope draws on its field as a trajectory.
- [ ] **Which path it was**: a short hash of the path file and of `robot.json`, logged at each start, so a run is matched to
      the exact version that drove it.
- [ ] **What an auto is doing**: its name, and each step as it starts and ends. Without it a wait at a stop can't be told from a
      slow command.
- [ ] **Into AdvantageKit**: a `TelemetryBackend` for `Path/` and `PathFollower/` that hands each value to
      `Logger.recordOutput` and still sends it to NetworkTables, for the Review page. It goes in robot code first, so the library
      doesn't need AdvantageKit. `withStatusListener` alone isn't enough: it has no plan and no events.
- [ ] **With plain WPILib**: `DataLogManager` saves every NetworkTables change by default, so it should already work. Check it.
- [ ] Test in simulation: both kinds of log hold a whole run, and an AdvantageKit replay gives the same values.
- [ ] Measure the log's size and the loop time with and without it, at Precision-Drive's 200 Hz.
- [ ] The editor reads the old `Plan` list and the new one. Publish a new vendordep version, then Precision-Drive-2027 from
      step 9 on.

### 2. `.wpilogxz` in the toolkit (a pull request to it)

AdvantageKit 27.0.0-beta-1 writes compressed `.wpilogxz` by default and we keep that. The toolkit opens only `.wpilog`.
Tried on 2026-12-28 with its practice log: unpacked with Python's own `lzma`, its reader gave the same 9,035 records from a file
a seventh of the size, and read one cut off at 60 % (a robot that lost power). Not tried on a real, large log.

- [ ] Open an issue there first, as its CONTRIBUTING asks, then work on a fork. Joe has the owner's permission.
- [ ] `servers/wpilog`: list and open `.wpilogxz` (`config.py`, and `load` in `logfile.py`, which already takes a log from memory).
- [ ] Hold the unpacked size to `WPILOG_MAX_MB`, and stop unpacking there. Measure memory and time on a real match log.
- [ ] `servers/systemcore/logs.py`: it calls a `.wpilogxz` "other", and looks in `/home/systemcore/logs`, while AdvantageKit writes
      to the USB stick (`/U/logs`).
- [ ] Tests (whole, cut short, not really xz, too big), its docs, then its pytest, mypy and ruff.
- [ ] It is AGPL-3.0 and Canary is GPL-3.0: use them beside Myelin and don't copy their code in.

### 3. Match review in Myelin

It lives on the laptop with the robot code, and works on the log after the match: nothing is connected to the robot during one.
The robot only writes the log, to a USB stick or an SD card. In the pit, take the card or copy the log over a cable, and put it
in a `logs` folder. Claude reads it straight from there: Myelin's tools and the toolkit both run on that laptop. The Review page
opens the same file in the browser. Neither uploads it, though what Claude reads of it goes to Claude. The page connected live
to the robot stays for practice.

Built (2026-12-28, `editor/app/src/match`, `ui/pages/ReviewPage.tsx`): the page opens a log, splits the match into cycles and says
where the time went against the quickest drives Myelin finds. What it keeps to: few graphs, all readable, and none for the whole
match (Joe: no Gantt chart); nothing on it names a game; and it says what happened, not whose fault it was, since defense and
traffic aren't in the log. Tried on a made-up match with known losses and on real practice logs, none of which has a cycle in it.

- [ ] **Try it on a real match, or a simulated one.** The limits it splits cycles by (`match/cycles.ts`: 0.9 m from a spot, slower than
      0.6 m/s) are guesses until then.
- [ ] **Precision-Drive logs what it is doing** as `Myelin/Step` ("pick up", "score", "climb"): it then decides where each step starts
      and ends. Without it only stops at the project's spots count, so scoring on the move or from anywhere isn't seen.
- [ ] **How far off the path, in cm**, for the parts Myelin drove: needs part 1's plan in the log. Those runs then open in the
      live robot page's graphs.
- [ ] More causes for a slow drive than the battery: wheel slip, and the path's own limits.
- [ ] Several matches side by side: the same loss in more than one, and whether it got better.
- [ ] The docs site and `editor/README.md` say nothing of it yet: after part 1's branch, which edits the same pages.
- [ ] **Claude digs in with general tools**: find every moment something was true, compare cycles or matches, and put marks, a graph
      or a jump on the page. Each finding opens the moment it came from.
- [ ] **A `review_match` tool for Claude**, on the robot's own clock, so it lines up with what the toolkit finds.
- [ ] **Claude shows it on the page**: Claude's review opens on the Review page, over the link the Plan page uses
      (`editor/mcp/src/link.ts`).
- [ ] **Replay a match through the code** (AdvantageKit): Claude changes the logic, replays the log and compares the new decisions
      with the match's. Precision-Drive has a replay mode. Start from the code version the match ran, which its log records.
      The robot in a replay drives where it drove, so replay tests decisions (vision, targeting, when to shoot) and
      simulation tests new paths.
- [ ] **Bad internet at events**: the editor is saved in the browser (`editor/app/sw-plugin.ts`), so opening a log must work with
      none. Test that. Claude needs some.
- [ ] Claude suggests a change only for something seen in more than one run, and saves it as a new path to try in simulation.
- [ ] Real pickup, scoring and cycle times into the Plan page.
- [ ] Try the whole loop on a simulated match before a real one.

### 4. Alerts and the pit check

Everything is a WPILib alert, so one list says what is wrong wherever it is shown. The Systemcore publishes active alerts under
`/Netcomm/Alerts/` on port 6810, which is where [Canary](https://github.com/j0n5m1th/canary) reads them.

- [ ] **Myelin's own alerts**, in a `Myelin` group: an event or auto command with nothing bound, or no `field.json`.
      A bad path file stops the robot code at boot today: decide whether it
      should be an alert instead. Make each alert once: ids must be unique.
- [ ] **CTRE's, in Precision-Drive**: `new AlertableCollection("Drive").withAlertable(motor)` for each device and `report()` each
      loop, for resets, disconnects and the main faults (Phoenix 6 27.0.0-beta-1 has it). Phoenix raises version mismatches,
      CANivore disconnects, failed configs and low log space by itself.
- [ ] **Get CTRE's alerts into the match log.** Team 2363 found that they skip WPILib's list, so AdvantageKit doesn't log them
      ([their pull request](https://github.com/TripleHelixProgramming/Biocore/pull/54)). Check that, then try
      `SignalLogger.enableAlertLogging()` with AdvantageKit's vendor log capture, which puts Phoenix's log inside ours
      (on a real robot only, not in simulation).
- [ ] **Start the checks from what exists.** Canary has no set of alarms: its Pre-Match page shows the auto, code running, the
      Driver Station and FMS links and how many alerts are active. The checks with limits (battery, brownouts, loop time, CAN)
      are the toolkit's (`docs/CHECKS.md`).
- [ ] **The pit check page**: ready or not, then the alerts, the auto picked, the paths loaded and their version. It goes on the
      Review page first, which needs no package.
- [ ] See that our alerts show on a Canary with no change to it. Then ask whether a Myelin page on it is worth having.

### 5. Paths that can't get lost

- [ ] **Save never writes over a file that changed since it was read** (`saveTo` in `editor/app/src/io/projectIo.ts`). Today it
      replaces any that differ, so saving after a `git pull`, a branch switch or Claude's own save puts the old copy back.
      Leave alone what wasn't edited; where both changed, ask: yours, the folder's, or yours under a new name. The same
      before deleting a file, and when saving into a folder that wasn't opened.
- [ ] **A deploy check**: a deploy replaces every path file that differs from the laptop's. Before it copies, stop if the robot
      has tuned paths the laptop doesn't.

### 6. A Systemcore package (after the 2027 rules, 2027-01-09)

- [ ] Read the rules on custom packages. If they aren't allowed at events, it is for practice only.
- [ ] The pit check from the robot's own page, for a phone at home. **Not at events**: 2026's rules ban a team's own Wi-Fi in the
      venue (E301), which the Systemcore's hotspot is, and limit wireless to the robot to the field's radio (R702, R707). There, use
      the laptop on a cable, or a Canary screen on the robot. Check 2027's.
- [ ] **Deployed and Tuned**: two whole sets of paths, autos, robot settings and field. Tuned is edited on the robot and kept where
      a deploy never writes. Kept only for practice, never with the field connected. New path or event names still need a deploy.
- [ ] **Swap sets without restarting the code** (Joe, 2026-12-28: a restart would lose the robot's pose). Build and check the whole new
      set beside the old one, then switch while disabled, all at once. A set that doesn't build changes nothing. Today each command
      builds its follower when it is made (`PathRun`), so commands have to look their path up when they start. `robot.json` also
      sets up the drive's limits: swap those too, or refuse a set that changes them.
- [ ] **Bring to laptop**: each change shown, chosen one by one, and saved into the project for git.
- [ ] Measure its load beside the robot code, and how long a swap takes.

### Decided (Joe, 2026-12-28)

- Every match's log is kept on a USB stick or an SD card in the robot.
- The auto starts from the same spot and sets the pose there, so there is no "robot not at its start" check. Look again if
  starting spots vary: a camera that sees a tag could check it.
- No restart of the robot code to change a path.

## Planning cycles, on the Plan page and with Claude (editor/app/src/plan, editor/mcp)

It finds the fastest cycle, and the fastest route through several points of interest, plays them on the Plan page and in Claude, and saves them.
Game pieces are left out on purpose (Joe, 2026-12-26): only paths between points. Next, in this order:

- [ ] **The 2027 field, before kickoff (2027-01-09).** What the planner knows of the game is one file, `editor/app/src/season/2026.json`,
      with what each team is asked about its robot: write `2027.json` beside it and name it in `current.ts`. Still 2026's own: the field's drawing (`ui/fieldArt.ts`, `field-2026.png`), the 3D
      floor and stations (`run3d/`), and the words bump, trench, fuel and depot in what Claude is told. A kind of obstacle 2026 didn't have needs code.
- [ ] Defense that moves. What-ifs (`compare_what_ifs`) park a robot in the way; next is one that drives at yours: how soon it
      can reach each part of a route, and what stopping or going round costs.
- [ ] The Plan page's Alliances view (`editor/app/src/plan/lineup.ts`), for an iPad with no Claude. Next, in this order: a team's heat map and
      where it shoots from, under the autos; a pen to draw on the field, and Claude's drawings in a colour of their own; matches where a
      team played defense told apart, for the heat map and the scoring. Then a match by its number, from a public schedule.
- [ ] Claude only reaches the Plan page on its own computer, so what it finds or draws isn't on an iPad.
- [ ] `plan_alliance`: write PathPlanner `.path` and `.auto` files, or a Choreo project, if teams want them. PathPlanner's is the
      easier: its curves are cubic Béziers, so each of our pieces has to be fitted, and the 2027 format checked. Choreo solves
      its own trajectory, so it only needs the waypoints, and someone to press Generate.
- [ ] How a robot takes the bump (`bump_corner_first`) is only an answer in a conversation. If a team needs it each time, make it one of
      the year's questions (`season/2026.json`).
- [ ] Show the intake out on the field: the planner keeps room for it, but the robot is drawn as its bumpers.
- [ ] Tracked bursts read slow: 5712's give 4.6 fuel a second, and the team says 30 in about 3 s. Partners' shooting rates come from
      theirs, so find out from the tracking how much of a burst is shooting.
- [ ] Partners' autos (`find_route`'s `partners`, `editor/app/src/plan/around.ts`): a draft on the 2026 field. Next: bend a path
      round a partner or slow down on the way, as today it only waits, or takes another spot or gap; check it against a match where
      all three ran; and plan two robots of our own design together. The starting line is 2026's (`startLine.ts`), as is the
      rule for it.
- [ ] **Claude on the web** (Joe, 2026-12-26: a goal, not an extra). It needs Myelin hosted online, as a remote MCP server a
      team adds by link. Each team's plans kept apart (today `~/.myelin/plans` is one person's), and a way to save with no
      folder to write to: download the paths, or GitHub. The viewer and the planner should carry over as they are.

Smaller things, any time:

- [ ] Gearing: check the tired battery (`TIRED_OHMS` in `editor/app/src/plan/gearing.ts`, WPILib's 0.02 ohm) against a
      match log. It leaves out brownouts and supply current limits. Thrifty Swerve's ratios aren't in `modules.ts`.
- [ ] Measure the bounce on a robot (`SAG_METERS` and `DAMPING` in `editor/app/src/sim/bump.ts`): the bump speeds Claude's
      planning picks rest on them.
- [ ] A team's own robot model in Claude's 3D view: today it is our 2026 robot, or a plain chassis of the right size.
- [ ] In the Claude app's regular chat every conversation shares one server, so the project opened and the robot described
      in one carry into the next. Give the planning tools the folder and the robot themselves.

## For Joe to decide

- [ ] **Myelin's wheel ramps for the sticks too?** Only paths send them (`DriveOutput`): the sticks keep the motors' own.
- [ ] **The plan's new grip rule for the sticks too?** Simulated: 3 cm further and 2° more turned 0.4 s after a full stick
      with a turn, for 0 to 24 % more wheel slip. A straight stick is the same. `OutputLimiter`'s `addUp`.

- [ ] **Slower over a bump?** Optimise doesn't look at it. In the simulated run (2026-12-23):
      over the bump, full speed is quickest, but with a turn near it the robot comes off course by 10 cm (curve) to
      23 cm (turn just after); at 2.5 m/s it is 1 cm, for 0.26 s more. The spring is a guess: from half to four times as
      soft, full speed gave 3 to 25 cm and 2.5 m/s stayed at 1 cm.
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
| Field origin and alliance flip | blue corner; `(L - x, W - y, heading + 180)` | centre; `(-x, -y, heading + 180)` | **The library's origin, for WPILib 2027** (allwpilib PR 9590, merged 2026-11-07: centre origin, +X towards blue) |
| Motor limit when speeding up | scales the whole acceleration vector | caps only the part along the travel | **The library's.** Precision-Drive's rule: 2 % slower, cross-track 5.6 cm against 4.1 |
| Sharing grip between driving and spin | `hypot(a, alpha x base radius)` | `a + alpha x I / (m r)` | **Neither now.** Both were replaced by what four wheels can give together (RESULTS.md, "Turning"); the sticks still add up |
| Finish: brake and ease-in | 6 m/s² and 6 /s | the traction limit and 12 /s | **The library's on a path planned to the limit** (Precision-Drive's is 14 % slower to settle on the straight and no more accurate). On a move planned at 6 m/s², Precision-Drive's has no overshoot and a third of the wheel slip: set the path's acceleration, not the finish law |
| A stray goal estimate | ignored unless 3 in a row agree | restarted on the first | **Precision-Drive's.** It is `TagFilter`'s rule |
| Filtering a tag's position | a Kalman filter per axis, noise growing with distance, in the odometry frame | an equal-weight average | **Precision-Drive's.** It is `TagFilter`, in Precision-Drive since alpha-5 |
| Finished | in tolerance and slower than 5 cm/s, at once; 2° | the same held for 0.1 s; 1° | **The library's** (the hold stops a robot passing through the tolerance from finishing) |
