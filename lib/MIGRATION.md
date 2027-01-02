# An event with no command stops the robot code (2027-01-02, for 2027.0.0-beta-7, not published yet)

The library now checks by itself, in the scheduler's first loop, that every event the paths use and every command the autos
run has a command. An event with none fails there, as the robot code starts, and the error names it.

| Was | Now |
|---|---|
| `.requireAllEventsBound()` at the end of the `on` chain | nothing: take it out. Left in, it still works, and checks right there |
| no check, unless it was called | `myelin.allowUnboundEvents()`, for a robot where some events are meant to have no command |

Call `on` in the robot's constructor, or the constructors it calls: one made later is too late for the check.

# Autos on the Driver Station's list, and start poses (2026-12-28, published as 2027.0.0-beta-6)

`Myelin.load` takes how to set the robot's pose, after how to read it:

| Was | Now |
|---|---|
| `Myelin.load(drive, drive::getPose, drive::getFieldVelocity, drive::runFieldVelocity)` | `Myelin.load(drive, drive::getPose, drive::setPose, drive::getFieldVelocity, drive::runFieldVelocity)` |

**`myelin.auto(...)` now sets the pose** to its first path's start as it starts, so take out a `setPose` of your own before it.
For an auto that shouldn't, turn off **Reset pose** beside its steps in the editor.

An auto class whose only work is `myelin.auto(...)` can go: `myelin.addAutos` puts every auto made in the editor on the Driver
Station's list. On Commands v2 with a `TimedRobot`, `myelin.buildAutoChooser()` gives a dashboard chooser with them instead. `startPose` gives the start of an auto or a path, for an auto you write yourself.

`Myelin.load` takes longer (about 0.15 s on a laptop), because it now drives a pretend robot so the first real path starts quickly.
`Path/<name>/Plan` and the other once-per-start entries reach the log over a path's first few loops, not all in the first.

# The match log: `Plan` is structs, and more is logged (2026-12-28, published as 2027.0.0-beta-6)

Robot code needs nothing, unless it calls `withStatusListener` (below). Anything of yours that reads the log or NetworkTables:

| Was | Now |
|---|---|
| `Path/<name>/Plan`, a `double[]` of `s, x, y, heading, t, v` for each sample | a `struct:MyelinPlanSample[]`: `distance`, `pose` (Pose2d), `time`, `speed`. The bytes are the same numbers in the same order |

The editor's Review page reads both, so update the editor first: an older one doesn't draw the plan of a robot with this version.

New beside it: `PlanPoses`, `PathHash`, `RobotHash` and `FieldHash`, and under `PathFollower/`, `Runs` and the auto's steps
(`Auto`, `AutoSteps`, `AutoStep`, `AutoStepsStarted`, `AutoStepsEnded`).

For AdvantageKit's log, `withPlanListener` and `withAutoListener` join `withStatusListener`: the docs' "Log entries" page has
the lines to add. For that, `PathStatus` has no text in it any more, so it logs as one struct:

| Was | Now |
|---|---|
| `PathStatus.path()` | `PathPlan.name()`, from `withPlanListener`. `PathStatus.run()` says which run a loop belongs to |
| `PathStatus.phase()`, a `String` | a `PathFollower.Phase`: `status.phase() == Phase.FINISHED`, or `.name()` for the text |
| (new) | `PathStatus.eventsFired()`, `PathStatus.struct` |

# Everything is drawn for red (2026-12-28, published as 2027.0.0-beta-5)

Paths, named points and the poses given to `driveTo` and `forAlliance` are for red, on the left half of the field
(x < 0), and turned for blue. They were for blue.

| Was | Now |
|---|---|
| `driveTo(bluePose)`, `forAlliance(bluePose)`, with a pose typed in robot code | write it for red: `(-x, -y, heading + 180°)`. On a mirrored field, `(-x, y, 180° - heading)` |
| the heading in `driveTo(Points.DEPOT, heading)` | red's: `heading + 180°`, or `180° - heading` on a mirrored field |
| a rail or other robot code of yours that goes through `forAlliance` | write it for red too |
| `path(...)`, `point(...)` give blue's | red's |
| an unknown alliance counts as blue | as red, so a path runs as drawn |
| `FieldFrame.BLUE`, `RED_HALF_TURN`, `RED_MIRROR` | `RED`, `BLUE_HALF_TURN`, `BLUE_MIRROR` |
| `FieldFrame`'s `toBlue`, `fromBlue`, `headingToBlue`, `headingFromBlue` | `toRed`, `fromRed`, `headingToRed`, `headingFromRed` |

**Drawn paths and named points need nothing.** Files saved for blue (path schema 1 to 4, project schema 1 and 2) are read
as red's version, and the robot drives them as it did on both alliances. Saving in the editor writes them for red (path
schema 5, project schema 3), which older versions of the library refuse to read: update `Myelin.json` first.

# Each wheel's ramp for Motion Magic (2026-12-28, published as 2027.0.0-beta-5)

Nothing to change. `DriveFeedforwards`, which `withFeedforwards` sends, gains `rampsMPSSq`: how hard each drive motor should
ramp to the speed sent with it. To use it, give it to the Motion Magic velocity request as its acceleration, in the
request's units, and leave the drive gains' kA at 0. 0 means the motor's own ramp, which is how Phoenix reads it. Only
paths send ramps; `DriverAssist` sends 0.

# One name on Commands v2 and v3 (2026-12-27, published as 2027.0.0-beta-4)

Nothing changes for robots on Commands v3. A robot on Commands v2 installs its own file, and its code is the same as on v3.

| Was, on Commands v2 | Now |
|---|---|
| `Myelin.json` in `vendordeps` | `Myelin-CommandsV2.json`: add it and delete `Myelin.json` |
| `MyelinV2` | `Myelin` |
| `PathCommandV2` | `PathCommand` |

With the wrong file, or both, the robot's build stops and says which to use.

# Autos from the editor (2026-12-27, published as 2027.0.0-beta-3)

Nothing to change. `Myelin` and `MyelinV2` gain `auto(...)` and `autoNames()`, and the generated `Autos` enum needs
`AutoId`. So a project with an auto in it doesn't compile against an older version: update `Myelin.json` first. A project
with no autos saves the same files as before.

`eventNames()` and `requireAllEventsBound()` now cover the commands the autos run too.

# Commands v2 (2026-12-27, published as 2027.0.0-beta-2)

A robot on Commands v2 uses `MyelinV2` and `PathCommandV2`, with the same methods as `Myelin` and `PathCommand`. Nothing
changes for robots on Commands v3.

| Was (the v2 commands removed on 2026-11-25) | Now |
|---|---|
| `FollowPathCommandV2`, `PathfindCommandV2` | `PathCommandV2`, from `MyelinV2`'s `follow`, `driveTo`, `driveToMeasured` and `driveToThenFollow` |
| an event's command was scheduled on its own | it runs inside the path command, which requires its subsystems, and ends with the path. `new ScheduleCommand(command)` gives the old way |

# WPILib 2027.1-1.0-beta, and no more corner origin (2026-12-23, published as 2027.0.0-beta-1)

WPILib's own poses now start at the field's centre with +X toward the blue wall, the frame the library and its files
always used. There is nothing left to convert.

| Was | Now |
|---|---|
| `Myelin.withCornerOrigin(length, width)` | removed: delete the call |
| poses you wrote from the blue corner (goals, starting poses) | write them from the centre: `(L/2 - x, W/2 - y, heading + 180°)` |
| `driverForward()` with a corner origin: 0 on blue, π on red | π on blue, 0 on red |
| CTRE's `ForwardPerspectiveValue.BlueAlliance` in the drive method | `RedAlliance`: it still means "don't turn it" |
| `Myelin.json`'s `wpilibYear` | `wpilibVersion`: replace the whole file |

**Disabling the robot ends a path.** The beta's Commands v3 cancels any command that needs a mechanism when the robot is
disabled, and won't schedule one until it is enabled. A path doesn't carry on when the robot is enabled again. A test that
runs paths has to enable the robot first (`DriverStationSim.setEnabled(true)`, then `notifyNewData()`).

# Paths are built in Rust (2026-12-23, published as 2027.0.0-beta-1)

`Path.build`, `Myelin.load` and on-the-fly planning all use the `myelin-core` library, and there is no Java version to
fall back to: without the library `Myelin.load` stops the robot program with a message. Replace the whole `Myelin.json`,
not only its version. Code that uses only `frc.team5712.myelin` needs no change. Paths come out the same, bit for bit.

| Was | Now |
|---|---|
| `Pathfinder` | `PosePlanner` (same `plan`, `field`, `config`, `clearanceMeters`, `warmUp`) |
| `PosePlanner.missing()`, `PosePlanner.LIBRARY_PROPERTY` | `RustLibrary.missing()`, `RustLibrary.PROPERTY` |
| `PathGeometry.build`, `HeadingProfile.build`, `VelocityProfile.build`, `QuinticSpline.through` | `Path.build`, then `geometry()`, `heading()`, `profile()` |
| `QuinticSpline.knotTangentRadians`, `knotCurvature` | `Path.geometry().sample(waypointS(i))` |
| `OnTheFly.preferring`, `lastPlanWide`, `WIDE_DETOUR_RATIO`, `PlannerConfig.WIDE_MARGIN_METERS` | removed: the planner picks its own room |
| `PlannerConfig`'s bumper sizes, `arcStepRadians`, `maxRefits`, `checkStepMeters`, `growMeters`, `halfDiagonalMeters`, `bumperGrowMeters` | removed: the bumpers are `footprint()` |
| `PlanResult.refits` | `tightenings` |
| `PlanResult.startSnapMeters`, `goalSnapMeters`, `startSnapped`, `goalSnapped`, `searchMicros`, `smoothMicros`, `profileMicros` | removed: ends are never moved, and only `totalMicros` is timed |
| `ConvexPolygon`'s `grow`, distances and tests | removed: `of`, `size`, `x` and `y` stay |
| telemetry `StartSnap`, `GoalSnap` | removed |

# Mac and Linux simulations plan in Rust too (published as 2027.0.0-alpha-9)

No code changes. Replace the whole `Myelin.json`: it lists two more platforms. On the robot nothing changes from alpha-8.

# On-the-fly paths plan in Rust (2026-12-22, published as 2027.0.0-alpha-8)

`Myelin.load` plans with `PosePlanner`, which ships as a second artifact, `myelin-core`, that GradleRIO puts on the
robot and beside a Windows simulation. Replace the whole `Myelin.json`, not only its version. On a computer without the
library (in alpha-8, a Mac or Linux simulation) it warns and plans with the old `Pathfinder`.

| Was | Now |
|---|---|
| `myelin.pathfinder()` (a `Pathfinder`) | `myelin.planner()` (a `Planner`: `plan`, `field`, `config`, `clearanceMeters`, `warmUp`) |
| `command.onTheFly().pathfinder()` | `command.onTheFly().planner()` |

# Moved out to robot code (2026-11-28, published as 2027.0.0-alpha-5)

The tag filter, the game-piece filter, the piece assist and the rail are no longer in the library. They are
numbers a team tunes over a season and wants to log and replay, and a vendordep has to be published again to
change one. They now live in Precision-Drive's own source, with the same maths and the same defaults, and the
library's tests for them went with them. The published vendordeps up to 2027.0.0-alpha-4 still have them;
alpha-5 does not. Robot code that moved first builds against either.

| Was in the library | Now in Precision-Drive |
|---|---|
| `frc.team5712.path.follow.TagFilter`, `frc.team5712.myelin.TagGoal` | `frc.robot.subsystems.vision.TagFilter` (one class, in WPILib types) |
| `frc.team5712.path.follow.PieceFilter`, `frc.team5712.myelin.PieceMap` | `frc.robot.subsystems.vision.PieceFilter` (one class, in WPILib types) |
| `frc.team5712.path.follow.PieceAssist` | `frc.robot.assist.PieceAssist` |
| `frc.team5712.path.follow.RailLaw`, `RailFollower` | `frc.robot.assist.RailLaw`, `RailFollower` |
| `frc.team5712.path.follow.Rail` (the line, in doubles) | folded into `frc.robot.assist.Rail` |
| `frc.team5712.myelin.Rail` | `frc.robot.assist.Rail` |
| `DriverAssist.driveOnRail`, `driveTowardPiece`, `chosenPiece`, `wanted` | `frc.robot.assist.AssistDrive` (`drivetrain.assistDrive()`), which also does plain `drive` |
| `tools/DocScenes` (wrote `docs/src/data/assists.json`) | removed; the checked-in `assists.json` is the last one it wrote |

What stays: `DriverAssist.drive(sticks)` (plain teleop through the limiter), and `OutputLimiter`, `StoppingLaw`,
`WheelForces` and `FollowerConfig`, which the moved code is built on. The rail's heading deadband was the
follower's package-private `HEADING_DEADBAND_RADIANS` (0.3°); the robot's `RailLaw` has its own constant.

The docs site has a page for each under "In your robot code". Not done yet: the sections below and
`lib/README.md`'s "Rails and the intake assist" and `TagGoal` notes still describe them as part of the library.

## Settings in one place, and telemetry for robot code (2026-11-28, published as 2027.0.0-alpha-5)

| Was | Now |
|---|---|
| `myelin.withSettings(s -> s.easeInPerSecond(8))` as the only way to set the follower | the `"follower"` section of `deploy/paths/robot.json`, by `FollowerConfig`'s names: `"follower": { "easeInPerSecond": 8 }`. The robot reads it at boot and the editor's preview reads the same section. `withSettings` still overrides in code, where the editor cannot see it |
| `PathFollower.SETTLED_METERS_PER_SECOND`, `DEBOUNCE_SECONDS`, `TERMINAL_RADIUS_METERS`, `GOAL_MOVE_METERS`, `GOAL_MOVE_RADIANS` (constants) | `FollowerConfig.settledMetersPerSecond`, `settleSeconds`, `finishRadiusMeters`, `goalMoveMeters`, `goalMoveRadians`, with the same defaults |
| `OnTheFly.DEFAULT_REPLAN_METERS`, `REPLAN_COOLDOWN_SECONDS`, `GOAL_REPLAN_METERS`, `GOAL_REPLAN_COOLDOWN_SECONDS` (constants) | `FollowerConfig.replanMeters`, `replanCooldownSeconds`, `goalReplanMeters`, `goalReplanCooldownSeconds`, with the same defaults |
| `new FollowerConfig(robot, ...8 numbers)` | 17 numbers: use `FollowerConfig.builder(robot)` or `toBuilder()` instead of the constructor |
| (new) | `FollowerConfig.fromRobotFile(robot, file)`, `PathLibrary.followerSettings()` |
| (new) | `myelin.withStatusListener(status -> ...)` and `PathStatus`: every loop of a running path, for robot code that logs its own way (AdvantageKit outputs). The library still publishes `/Telemetry/Path/<name>/`, which the editor's live view reads |

A key in the `"follower"` section that is not a setting, or not a number, fails at boot. The editor edits the
section on its Settings, Follower page and writes only the settings that are set.

# Migrating to the smaller API (2026-11-28)

Every public name that was renamed or removed, old to new. For the docs site and for Precision-Drive. Nothing
about how the robot drives changed: the path maths, the follower's laws, the rail, the intake assist and the
teleop limiter give the same numbers (the tests check the driver assist against the maths bit for bit).

The published vendordep (2027.0.0-alpha-2) still has the old API. This one has not been published.
Precision-Drive has since been moved to it (its `library-drive` branch).

## The package

| Old | New |
|---|---|
| `frc.team5712.path.wpilib.*` | `frc.team5712.myelin.*` |
| `frc.team5712.path.core`, `.follow`, `.plan`, `.sim` | unchanged |

Robot code needs one import: `frc.team5712.myelin.*`. The editor's generated `PathEditorNames.java` now imports
`frc.team5712.myelin.EventId`, `PathId` and `PointId`: save the project in the editor once to regenerate it.

## Setting up

| Old | New |
|---|---|
| `PathLibrary.loadAll()` then `new Pathfinding(paths, config, pose, velocity, output, redFrame)` | `Myelin.load(drive, pose, velocity, output)` |
| `PathLibrary.loadAll(File dir)` | `Myelin.load(dir, drive, pose, velocity, output)` |
| `PathLibrary.loadAll(File dir, RobotConfig robot)` | removed (the library's own tests still have it) |
| the `Mechanism drive` argument on every command method | given once, to `Myelin.load` |
| `FollowerConfig.defaults(robot).toBuilder().easeInPerSecond(8).build()` passed to `Pathfinding` | `myelin.withSettings(s -> s.easeInPerSecond(8))` |
| `FieldFrame.RED_HALF_TURN` passed to `Pathfinding` | the default |
| `FieldFrame.RED_MIRROR` passed to `Pathfinding` | `myelin.withMirroredField()` |
| `Pathfinding.withWheelForces(modules, drive)` | `myelin.withWheelForces(modules, drive)` |
| `Pathfinding.withFootprint(supplier)` | `myelin.withFootprint(supplier)` |
| `Pathfinding.withClock(seconds)` | `myelin.withClock(seconds)` |
| `Pathfinding.withFrame(Supplier<FieldFrame>)` | `myelin.withAlliance(BooleanSupplier isRed)` |
| robot code converting corner-origin poses, velocities and forces (Precision-Drive's `CenterFrame`) | `myelin.withCornerOrigin(fieldLength, fieldWidth)` |

`withSettings`, `withClock`, `withAlliance`, `withWheelForces`, `withMirroredField` and `withCornerOrigin` may be called at any time, before or after commands are built (a goal is converted when its command starts);
`withSettings` applies to commands built after it, the rest to every command.

## Commands

| Old | New |
|---|---|
| `otf.follow(drive, Paths.X)` | `myelin.follow(Paths.X)` |
| `otf.to(drive, pose)` | `myelin.driveTo(pose)` |
| `otf.toPoint(drive, Points.X, heading)` | `myelin.driveTo(Points.X, heading)` |
| `otf.toTarget(drive, supplier)` | `myelin.driveToMeasured(supplier)` |
| `otf.thenFollow(drive, Paths.X)` | `myelin.driveToThenFollow(Paths.X)` |
| `FollowPathCommand`, `PathfindCommand` | `PathCommand` (one type, returned by all of the above) |
| `new FollowPathCommand(name, drive, follower, pose, velocity, output, redFrame)` | removed: `myelin.follow(name)`. To drive a `PathFollower` yourself, write a command against `frc.team5712.path.follow.PathFollower` |
| `command.withMovingGoal(supplier)` | unchanged |
| `command.withMovingGoal(supplier, smoothingSeconds)` | removed: filter the goal before handing it over (`TagGoal`) |
| `command.finishWhen(condition)` | unchanged |
| `PathfindCommand.withTolerance(meters, heading)` | `PathCommand.withTolerance`, now on drawn paths too |
| `PathfindCommand.setTolerance(meters, heading)` | removed: `command = command.withTolerance(...)` |
| `PathfindCommand.withFootprint(supplier)` | `PathCommand.withFootprint` |
| `PathfindCommand.replanAbove(meters)`, `.replan()` | removed (unused). The 0.2 m default stays; `command.onTheFly().requestReplan()` asks for one |
| `PathfindCommand.currentGoal(frame)` | removed (unused) |
| `PathfindCommand.onTheFly()` | `PathCommand.onTheFly()` |
| `FollowPathCommand.follower()` | `PathCommand.follower()` (on a planned path too: the current one, or null) |
| `command.withClock(...)`, `command.withFrame(...)` | removed from commands: `myelin.withClock`, `myelin.withAlliance` |
| `FollowPathCommand.withWheelForces(robot, modules, drive)` | removed from commands: `myelin.withWheelForces(modules, drive)` |
| `FollowPathCommand.continuingFrom(previous)` | removed: automatic. A path that ends still moving leaves its last command, and a path that starts within 0.1 s carries on from it |

On `driveToThenFollow`, `withMovingGoal`, `finishWhen` and `withTolerance` are now about the drawn path's end
(they used to apply to the drive to its start).

## Events

| Old | New |
|---|---|
| `paths.bindEvent(Events.X, command)` | `myelin.on(Events.X, command)` |
| `paths.requireAllEventsBound()` | `myelin.requireAllEventsBound()` |
| `paths.unboundEventNames()`, `paths.eventNames()` | `myelin.unboundEventNames()`, `myelin.eventNames()` |
| `command.withEvents(paths)` | removed: every path fires the library's events |
| `command.onEvent(Events.X, command)` (one command's own binding) | removed: `myelin.on` |
| `paths.eventCommand(name)` | removed (internal) |

## What was loaded

| Old | New |
|---|---|
| `paths.get(Paths.X)` | `myelin.path(Paths.X)` |
| `paths.all()` | `myelin.pathNames()` (then `myelin.path(name)`) |
| `paths.robot()` | `myelin.robot()` |
| `paths.namedPoint(Points.X)` (a `double[]`) | `myelin.point(Points.X)` (a `Translation2d`) |
| `paths.namedPoints()` | `myelin.pointNames()` |
| `paths.pathfinder()` | `myelin.pathfinder()` |
| `paths.buildMillis()`, `fieldMillis()`, `warmUpMillis()` | `myelin.loadMillis()` (building the paths plus the field, whose time includes the warm-up) |
| `paths.requireNames(Class)` | removed from the public API: `Myelin.load` runs the check itself |
| `paths.loadField(...)`, `pathfinder(String)`, `widePathfinder()`, `widePathfinder(String)`, `footprintNames()`, `hasFieldFile()` | not public |
| `PathLibrary.SUFFIX`, `FIELD_FILE`, `PROJECT_FILE`, `PROJECT_SCHEMA`, `NAMES_CLASS`, `DEFAULT_FIELD_LENGTH`, `DEFAULT_FIELD_WIDTH`, `OPEN_FLOOR_METERS` | not public |
| `PathLibrary` | not public: `Myelin` |

## Driving by hand

| Old | New |
|---|---|
| `new DriveLimiter(paths.robot())` | `myelin.driverAssist()` |
| `limiter.reset(measuredVelocity)` | `assist.reset()` (it reads the velocity itself) |
| `limiter.limit(wanted, dt)` + `limiter.wheelForces(modules, heading)` + `drive.driveFieldVelocity(v, fx, fy)` | `assist.drive(wanted)` |
| `new RailDrive(followerConfig)` | `myelin.driverAssist()` |
| `assist.reset(measuredVelocity)` | `assist.reset()` |
| `assist.onRail(rail, pose, driver, maxSpeed, dt)` + `wheelForces` + send | `assist.driveOnRail(rail, driver, maxSpeed)` |
| `assist.towardPiece(pieces, pose, robotToIntake, driver, maxSpeed, dt)` + `wheelForces` + send | `assist.driveTowardPiece(pieces, robotToIntake, driver)` |
| `assist.towardPiece(..., maxSpeed, dt, eagerness)` | `assist.driveTowardPiece(pieces, robotToIntake, driver, eagerness)` |
| `assist.wheelForces(modules, heading)` | removed: sent for you when `myelin.withWheelForces` is set |
| `assist.wanted()`, `assist.chosenPiece()` | unchanged |
| `RailDrive.choosePiece(pieces, intake, driver)` | removed (unused): `frc.team5712.path.follow.PieceAssist.choose` |
| `RailDrive.rail(point, direction)` | `Rail.through(point, direction)` |
| `frc.team5712.path.follow.Rail` built from doubles in robot code | `frc.team5712.myelin.Rail`: `Rail.through(Translation2d, Rotation2d)`, `Rail.between(Translation2d, Translation2d)`, `.withHeading(Rotation2d)`, `.withEnds(start, end)`, `.withPullIn(share)`, `.asWritten()`, and getters (`point()`, `direction()`, `heading()` as an `Optional`, `startMeters()`, `endMeters()`, `pullIn()`) |

Things to know:

- A test that called `RailDrive` or `DriveLimiter` like a function (pose and `dt` in, velocity out) now needs a
  fake robot: `Myelin.load(dir, null, () -> pose, () -> velocity, v -> sent = v).withClock(() -> time)`, then
  `myelin.driverAssist()`. Precision-Drive's `TestRobot` does this.
- Each call now **sends** the command (velocity, and wheel forces if `withWheelForces` is set) and returns the
  velocity it sent, for logging. Robot code no longer works out `dt`, fetches the forces or calls the drivetrain.
- `maxSpeed` is gone from the piece assist: it was never used.
- A `Rail` is written for blue and turned for red when the assist is reset (what Precision-Drive's
  `Rail.forAlliance()` did). `rail.asWritten()` turns that off.
- A new `Rail` pulls on as fast as the robot can, as `follow.Rail` did. Precision-Drive's own `Rail` defaulted to
  `DriveTuning.RAIL_PULL_IN`: it now has to say `.withPullIn(DriveTuning.RAIL_PULL_IN)`.
- The driver assist is in the robot's own frame, corner origin or not: it reads the pose as the robot writes it.
- The loop time is the library clock's (`Timer.getTimestamp()` unless `withClock`), guarded to 0.001 to 0.1 s as
  Precision-Drive's commands guarded it.
- Feed-forward, unchanged from before but worth knowing: plain `drive` sends the limiter's own step as the push
  (as `DriveLimiter.wheelForces` did); the rail and the piece assist send the plan's part of it, held to the
  traction limit with its margin (as `RailDrive.wheelForces` did). `driveTowardPiece` with no piece in view is
  the second kind, as `towardPiece` was.

## Unchanged

`TagGoal`, `PieceMap`, `WheelForceDrive`, `PathId`, `EventId`, `PointId` (new package only). Everything in
`core`, `follow`, `plan` and `sim`, except:

| Old | New |
|---|---|
| `PathFollower.bindGoal(goal, smoothingSeconds)` | removed: `bindGoal(goal)` |
| `OnTheFly.withMovingGoal(goal, smoothingSeconds)` | removed: `withMovingGoal(goal)` |
| bench bridge: `"goalSmoothingSeconds"` on `load` and `otf`; `OursV2(goal_smoothing=...)` | removed |
| (new) | `RailFollower.limiterAcceleration()`: the limiter's step, for plain driving's feed-forward |

No longer public (the library's own wiring): `Conversions`, `PathTelemetry`. The telemetry keys under
`/Telemetry/Path/<name>/` and `/Telemetry/PathFollower/` are the same.
