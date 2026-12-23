# lib: the path maths and the follower

## How it works

Three steps, in the order of the code: plan a path, follow it, and plan one on the field when there is no
drawn path. Every number below is a library default.

### 1. Plan (`frc.team5712.path.core`, at boot)

`Path.build(spec, robot)` turns the editor's file into a plan, once, in robot init.

1. **The curve.** `QuinticSpline` puts one quintic piece between each pair of waypoints. The pieces meet
   with the same position, direction and curvature, so the robot never has to jerk its wheels at a waypoint.
   `PathGeometry` measures it, so everything afterwards works in metres along the path, `s`.
2. **The heading.** `HeadingProfile` gives the robot's heading at every `s`: hold, or turn to each rotation
   target along the way.
3. **The speed.** `VelocityProfile` finds the fastest speed at every `s` that breaks no limit, with one pass
   forward (how fast can it get here?) and one backward (can it still slow down in time?). The main limit is
   traction, the same rule as Precision-Drive's AccelerationLimiter: `A = 0.9 · min(μg, g·x/h)`, grip or
   tipping, whichever comes first. Speeding up, braking, cornering (`v²κ`) and spinning all share it. The
   motors' torque curve and the wheels' top speed cap it too.

The optimiser in the editor only changes the waypoints' tangents; the planner is the same.

### 2. Follow (`frc.team5712.path.follow.PathFollower`, every loop)

`start()` does no path work. Each `step()`, in the blue frame (red is a flip of the pose in and the speeds
out; the path is never rebuilt):

1. **Where am I on the path?** `s` is the closest point within 0.5 m of the last one (the whole path after a
   shove).
2. **Pick a law.** Near a stopping end (0.3 m, with 2° or less left to turn) it is `driveToGoal`; a turn on
   the spot is `turnOnTheSpot`; otherwise `followPath`:
   - **Along:** read the plan a little ahead, `latencySeconds` (0.05 s, at least one loop) in plan time, so a
     robot that lags is asked for what it needs next. Brake with DriveToPose's law on the distance left:
     `min(plan speed ahead, sqrt(v_end² + 2a(d − vτ)))`. Point the speed along the path's direction ahead,
     which turns the robot into a curve early, as it must.
   - **Across:** P on the distance off the path (5 m/s per metre).
   - **Heading:** the plan's turn rate ahead, plus P on the planned heading (5 rad/s per radian).
   - **Finish (`driveToGoal`):** DriveToPose's stopping law straight at the goal, and the same law for the
     heading: `min(top speed, sqrt(2a(d − vτ)), k·d)`.
3. **One limiter** (`OutputLimiter`): spin acceleration capped, the motors' push capped, then translation
   and spin together held to the traction limit (`A / 0.9`, so feedback has the plan's margin to use).
4. **Events** fire on the loop nearest to passing them; the rest fire at a normal finish.
5. **Finished** within 2 cm and 1°, slower than 5 cm/s, for 0.1 s. A path that ends moving (a rolling end)
   finishes as it passes its end and hands its speed to the next path.

A **moving goal** (`bindGoal`, e.g. a tag or a game piece seen by vision) re-plans the rest of the path when
the goal moves more than 2 cm: one quintic from where the robot is on the path to the goal, ending at the
path's end speed, so an intake path still drives through its piece. The follower takes the goal as given, so hand it one that is already filtered (robot code: Precision-Drive's `TagFilter`): a camera's
centimetre or two of noise each loop otherwise has the robot chasing it.

**Feed-forward.** `commandedAcceleration()` is the acceleration the command just asked for (the limiter's
step, so never past the traction limit). Sent to the wheels as force next to the velocity (mass times it,
shared between the modules; CTRE's wheel force feed-forwards take exactly this), it took a quarter to a third
off the wheel slip on the bench at the same times, and removed the overshoot at the finish: a path planned at
9 m/s² with it slips no more than one planned at 6 without (bench/RESULTS.md). It is the plan's acceleration
(the path's speeding up, slowing down and `v²κ`, and the stopping law's braking), not the difference between
one command and the next, which carries the pose's noise. `WheelForces` does the sum. Each wheel takes the share of the
push that it carries of the weight: a robot speeding up leans back, and a quarter of the push is more than its
front wheels' grip. The follow commands send it once they are told where the modules are:

```java
myelin.withWheelForces(drive.getModuleLocations(), drive::driveFieldVelocity);   // every path command, and teleop

// in the drivetrain (CTRE swerve): the velocity, and each wheel's push in newtons, field-relative
public void driveFieldVelocity(ChassisVelocities velocity, double[] forcesX, double[] forcesY) {
  setControl(follow.withVelocity(velocity)
      .withWheelForceFeedforwardsX(forcesX).withWheelForceFeedforwardsY(forcesY));
}
```

The forces are mass and inertia times the acceleration and nothing else: friction is left to the drive
motors' static gain (kS). Without `withWheelForces` the commands send the velocity alone, as before.

**Settings** (`FollowerConfig`), set in the `"follower"` section of `deploy/paths/robot.json`, which the robot
reads at boot and the editor's preview reads too, so the two follow with the same numbers
(`"follower": { "easeInPerSecond": 8 }`; `myelin.withSettings` still overrides in code, where the editor cannot
see it):

- the gains: `latencySeconds` (measure it on the robot), `crossTrackKp`, `headingKp`,
  `brakeMetersPerSecondSquared` (the traction limit unless set), `easeInPerSecond`, `headingEaseInPerSecond`;
- what finished means: `positionToleranceMeters`, `headingToleranceRadians`, `settledMetersPerSecond` and
  `settleSeconds`, and `finishRadiusMeters` (where the finish takes over);
- the hold at the goal: `holdMeters`, `holdRadians` (once stopped, leave the robot alone until it is this far off;
  at most 0.75× the tolerance);
- when a moving goal counts as moved: `goalMoveMeters`, `goalMoveRadians`;
- when an on-the-fly drive plans again: `replanMeters`, `replanCooldownSeconds`, `goalReplanMeters`,
  `goalReplanCooldownSeconds`.

A key in that section that is not one of these fails at boot. What is left as a named constant in `PathFollower`
is not for tuning (search windows, deadbands of a few millimetres).

### 3. On the fly (`frc.team5712.path.plan`, at go)

`OnTheFly` plans a path from wherever the robot is, then follows it with the same `PathFollower`.

1. **Which headings fit where** (`PosePlanner`, in Rust, at boot). The field is a 5 cm grid, and each cell knows at
   which headings the bumpers fit there with a margin. A few hundred points round the obstacles' corners and
   through the gaps are joined wherever the robot can drive straight between them.
2. **Shortest route.** At go, the start and goal join those points and A* finds the cheapest route.
3. **Round it into a normal path.** Each corner becomes a curve inside its own triangle, so a path is never longer
   than its route, and the turn goes where there is room. The bumpers are swept along it and a corner that
   comes too close is tightened. Then the usual speed plan, at 4 m/s and 6 m/s².
4. **Two margins.** The route prefers 0.15 m of room where that is at most 15 % longer, and the path is tested
   for that first; through a narrow gap it keeps 0.05 m.
5. **Re-plan, don't patch.** Knocked more than 0.2 m off the path, or with a moving goal more than 10 cm from
   where it planned to, it plans again from where the robot is, at the speed it is going.

### Reading the code

About 1,500 lines of code carry the ideas. Read them in this order:

1. `follow/PathFollower.java`: `step()` and its three laws, `followPath`, `turnOnTheSpot` and `driveToGoal`.
2. `follow/StoppingLaw.java` (DriveToPose's law, 28 lines) and `follow/OutputLimiter.java` (the one limiter,
   teleop's too). `follow/WheelForces.java` (the feed-forward) is short and stands alone.
3. `core/VelocityProfile.java`, for the two passes.
4. `plan/OnTheFly.java` (plan, follow, re-plan) and `../rust/src/pose_planner.rs`, which `plan/PosePlanner.java` calls.

The curve maths (`QuinticSpline`, `PathGeometry`, `HeadingProfile`) can be treated as a black box: a distance
along the path goes in, a point, a direction, a curvature and a heading come out. Each file starts with what it
does in plain words.

The rest of this file is the detail and the measurements behind each piece.

## Packages

| Package | What | Depends on |
| --- | --- | --- |
| `frc.team5712.path.core` | geometry, heading and velocity profiles, frame flips, path files | nothing |
| `frc.team5712.path.follow` | `PathFollower`: one controller from path to pose | core |
| `frc.team5712.path.plan` | `PosePlanner`: obstacle-avoiding paths during a match, in Rust (`../rust/README.md`); `Pathfinder`: the older one, for computers without the library; `OnTheFly`: plan, follow, re-plan | core |
| `frc.team5712.path.tools` | `FixtureGen`, `ProfileCli`, `PlanCli`, `BenchServer` (the bench bridge), `DriveSurvey` (drives both planners' paths in the simulator) | core, follow, plan |
| `frc.team5712.myelin` (source set `src/wpilib`) | what robot code imports: `Myelin`, its Commands v3 commands, the driver assist, telemetry | WPILib 2027 |

The core and the follower have no dependencies, so they test in seconds. The core is also
ported to Rust (`rust/`), which the editor builds its paths with.

## Running it (from the repo root)

| What | Command |
| --- | --- |
| Tests (prints timings) | `lib/gradlew -p lib test` |
| WPILib adapter tests | `lib/gradlew -p lib wpilibTest` (or `check` for everything) |
| Regenerate `fixtures/*.json` | `lib/gradlew -p lib fixtures` |
| Build the jar for the bench | `lib/gradlew -p lib jar` (core, follower and tools: `lib/build/libs/pathcore.jar`) |
| Bench bridge | `java -cp lib/build/libs/pathcore.jar frc.team5712.path.tools.BenchServer` (protocol below) |
| Time a pathfinding query (cold, then warm) | `java -cp lib/build/libs/pathcore.jar frc.team5712.path.tools.PlanCli field.json sx sy sdeg gx gy gdeg [vx vy] [--repeat 2000]` |
| Profile a path for the bench | `java -cp lib/build/libs/pathcore.jar frc.team5712.path.tools.ProfileCli my.path.json [--robot robot.json] [--step 0.05] [--grid 0.03]` |
| The editor's core | `cd editor/core && npm install && npm test` |

Gradle 9.4.1 comes from the WPILib permwrapper cache; it runs on the WPILib 2027 JDK (Java 25).
`ProfileCli` prints JSON on stdout: the inputs, `lengthMeters`, `totalTimeSeconds`, and columns
`s, x, y, tangentX, tangentY, curvature, dCurvatureDs, heading, headingPerMeter, velocity,
acceleration, time` (metres, radians, seconds). Exit code 2 with a message on stderr if anything
is wrong. A robot file is optional JSON with any of `RobotConfig`'s fields (see `RobotFile`).

## The vendordep

A robot project installs the library as a vendordep: a jar, `frc.team5712:myelin-java` (the library and its
WPILib commands, without the bench's command-line tools), its sources jar so students can read the code, the Rust
planner, `frc.team5712:myelin-core`, and `Myelin.json` for the robot project's `vendordeps` folder.

**To install it:** put this file in the robot project's `vendordeps` folder (it also needs the Commands v3
vendordep, and WPILib 2027 alpha-7):

    https://hemlock5712.github.io/path-editor/vendordep/Myelin.json

Version 2027.0.0-alpha-9 is there since 2026-12-22. It is alpha-8 with the Rust planner for Macs and desktop Linux as well;
GitHub's Mac and Linux machines plan with it from Java at every change (`.github/workflows/rust.yml`). The 2027 template
builds and passes its tests with it in simulation; it has not run on a Systemcore.

alpha-8 (the same day) is the first whose on-the-fly paths plan in Rust, and `myelin.pathfinder()` became `myelin.planner()`
(lib/MIGRATION.md).

alpha-5 (2026-11-28) no longer has the tag filter, the game-piece filter, the
piece assist or the rail, which are robot code now, so code that calls them does not compile against it
(lib/MIGRATION.md, top); it reads the follower's settings from `robot.json`'s `"follower"` section, and adds
`Myelin.withStatusListener`. Precision-Drive's `library-drive` builds against it from the published address and
passes its 53 tests; the published jar and pom are the built files, byte for byte.

alpha-4 (2026-11-28) stays available, as do the others. alpha-3 (the same day) is the smaller API
(`frc.team5712.myelin`, lib/MIGRATION.md), which code written for alpha-2 does not compile against; alpha-4 has the
same API and plans a robot file with no spin limits to the limits the follower applies (`RobotConfig.spinCapRadPerSec`,
`spinAccelCapRadPerSecSquared`: 540°/s and 720°/s²), where the plan used to take "none given" as no limit and the
heading swung about 28° past the end of a path that finished its turn there. alpha-2 (2026-11-28, which added
`RailDrive.towardPiece(..., eagerness)`) and alpha-1 (2026-11-27) stay available. They are served by GitHub Pages
from this repository's `gh-pages` branch. None of them has run on a robot.

**To publish a new version:** build it with a new `-PvendordepVersion`, add the new
`lib/build/vendordep/maven/frc/team5712/myelin-java/<version>/` and `myelin-core/<version>/` folders to the `gh-pages` branch, and replace its
`vendordep/Myelin.json` and `maven-metadata.xml`. Never change a version that is already published: robot
projects cache it.

**A text file in the maven folder must be committed byte for byte.** Gradle writes the `.pom` with Windows line
endings and its checksum files are of those bytes; with `core.autocrlf` on, a plain `git add` stores it with
Unix ones and the published pom no longer matches its checksums. Add the new folder with
`git -c core.autocrlf=false add` (alpha-5 was; the poms of alpha-1 to alpha-4 were not, and stay as published).

```
lib/gradlew -p lib vendordep
```

runs the tests and writes `lib/build/vendordep/`:

```
Myelin.json                                   the file a robot project copies into vendordeps/
maven/frc/team5712/myelin-java/<version>/     the jar, the sources jar and the pom
maven/frc/team5712/myelin-core/<version>/     the Rust planner, a zip for each platform
```

- `-PvendordepVersion=2027.0.0-alpha-5` sets the version (2027.0.0-alpha-1 unless given).
- `-PvendordepMavenUrl=<url>` is where `maven/` is served from, written into `Myelin.json`. The default is the
  GitHub Pages address above. To try a build on one machine before publishing it, pass a `file:///` URL to
  `lib/build/vendordep/maven/`.
- Publishing is copying `lib/build/vendordep/` to that web address. No task uploads anything.
- It needs cargo with `rustup target add aarch64-unknown-linux-gnu`; the linker is WPILib's.
- `-PrustLibraries=<folder>` adds the planner for Mac and desktop Linux: download both artifacts of the "Rust library" workflow into
  that folder (`osxuniversal/`, `linuxx86-64/`), as alpha-9 was. Without it the
  version has only the Systemcore and Windows.
- A robot project also needs the Commands v3 vendordep (the library's commands are v3) and the WPILib release the
  library was built against (`wpilibVersion` in `lib/build.gradle`; `Myelin.json`'s `wpilibYear` follows it).

Checked 2026-11-27, first with a `file:///` URL and then from the published address: a clean copy of
Precision-Drive's `library-drive` with the source include taken out of its `build.gradle` and `Myelin.json` put
in `vendordeps/` builds and passes its 37 tests (and, from the `file:///` build, drives the "Drive To Pose" auto
in the simulator). The published jar is the same file, byte for byte.

## Design

**Geometry (`QuinticSpline`, `PathGeometry`).** Quintic Hermite pieces between waypoints. Each knot
has a unit tangent (given, or Bessel/parabolic for interior points, mirrored across the chord for
automatic ends) and a curvature κ. A piece's end derivatives are `V = a·d` and `A = a²·κ·n`, so both
pieces meeting at a knot have exactly curvature κ there: **G2 by construction**, whatever κ is.
`a` is the piece's arc-length estimate `chord · h / sin h` (h = half the end turn, capped at π/2)
times the waypoint's `tangentScale`. The knot curvatures minimise `Σ ∫|p'''|² du / L⁵`, one
tridiagonal solve. With these choices, points on a circle give that circle's constant curvature
(to 1e-3). In a prototype, peak curvature came out about 10-25 % lower than with zero or
circle-fit knot curvatures.

Arc length: each piece is split into sub-pieces with 5-point Gauss-Legendre lengths, and inside a
sub-piece `u(s)` is a cubic Hermite interpolant. Sub-pieces are halved until the interpolant is
within 0.01 mm at the sub-piece's middle and halving no longer changes the quadrature. The 16 m
example has 97 sub-pieces (the old code used 16,000 samples). Measured lookup error against an
independent 4,000-step integral: **0.023 mm** worst on the fixture paths, 0.086 mm on 40 random
paths with odd tangents (limit 0.5 mm). Queries by s return the exact spline point, unit tangent,
signed κ and dκ/ds at that `u`. Projection: a coarse scan of the window (5 cm; 10 cm for the global
search) then safeguarded Newton on `(p − q)·T = 0`, clamped to the window.

**Heading (`HeadingProfile`).** θ(s), dθ/ds and d²θ/ds². No targets: hold the starting direction (the default)
or face the direction of travel. Targets (waypoint-relative, as a fraction of the arc between waypoints, or in
metres) are joined by a quintic the short way round, holding the first and last. The spin stops at the first and
last target and where the turn reverses; elsewhere the robot passes a target still turning, at the harmonic mean
of the two stretches' rates, which never overshoots. Face-point zones pull the heading towards a field point,
easing in and out over `blendMeters` inside the zone.

**Velocity (`VelocityProfile`).** Forward and backward passes, O(N), on a 3 cm grid (547 points on the
16 m example), constant acceleration per cell so v(s), t(s) and s(t) are exact between grid points.
The model (also in the class comment):

- traction, for the worst wheel: `√(a² + (v²κ)²) + c·|α| ≤ A`, with `α = a·θ' + v²·θ''`,
  `c = I/(m·r)` and `A` the traction limit, Precision-Drive's AccelerationLimiter's TRACTION_ACCEL:
  `A = tractionShare · min(μ·g, g·x/h)`, a share (0.9 by default) of whichever comes first, the tread's grip or
  tipping over.

  The defaults are SDS MK5 Spike Grip (μ 1.5), the centre of mass 0.2 m up (to be measured) and
  modules at ±0.29 m (x = 0.29 m), giving 12.8 m/s² (tipping first). With Joe's ±0.254 m modules it is
  11.2 m/s². The other robot-file keys are `frictionCoefficient`, `centerOfMassHeightMeters` (0 = no
  tipping limit), `tractionShare` and the optional `tipDistanceMeters`. The last is min(|module x|,
  |module y|), one value for every direction, and defaults to a square base's `moduleRadiusMeters / √2`.
  `tractionLimit()` says which binds, grip or tipping. An older file's `tractionRule` is ignored. The
  limiter (below) allows `A / tractionShare`, the limit without its margin;
- motors, speeding up: `a + c·|α| ≤` the Kraken X60 FOC push at the fastest wheel's speed
  `v·(1 + r|θ'|)` (12 V minus back-EMF, capped by the stator limit). The sideways `v²κ` comes from
  tyre side-grip, not torque. Braking: only the stator limit;
- wheel speed: `v·(1 + r|θ'|) ≤ v_wheel` (the motor's free speed unless set);
- path, zone and spin caps (`v·|θ'| ≤ ω_max`), and start and end speeds.

`|α| ≤ |a||θ'| + v²|θ''|` gives a closed form for the largest |a|. Each step keeps the limits at
both of its grid points via a two-round fixed point that keeps the answer from below. There's no
smoothing window: curvature is continuous, and the tests check the budget holds at every grid point
(exactly) and between them (within 2 %; the worst spot is inside a fast face-point blend).

**Flipping (`FieldFrame`).** `RED_HALF_TURN`: (x, y, θ) → (−x, −y, θ + π), (vx, vy, ω) → (−vx, −vy, ω).
`RED_MIRROR`: x → −x, θ → π − θ, vx → −vx, ω → −ω. Both are their own inverse. Tests build each fixture
path again from flipped inputs and match the transformed blue plan (position to 1e-8 m, κ with the
mirror's sign, heading, speeds and times to a few parts in 10⁹), then drive a small follower on red
twice, once converting to blue and once on the red-built path: the traces agree to 1e-6 m.

**Files (`PathFile`, `RobotFile`, `Json`).** `*.path.json` with `"schema": 2`, waypoints
(`x`, `y`, optional `tangentDegrees`, `tangentScale`), `rotationTargets` (`waypoint` or `meters`,
`degrees`), `facePointZones`, `constraintZones`, `events` (`name`, and `atWaypoint` or `atMeters`),
path-wide maxima and start/end speeds. Written to 5 decimals with trailing zeros dropped, keys in a
fixed order, one object per line; unknown keys are ignored. Schema 1 files (no events) still read;
writing always gives schema 2. The TS writer prints the same characters: tested on
`src/test/resources/example.path.json`, and on the 40 pseudo-random files in
`fixtures/files/path_files.json`, which `PathFileSamples` and its TS port build from the same LCG
(every key, awkward event names, numbers that need rounding). The robot file may also carry
`bumperLengthMeters` and `bumperWidthMeters`; `RobotFile` ignores them and
`PlannerConfig.fromRobotFile` reads them.

**Fixtures.** `FixtureGen` writes six paths (straight, S-curve, hairpin, slalom with a slow zone,
the 16 m auto route, tangent scales with a moving start) to `fixtures/`, each with its inputs and
every quantity every 5 cm in shortest round-trip precision. A Java test fails if they are stale.
**The TS port reproduces all six exactly: worst deviation 0** (the bound is 1e-9). Trig goes
through `StrictMath` in Java and `Math` in V8, both fdlibm.

## The follower

`PathFollower` (`frc.team5712.path.follow`) is one controller from path to pose. Build the path in
robot init, make the follower there too, then `start()` when the path begins, `step()` each loop and
stop when `isFinished()`. `start()` does no path work: no building, no flipping, no copying (a test
counts geometry and profile builds across `start()` and a second of steps, on both alliances).

Each loop, in the blue frame:

1. **Frame.** The measured pose and velocity go into the blue frame through `FieldFrame`; the output
   comes back out. Goals are given in the robot's own frame and converted the same way.
2. **Progress.** `s` is the closest point within ±0.5 m of the last `s`. If that point is more than
   0.5 m away (a shove), the whole path is searched too and the nearer answer wins.
3. **Along the path.** The plan is read one latency (50 ms) ahead *in plan time*:
   `s⁺ = s_plan(t_plan(s) + τ)`. That is what gets a robot off a standing start, where the profile
   says 0 m/s. The speed is `min(v_plan(s⁺), sqrt(v_end² + 2·a·(d − v·τ)))`, which is DriveToPose's
   brake on the distance left `d`. The speed points along the tangent at `s⁺`, so the command turns
   into a curve early by `v²κτ`: the curvature feed-forward. On a path that starts moving (a rolling
   hand-over), the read-ahead grows from 0 to `τ` over the first 0.3 s. The last path's command led into its own
   end, not into this one speeding up, and taking the lead `a·τ` in one loop slipped all four wheels at the
   hand-over (bench three_piece_chain: wheel slip 600 → 330 ms, same time).
4. **Across the path.** P on the cross-track error (5/s), pushing along the normal at `s`.
   After a shove that is all there is: the robot is steered back onto the path where it is. (On-the-fly
   paths plan again instead, round the obstacles.)
5. **Heading.** Feed-forward `v·dθ/ds` at `s⁺`, plus P 5/s on the planned heading at `s`.
6. **Near the end** (0.3 m to go, and no more than `TERMINAL_TURN_RADIANS`, 2°, left in the plan's
   turn), the reference becomes the goal pose and DriveToPose's law takes over: `min(v_max, sqrt(2a(d − vτ)), k·d)` straight at the goal, and the same law for heading. The
   ease-in line `k` is 12/s, against DriveToPose's 6/s. The bench sweep picked that value on its
   tuning seeds, and it sits inside the swept range. Both
   laws brake on the same distance at the robot's traction limit (`brakeMetersPerSecondSquared` NaN, the
   default), so the hand-over has no seam. A fixed 6 m/s² made the robot brake early, and arrive late, on
   paths planned harder than that.
7. **One limiter.** Every output goes through `OutputLimiter`. It caps spin acceleration, then caps
   the motors' push at the fastest wheel's speed when speeding up. Then `|a| + c·|α| ≤ A`
   (c = I/(m·r), the profile's model), scaling translation and spin together. Here `A` is the plan's
   traction limit without its 10 % margin, `A / 0.9`: 7.2 m/s² for the defaults, the onset where the light
   wheels let go. The plan keeps the margin and feedback has the rest. With the limiter at the
   plan's own limit, the fixture auto route strayed 9.3 cm where the plan used all of it. At `A / 0.9` it
   strays 2.4 cm. The old split had the same shape: the plan used μ 0.7 and the limiter 1.0, on a 1.15 floor.
8. **Finished.** Within 2 cm and 1°, measured slower than 5 cm/s, held 0.1 s. A rolling end (end
   speed above 0) never stops: it finishes as the robot passes the end, and `endCommand()` is the
   velocity to hand to the next follower (`start(..., handedCommand)`).

The other pieces:

- **Moving goal.** `bindGoal(Supplier<Optional<Pose>>)` binds the end of the path. When the goal
  moves more than 2 cm or 2°, the rest of the path is planned again: one quintic piece from the robot's
  progress to the goal, joining with matching position, tangent and curvature, starting at the planned
  speed and ending at the path's end speed (so an intake path still drives through its piece). The
  heading blends to the goal's. An empty value holds the last goal; the DriveToPose finish drives to the
  latest. The piece knows no obstacles: on-the-fly paths also plan again round them once the goal moves
  more than 10 cm (`OnTheFly`). Latching estimates in the odometry frame is the supplier's job, as in
  DriveToTag.
- **Events.** The path file's `events` are registered when the follower is made; code can add more
  with `addEvent(name, s, action)` and `addEventAtWaypoint`. They fire in order, each on the loop
  nearest to passing it (less than half a loop's progress ahead), so the error is at most half a loop
  of travel either side. Events at the end of a path that stops fire when the robot gets inside the
  finish band (2 cm and 1°), not after it settles. Any that haven't fired by a normal finish fire
  then; `cancel()` drops them. `onEvent(listener)` adds a listener that sees every name (the adapters
  add theirs to map names to commands). `eventNames()` and `eventMeters()` list them in firing order.
- **Turns on the spot.** A path whose two waypoints coincide is 1 mm long, so progress comes from the
  heading: where the planned heading reaches the measured one, never going back. The follower spins
  as the plan does and holds the point.
- **Robustness.** A NaN pose brakes within the limits instead of throwing.

`FollowerConfig` holds the eight settings a team may change: `latencySeconds` (measure it), `crossTrackKp`,
`headingKp`, `brakeMetersPerSecondSquared` (NaN: the traction limit), `easeInPerSecond`,
`headingEaseInPerSecond`, `positionToleranceMeters` and `headingToleranceRadians`. The spin limits are the robot
file's. Every other number is a named constant in `PathFollower` (the 0.5 m search window, the 0.3 m and 2°
finish hand-over, the 3 mm and 0.3° deadbands, widened to `holdMeters` / `holdRadians` once inside them, settled
under 5 cm/s for 0.1 s).
`FollowerConfig.Builder.set(name, value)` sets a setting by its name, which is how the bench passes options.

### Traction: μ 1.5 and tipping

The robot runs SDS MK5 Spike Grip, μ 1.5. Acceleration and cornering are held to a traction limit `A`
(`RobotConfig.tractionMetersPerSecondSquared`): 90 % of whichever comes first, grip or tipping,
`0.9 · min(μ·g, g·x/h)`: 12.8 m/s² for the defaults, 11.2 m/s² with Joe's ±0.254 m modules. It is what
Precision-Drive's AccelerationLimiter uses, so paths plan to the limits teleop drives to (Joe's call: one set of
numbers, in the robot code and the editor alike). The 0.9 is `tractionShare` in the robot file.

The planner's grip circle uses `A`, so the editor's plan is what the robot will try. The follower's output
limiter allows `A / 0.9`, the rule's limit without its margin, so feedback has room.

**On a slippery floor** the follower does nothing special: it has no slip detection. If the robot slips on its
paths, lower `frictionCoefficient` (the floor's real μ) or `tractionShare` in robot.json, and the limiter's 0.9
in the robot code with it. On the bench's slippery floor (μ 0.91 under a plan for 1.5), wheel odometry alone ends
31 cm off; told the floor's μ, 10.6 cm (adaptive grip, removed 2026-10-23, got 7.2 cm). A camera fixes the pose
either way.

### The robot's side (`src/wpilib`, package `frc.team5712.myelin`)

These are compiled against WPILib 2027.0.0-alpha-7 from the installer's offline maven repo
(`C:/Users/Public/wpilib/2027_alpha7/maven`; `-PwpilibMaven=<dir>` points elsewhere). The build
skips them with a warning if the repo is missing.

Robot code imports one package and builds one object. `lib/MIGRATION.md` lists every name this replaced
(2026-11-28).

```java
import frc.team5712.myelin.*;
import static frc.robot.PathEditorNames.*;   // generated by the editor on every save

// in the drivetrain, once
Myelin myelin = Myelin.load(this, this::getPose, this::getFieldVelocity, this::driveFieldVelocity);

myelin.follow(Paths.TO_REEF)                         // a drawn path
myelin.driveTo(new Pose2d(2, 1, Rotation2d.ZERO))    // to a pose, round the field's obstacles
myelin.driveToThenFollow(Paths.TO_REEF)              // to a path's start, then the path
myelin.on(Events.INTAKE_DOWN, intake.lower())        // an event drawn in the editor runs a command
```

| Class | What it is |
| --- | --- |
| `Myelin` | everything in `deploy/paths`, wired to the drivetrain: it builds the commands |
| `PathCommand` | what `follow`, `driveTo`, `driveToMeasured` and `driveToThenFollow` return, with one set of options |
| `DriverAssist` | teleop at the paths' limits: the sticks through the limiter |
| `PathStatus` | one loop of a running path, for robot code that logs its own way (`myelin.withStatusListener`) |
| `WheelForceDrive` | the drivetrain's three-argument drive, for the feed-forward |
| `PathId`, `EventId`, `PointId` | what the editor's generated names implement |

- **Names are constants.** The editor writes `PathEditorNames.java` into the robot project on every save
  (package set in its Settings > Project; `frc.robot` by default): three enums, `Paths`, `Events` and `Points`,
  each constant carrying its exact name and implementing `PathId`, `EventId` or `PointId`. Every method that
  takes a name takes one of these, so a misspelt or renamed path, event or point is a compile error. The plain
  String works too, for a project without the generated file.
- **`Myelin.load(drive, pose, velocity, output)`** builds every `deploy/paths/*.path.json` (with
  `deploy/paths/robot.json` if present) in robot init, loads the field and the named points (see "On-the-fly
  paths on the robot"), and takes the drivetrain once: its mechanism, its pose and field-relative velocity, and
  where to send a field-relative velocity. A bad file fails at boot. `Myelin.load(dir, ...)` does the same for any
  folder. If the project's `PathEditorNames` is compiled in (the package named in `.pathproject.json`), it checks
  every constant against deploy: a stale class (deploy changed and the code wasn't rebuilt, or the other way
  round) fails at boot, naming the missing constants.
- **Options, set once on `Myelin`:** `withWheelForces(modules, drive)` (the feed-forward),
  `withSettings(s -> s.latencySeconds(0.07))` (the follower's `FollowerConfig`, for commands built after it),
  `withMirroredField()` (red is blue mirrored; turned half a turn unless set), `withFootprint(supplier)`,
  `withClock` and `withAlliance` (tests and replay), and `withCornerOrigin(length, width)` (below).
- **The alliance, for robot code:** `isRed()`, `forAlliance(bluePose)` (a blue pose turned or mirrored for
  red) and `driverForward()` (the heading the driver's forward faces), all in the robot's pose frame.
- **`myelin.on(event, command)`** binds an event to a command once, for every path.
  `requireAllEventsBound()` fails if any event the files use has nothing bound; `unboundEventNames()` lists them.
- **`PathCommand`** (Commands v3) runs the follower in its coroutine and forks event commands as children. It
  reads the alliance when it starts and sends zero at the end. A path that ends still moving (a rolling end)
  sends no zero: it leaves its last command, and a path that starts within 0.1 s carries on from it, so paths
  in a sequence hand over by themselves. Its options are `withMovingGoal`, `finishWhen`, `withTolerance` and
  `withFootprint`. `follower()` and `onTheFly()` give the library's own objects, for logging and tests.
- **The corner origin.** The library writes field poses from the middle of the field, +X toward the blue wall
  (WPILib 2027's frame). A robot on a WPILib that still writes them from the blue corner calls
  `withCornerOrigin(fieldLength, fieldWidth)`, and the library converts everything that crosses: the pose and
  velocity it reads, the goals it is given, and the velocities and forces it sends. `AdaptersTest` drives the
  same path both ways and checks every loop's command and forces are the same, turned. The driver assist needs
  no conversion: it works in whichever frame the robot's pose is in.
- **Telemetry** goes out under `/Telemetry/Path/<path>/` in NetworkTables: the phase, progress, the distance
  left, cross-track, the reference and goal (Pose2d structs, the library's field frame) and the events fired. The
  shared `/Telemetry/PathFollower/` table says which path is running (`Active`), its `EventsFired` and the
  `LastEvent`. The editor's live view reads these.
- **To write your own command**, use `frc.team5712.path.follow.PathFollower` (or `plan.OnTheFly`) directly, as
  the bench does: `start()`, `step()` each loop, `isFinished()`. `myelin.path(Paths.X)`, `myelin.robot()` and
  `myelin.planner()` hand over what was loaded.
- `lib/gradlew -p lib nt4Server -Pnt4Port=5810 -Pnt4Seconds=60` runs `Nt4TelemetryServer` (in `src/e2eTest`). It is
  WPILib's ntcore as a real NT4 server, with a `PathFollower` in the library's follow command driving the simulated
  drivetrain in real time and publishing that telemetry, the robot's pose and ntcore's clock. The editor's
  `npm run test:nt4` tests its client against it. Note that `NetworkTablesJNI.now()` is in nanoseconds in 2027,
  while NT4 values carry microseconds on the wire.
- `wpilibTest` runs the commands for real, under an independent scheduler, with the
  desktop HAL natives extracted from the same repo. Commands v3 needs
  `--add-opens java.base/jdk.internal.vm` and `java.base/java.lang`, which GradleRIO adds on a robot.

### Bench bridge protocol (`BenchServer`)

One JSON object per line on stdin, one reply per line on stdout. Errors reply
`{"error": "..."}` and the server carries on. Poses are `[x, y, heading]` (m, rad) and velocities
`[vx, vy, omega]` (m/s, rad/s, field-relative).

| Request | Reply |
| --- | --- |
| `{"op": "load", "path": <path file tree>, "robot": <robot file tree, optional>, "options": {<FollowerConfig field>: number}}` plus optional `"startCurvature"` (fix the first waypoint's curvature, e.g. the last leg's `endCurvature`) and `"modules": [[x, y], ...]` (the module positions: steps then report the wheel forces): builds the path and a follower (robot init) | `{"ok", "lengthMeters", "totalTimeSeconds", "buildMs", "endCurvature"}` |
| `{"op": "reset", "t", "pose", "vel", "frame": "BLUE" \| "RED_HALF_TURN" \| "RED_MIRROR"}`: `start()`, plus optional `"handed": [vx, vy, omega]` (the last path's `endCommand`, for a rolling hand-over; default the measured velocity) | `{"ok", "startMicros"}` |
| `{"op": "step", "t", "pose", "vel"}` | `{"cmd": [vx, vy, omega], "acc": [ax, ay, alpha], "done", "phase", "s", "crossTrack", "micros"}`, plus `"forces": [[fx, fy], ...]` (newtons, field-relative, one per module) after a load with `"modules"` |
| `{"op": "goal", "pose": [x, y, heading] \| null}`: the moving goal's next value (null = no estimate) | `{"ok": true}` |
| `{"op": "geometry", "step": 0.02}`: the built path, sampled | `{"x": [...], "y": [...]}` |
| `{"op": "pathfind", "field": <field file tree>, "start": pose, "vel": vel, "goal": pose}` plus optional `"robot"`, `"options"`, `"margin"`, `"maxSpeed"`, `"maxAccel"`: plans with our pathfinder and loads the result like `load` | `{"ok", "lengthMeters", "totalTimeSeconds", "planMs", "searchMs", "smoothMs", "profileMs", "routeLengthMeters", "straightLineMeters", "startSnapMeters", "goalSnapMeters", "refits", "clear", "minClearanceMeters", "waypoints"}`, plus `"bootMs"` when the pathfinder was (re)built |
| `{"op": "quit"}` | `{"ok": true}`, then exits |

`bench/followers/ours_v2.py` starts one server per bench worker process and keeps it for all that
worker's runs.

## Measured timings

This PC (Windows 11, JDK 25, Node 22), while the bench was running on other cores, so the spread
is wide. The path is the 16 m, 10-waypoint auto route with targets, a face-point zone and a slow
zone.

| | Java | TS (Node) |
| --- | --- | --- |
| Full build (spline + table + heading + profile), warm | 0.19 ms best, 0.2-0.45 ms mean | 0.6 ms |
| First build in a fresh JVM (class loading + interpreter) | 23-65 ms (one run at 150 ms under load) | 51 ms |
| Second build in that JVM (still interpreted) | 1.7-4.6 ms | |
| `Path.sample(s)` | 0.14-0.47 µs | 1.0 µs |
| Windowed projection (±0.5 m) | 0.95-1.6 µs | |
| `PathFollower.step()`, warm (16 m route, red) | 2.2 µs mean, 260 µs worst in 8,300 steps (GC/JIT) | |
| `PathFollower.start()`: warm / first call in a fresh JVM | 12 µs / 1.4 ms (class loading, no path work) | |

The cold number is mostly the JVM loading and linking classes, which every path after the first
shares. See the notes below for what that means for the boot budget.

## Notes on the core

- **Tangent handles are a direction plus a scale,** not handles in metres. `tangentScale`
  multiplies the arc-length estimate on both sides of the knot. That keeps uneven spacing loop-free
  and lets the curvature solve stay linear. The robot's heading is never on a waypoint: put a
  rotation target at that waypoint's index.
- **Distances are table distances.** The u(s) interpolant may stretch s by up to about one part in
  10,000 against the true arc, so finite differences of positions match the unit tangent to 1e-4,
  not 1e-9. Everything (projection, profile, heading) uses the same s, so it is self-consistent.
  An extra Newton step per lookup (five more speed evaluations) would make it exact, if that
  ever matters.
- **The grip model is more conservative than `AccelerationLimiter`'s.** That adds the spin push to
  the translation push for the worst wheel, where the limiter takes the hypotenuse. The speed
  ceiling uses the steady-speed case (a = 0). The bench should decide whether either costs time.
- **A 3 cm grid is within 0.1-0.9 % of a 1 mm grid's total time.** The larger figures are on paths
  with constraint zones, because a zone caps every grid cell it touches (it never starts late).
  Zone ends snap to the grid within a millionth of a cell. Before that, a zone starting exactly on
  a grid point (common on symmetric paths) could cap a different cell on red than on blue.
- **Face-point blends can be fast.** In the auto route the default 0.5 m blend turns the robot by
  over 100° and the profile slows to 0.7 m/s for it (at the old μ 0.7; about 0.9 m/s at μ 1.5). That is correct, but the editor should show
  it and maybe default to a longer blend.
- **Boot time is not a constraint.** The first path costs 23-65 ms in a fresh JVM on this PC
  and about 2 ms each after that until the JIT warms up. The robot waits far longer than that for
  cameras and the field link, so paths are simply built in robot init. The real rule is
  that starting auto does no path work at all.

### Notes on the follower

- **The v²κ feed-forward is the look-ahead tangent.** The drivetrain takes velocity commands, so the
  curvature term is applied by pointing the speed along the tangent one latency ahead. That adds
  `v²κτ` sideways, rather than a separate acceleration feed-forward.
- **Cross-track is P only.** The plan had PD; the bench sweeps never needed the D term, so it went (2026-10-23).
- **The limiter and the plan now share one traction limit** (see below). Before the μ 1.5 change
  the limiter's grip (1.0) sat above the plan's (0.7) so feedback had room.
- **Commands v3 events are forked children,** so they end with the path command unless they finish
  first.
- **The first `start()` in a fresh JVM takes about 1.4 ms of class loading,** but no path work. One
  throwaway start/step in robot init would remove it.

## Pathfinding

Robots plan with `PosePlanner` (`../rust/README.md`, "The new planner"). This section is the older `Pathfinder`, which
the editor's Route around matches and a computer without the Rust library falls back to.

`Pathfinder` (`frc.team5712.path.plan`) is built once at boot from a `FieldMap`. Calling `plan(pose, velocity,
goal)` returns a `PlanResult` whose `path()` is an ordinary `Path` for the `PathFollower`.

**Field file** (`deploy/paths/field.json`; `bench/fields/obstacles_v1.json` is the example and the test resource):
`{"schema": 2, "field": {"length_m", "width_m"}, "obstacles": [{"name", "polygon": [[x, y], ...]}]}`. Metres, in the
WPILib 2027 field frame: origin at the field centre, +X towards the blue alliance wall. Each polygon is replaced by
its convex hull. `FieldMap.read(file)` loads it.

**The field frame and older files.** Until 2026-11-26 the editor and this library put blue at x < 0 (+X towards
red). WPILib 2027 (allwpilib PR 9590) points +X at the blue wall, which is that frame turned half a turn. Files
say which they are in, and an older one is turned `(x, y, heading)` to `(-x, -y, heading + 180°)` when read, here
and in the editor:

| File | In the 2027 frame | Turned when read |
|---|---|---|
| `*.path.json` | `"schema": 4` | schema 1 to 3 |
| `field.json` | `"schema": 2` | no `schema` |
| `.pathproject.json` (named points) | `"schema": 2` | schema 1 |

The installed WPILib the build uses (2027.0.0-alpha-7) and alpha-8 still have the old corner origin: a robot on
either has to convert what crosses between it and the follower, until a WPILib release has PR 9590: poses in
(the measured pose, moving goals) as `(L/2 - x, W/2 - y, heading + 180°)`, and velocities, in and out, as
`(-vx, -vy, omega)`.

**Boot.**
- Each obstacle is grown by the bumpers' half-diagonal plus `marginMeters` (default 5 cm), so the result is safe
  in any heading.
- The grown shape is a Minkowski sum with a disc. Each corner's arc is cut into steps of at most 30°, and the arc
  points sit at r / cos(step / 2), so the polygon contains the exact sum and overshoots it by at most 2.3 cm.
- The walls are moved in by the same distance.
- The visibility graph joins every pair of grown corners whose straight segment misses every grown interior
  (Cyrus-Beck clipping, touching allowed). On the bench field: 83 corners.

**Query.**
1. A start or goal inside a grown obstacle, or too close to a wall, is snapped to the nearest free point. The path
   still starts at the robot and ends at the goal, through the snapped points, and the result reports the snap
   distances.
2. Start and goal are joined to the graph, and A* (Euclidean heuristic, lowest index on ties) finds the shortest
   route around the grown shapes.
3. The route's corners become quintic spline waypoints. The first tangent is the robot's velocity direction when it
   is moving faster than 0.1 m/s; the other tangents are automatic. The heading blends from the current heading to
   the goal's.
4. The oriented bumper rectangle is swept every 2 cm with the planned heading. Each stretch closer than the margin
   to an obstacle or a wall gets the route point under its worst spot added as a waypoint, and the spline is
   refit, up to 8 times. Snapped end stretches are not checked.
5. The core `VelocityProfile` is built: start speed = the robot's speed along the path, end at rest, 4 m/s and
   6 m/s² by default.

**Timings** (this PC, `PlannerPerformanceTest` and `PlanCli`, other work running):

| | |
| --- | --- |
| Query, warm, 9.2 m route through six obstacles | 1.9-2.3 ms median (best 1.2-1.6 ms, 95th percentile 4.8-8.1 ms) |
| The same, by part | search 0.08 ms, smoothing and sweep 1.7 ms, profile 0.15 ms |
| Queries on the other three bench routes | 0.47-1.0 ms median |
| First query in a fresh JVM | 17-35 ms on the bench routes (class loading and the interpreter) |
| Boot (grow + graph) in a fresh JVM | 32-135 ms |

The sweep dominates and could be cut, but the warm query is already inside the 5 ms budget. The roboRIO has not
been measured.

**Tests** (`PathfinderTest`):
- shortest-route lengths against an independent hull-wrap calculation (60 random single-obstacle cases), plus a
  straight line, symmetry and a blocked field;
- 300 random start/goal pairs whose routes never enter a grown obstacle;
- 300 random pairs (random headings, a third moving) whose swept bumpers keep the margin on the profiled path
  (34 needed refits, none failed, closest 5.1 cm);
- determinism, snapping, a moving start, the end heading, and file errors.

### Notes on the pathfinder

- **The obstacles are grown by the half-diagonal, for any heading.** The swept check then uses the real heading.
  A heading-aware grow would allow tighter gaps but needs a configuration-space search.
- **Smoothing adds waypoints only.** Tangent magnitudes stay at the core's defaults. Inserting the route point under
  a violation always converges here because the corner-to-corner route itself keeps the margin.
- **Short hops and turns on the spot** plan in the core, not as a special case in the planner (see below).
- **Concave obstacles become their convex hulls,** which is conservative.
- **Not done yet:** dynamic obstacles (the field is static; a moving goal is supported, a moving robot in the way
  isn't). The command wrapper and loading field.json are done: see "On-the-fly paths on the robot" below.
- **Two margins (2026-10-23).** The pathfinder's own margin stays 0.05 m (the editor's Route around and the TS
  port use it). On-the-fly commands also get a second pathfinder at 0.15 m (`PlannerConfig.WIDE_MARGIN_METERS`,
  `OnTheFly.preferring`) and use its plan when its route is at most 1.15 times as
  long; through a narrow gap, or where the wide route would go the long way round, the 0.05 m plan drives. On the
  bench's six fields (240 starts and goals, wheel odometry) runs touching an obstacle went 8 → 3 with no route
  lost, the wide route at most 1.12 times as long (95th percentile time 1.05 times), planning +0.2 ms median.
  Earlier, 0.10 m and 0.15 m alone shut gaps and forced detours up to three times longer; the detour limit and
  the fallback are what make the wider berth safe to use.

### On-the-fly paths on the robot

`Myelin.load()` also loads, from `deploy/paths`:

- `field.json`, the editor's format (`{"schema": 2, "field": {"length_m", "width_m"}, "obstacles": [{"name", "polygon"}]}`).
  It builds the `Pathfinder` (grown obstacles and visibility graph) once, then warms it up with 40 throwaway plans so
  the JIT has compiled it before the first real one. On the desktop that's about 100 ms at boot on the 2026 field, 80 ms of it the
  warm-up. A bad file throws at boot, naming the file. With no field.json the field is empty (walls only) at the
  2026 size.
- The bumper size from `robot.json` (`bumperLengthMeters`, `bumperWidthMeters`).
- The editor's named points (`namedPoints` in `.pathproject.json`).

`Myelin` builds the commands:

```java
Myelin myelin = Myelin.load(drive, drive::getPose, drive::getFieldVelocity, drive::driveFieldVelocity);
myelin.driveTo(new Pose2d(-7.6, 3.1, Rotation2d.k180deg));   // written for blue, turned for red
myelin.driveTo(Points.DEPOT, Rotation2d.k180deg);            // an editor named point (written for blue)
myelin.driveToMeasured(vision::scoringPose);                 // a measured pose, used as given
myelin.driveToThenFollow(Paths.TO_REEF);                     // to the path's start, then the path
myelin.follow(Paths.TO_REEF);                                // the path on its own
myelin.driveTo(goal).withMovingGoal(vision::pieceIfSeen);    // the end follows a moving goal (as given)
myelin.follow("ToScore").withMovingGoal(vision::scoringPoseIfSeen); // a drawn path, its end on vision
```

- **Moving goals on drawn paths.** `follow(name)` is the plain follow command for a
  library path, an optimised one included. It plans
  nothing at go. `withMovingGoal(Supplier<Optional<Pose2d>>)` gives the goal as the
  robot's pose is written (not turned for red), or empty to keep the last one. When the goal moves more than 2 cm or 2°, the
  rest of the path is planned again from the robot's progress to the goal (`PathFollower.bindGoal`), and in the
  last 0.3 m DriveToPose's law drives straight to it. That piece knows no obstacles, so on an on-the-fly path a
  goal that has moved more than 10 cm from where the path was planned to is planned to again, round them
  (`FollowerConfig.goalReplanMeters`, at most every 0.2 s). Either alone falls short on the bench: the re-plan alone
  missed a game piece by 10 cm on a drive-through (a library path has no pathfinder), and the piece alone
  touched an obstacle in 36 of 72 on-the-fly moving-goal runs with a perfect pose. Together: every run
  finishes, none touching (`bench/h2h.py`). The pathfinding e2e suite runs it on blue and red, with the goal seen 8 cm and 3°
  away once the robot is 1.5 m out. The goal is followed as given: hand over one that is already filtered
  (robot code's job). The follower's own averaging of raw estimates was removed on 2026-11-28.

- **Driving to a pose, and to a tag.** These replace Precision-Drive's `DriveToPose`, `DriveToTag` and
  `AccelerationLimiter`. A library with no field file plans on an empty field, so `myelin.driveTo(pose)` is a
  drive-to-pose from anywhere: a few metres off, a few centimetres off, or on the goal already
  (`DriveToPoseTest`).

  ```java
  myelin.driveTo(pose).withTolerance(0.05, Rotation2d.fromDegrees(2));  // what finished means (2 cm and 1° unless set)

  myelin.driveToMeasured(() -> mapGoal)                                 // set off for the field map's spot
      .withMovingGoal(tracker::getFieldGoal)                            // robot code's own filter of the tag
      .finishWhen(tracker::hasLock);                                    // not done until the tag was really seen

  DriverAssist teleop = myelin.driverAssist();                          // teleop: the limiter the paths go through
  teleop.reset();                                                       // when the drive command starts
  teleop.drive(fromTheSticks);                                          // every loop: limits it and sends it
  ```

  - `withTolerance` is on every `PathCommand`, drawn paths included.
  - `finishWhen(condition)` (`PathFollower.finishWhen`): the robot drives to the goal and
    holds it, and the command finishes once the condition is true. Add a timeout in case it never is.
  - `DriverAssist.drive` (`follow/OutputLimiter` underneath) limits to the robot file's traction limit, motors and
    spin cap, and sends the feed-forward for the step it just took when `withWheelForces` is set.

- **What is robot code, not the library** (since 2026-11-28; `lib/MIGRATION.md` has the table). The filter that
  turns a camera's sightings of a tag into a goal, the filter that keeps game pieces between photos, the intake
  assist and the rail are numbers a team tunes over a season and wants to log and replay, and a vendordep has to
  be published again to change one. They are in Precision-Drive's own source (`frc.robot.subsystems.vision` and
  `frc.robot.assist`), built on what stays public here: `OutputLimiter`, `StoppingLaw`, `WheelForces` and
  `FollowerConfig`. The docs site walks through each under "In your robot code". Their bench results are still
  in bench/RESULTS.md ("Game pieces", and the rail's pull-in table).

- **Mechanisms out (footprints).** `robot.json` can name footprints, each the bumpers plus how far a mechanism
  reaches past them on each side (`"footprints": [{ "name": "intakeOut", "frontMeters": 0.3, "retractSeconds": 0.4 }]`,
  `core.Footprint`). In the editor an event can switch the robot's outline to one (`"footprint"` on the event in the
  path file; `"startFootprint"` for a path that starts with it out), and the checks, the optimiser and Route around
  use that outline from the event on, keeping a stowed one for its `retractSeconds`. Following a path doesn't use
  them. `Myelin.load` builds a planner per footprint at boot, and fails if a path names one robot.json
  doesn't have. `myelin.withFootprint(() -> intake.isOut() ? "intakeOut" : "bumpers")` (or the same on one command)
  plans with that outline, read as each command starts. Obstacles are grown by the footprint's far corner, which
  clears it in any heading but can close gaps it fits through nose-first (a 0.35 m intake shuts the 2026 field's
  hub-to-trench gaps), so such a pathfinder also tries a graph grown for the bumpers alone, still sweeping the
  footprint. A route on that graph can run too close for the footprint (an intake facing the hub), so where a refit
  finds the route point itself short of the margin, it pushes the new waypoint straight off whatever is nearest
  until the footprint clears it (`Pathfinder.clearOf`); a bumpers-only plan never needs this and is unchanged.
  A footprint longer one way than the other that still can't get through as its heading blends (too long to cross
  a gap side-on) is smoothed again with each refit's waypoint turned narrow side across the way it's going, nose or
  tail first, whichever is the smaller turn; those headings become rotation targets (and Route around writes them
  into the path as waypoint headings). That pass is kept only if it clears, so it costs nothing when the first does.
  `PlanResult.clear()` is true only when the footprint itself keeps the margin.

- **Planning.** Each command plans when it starts, from the measured pose and velocity, with `OnTheFly` (in `plan`,
  no WPILib). This is the one place path work happens at go: about 0.6 ms median and 3 ms at the 99th
  percentile on the desktop.
  - A start or goal inside a grown obstacle is snapped out.
  - If the robot ends up more than 20 cm off the plan (`FollowerConfig.replanMeters`, e.g. after a hard shove),
    it plans again from where it is, at the speed it's going, at most once per 0.5 s.
    `command.onTheFly().requestReplan()` asks for a re-plan at any time.
- **Hand-over.** `driveToThenFollow` arrives along the path's start direction at the path's start speed. Inside the
  pathfinder, `plan(..., endSpeed, endTangent)` ends the route with a straight approach of 0.5 m plus the braking
  distance. So a path that starts moving gets a rolling hand-over, and one that starts at rest gets a stop.
- **Frames.** It plans in the real field frame, because field.json's obstacles are where they physically are. On
  red, authored goals (poses, named points, a path's start) are flipped with the alliance's frame, read when the
  command starts. `driveToMeasured` and moving goals are taken as given.
- **Telemetry** goes out under `Path/<name>`, like a followed path's, so the Telemetry page draws it:
  - Plan, published again at every re-plan.
  - Each loop's state.
  - The planning figures: PlanOk, PlanMicros, Replans, StartSnap, GoalSnap, MinClearance and PlanFailure.
- **The follower fix this needed.** A rolling end used to finish as soon as the robot was past the end's line. An
  on-the-fly path can start beyond that line, so now the robot also has to be within the projection window
  (0.5 m) of the end. The Java and TS followers both changed. The golden traces didn't change.

The Rust port (`rust/src/pathfinder.rs`) matches this planner. The
check is `fixtures/plan/plans.json` (`PlanFixtureGen`): 13 starts and goals on the 2026 field, to 1e-9.
The planner's trig goes through `StrictMath` (fdlibm) for that.

**The 2026 field** (`fixtures/plan/field_2026.json`) is the editor's default field.json, byte for byte, so the robot,
the editor and the tests use one set of obstacles:

- both hubs (47 in squares);
- both towers (45 in deep, 49.25 in wide, against each alliance wall);
- the four trench supports (the solid part of each trench, between the bump and the lane).

The bumps are drivable (6.5 in ramps), so they aren't obstacles, and the trench lanes are open to robots up to
22.25 in tall. A team whose robot avoids the bumps, or is too tall for the trench, adds them as obstacles in the
editor.

**End-to-end** (`lib/gradlew -p lib e2eTest --tests '*PathfindEndToEndTest'`, report in `e2e/PATHFIND.md`): through
the WPILib adapters on the e2e `SimDrive`, with contact checked against the true pose every 5 ms.

| Scenario | Runs | Passed | Worst clearance |
|---|---|---|---|
| 50 seeded random routes, blue and red | 100 | 100 | 13.1 cm |
| Sideways shove a third of the way in; every run planned again | 10 | 10 | 14.7 cm |
| Path hand-overs, blue and red | 6 | 6 | 18.2 cm |
| Moving named-point goal | 1 | 1 | 16.9 cm |
| A library path whose end moves 8 cm and 3° when the robot is 1.5 m out, blue and red | 2 | 2 | 122.3 cm |

119 of 119 runs.

The shoves are placed where the robot has room to be pushed: a push into an obstacle is contact by the pusher,
which no planner can prevent.

### Short hops with big turns (core)

The heading is tied to s, so a turn that needs more time than the translation slows the translation down. Two
changes make that work for any hop:

- **Bisection in the step.** The velocity profile's step used to solve `v = f(v)` with two fixed-point rounds kept
  from below. Where the budget falls steeply with speed (a fast turn over a few centimetres) the rounds never closed
  and the plan stalled: 0.2 m with an 80° turn could not be built. Now, when the rounds leave a gap, the step
  bisects inside their bracket. It stays O(N); other paths move by about 1e-5.
- **Spin acceleration cap.** `RobotConfig.maxAngularRadPerSecSquared` (optional; +∞ by default, and
  `"maxAngularRadPerSecSquared"` in the robot file) adds `|a·θ' + v²·θ''| ≤ α_max` to the budget and
  `v ≤ √(α_max/|θ''|)` to the ceiling, next to the existing `v·|θ'| ≤ ω_max`.

Every path also gets at least 16 grid cells. Two waypoints at the same place are a turn on the spot, planned on a
1 mm segment (`Path.PURE_ROTATION_METERS`) that ends exactly on the point along the final heading.

With 540°/s and 720°/s² (`ShortHopTest`):

| Hop | Time | Minimum-jerk floor |
| --- | --- | --- |
| 0.2 m, 80° | 0.84 s | 0.80 s |
| 0.05 m, 180° | 1.27 s | 1.20 s |
| 0 m, 90° | 0.90 s | 0.85 s |

Peak spin acceleration is within 1 % of the cap. The TS port matches, with new `short_hop` and `pure_rotation`
fixtures; parity is still exact.

## End-to-end tests

`node tools/e2e.mjs` (from the repo root) authors every test path in the editor with Playwright, saves it
through the editor's own save flow, and runs `lib/gradlew -p lib e2eTest`. That suite (`src/e2eTest`) loads the
folder with `Myelin.load(dir, ...)`, binds every event name to a recording command, and runs each path
through Commands v3, on blue and both red flips, on a simulated drivetrain at 50 Hz (`SimDrive`: 20 ms
latency, 40 ms first-order lag, pose and velocity noise). It also runs each path once more and cancels it
halfway through. The results table is `e2e/RESULTS.md`, and the pass marks are in `Tolerances.java`.
`-Pe2eTrace=<path>` prints one path's run loop by loop.

**Open at the robot's full limits.** The suite authors its paths at 4 m/s and 6 m/s². Planned to the
default robot's own limits (4.1 m/s, 12.8 m/s²) it was 65 of 66 when the suite still ran Commands v2 as
well (66 rows; it is 33 now, and this has not been re-run on them): Slalom (Commands v3, blue) settles 0.52 s
after arriving, against 0.50 s; the other five Slalom runs take 0.36 to 0.40 s. Traced (`-Pe2eTrace=Slalom`),
every hard arrival does the same two things:
- **A ~2 cm overshoot.** Braking at the plan's 12.8 m/s² into a drivetrain that answers in about 70 ms (20 ms
  latency, 40 ms lag, half a loop), the robot reaches the goal still doing ~0.7 m/s, rolls 2 cm past and creeps
  back (~0.25 s).
- **A dither in the last millimetres.** `SimDrive`'s 2 mm pose noise moves the measured error across the
  3 mm stop deadband, and the ease-in (12/s) turns each crossing into a 2–6 cm/s nudge, so the 5 cm/s settle
  check's 0.1 s hold restarts by chance. That luck is the difference between 0.38 and 0.52 s.

Tried and not kept: a slower ease-in (12, 10, 8/s gave 0.52, 0.60, 0.44 s, so no trend); the reaction margin
from the measured speed (no overshoot, 0.36 s, but arrivals up to 0.145 s late: 18 of 66); braking at 90 % of
the plan (no change); stop-deadband hysteresis to 6 mm (worse, 64 of 66: the noise crosses 6 mm too). On the
robot the latency, lag and pose noise are its own, so `latencySeconds` and `easeInPerSecond` are the knobs to
tune there. (The hold below is that hysteresis made wide enough. With 2 mm of noise per axis, a robot standing
on its goal reads more than h off on a share exp(−h²/8 mm²) of loops: 32 % at 3 mm, 1 % at 6 mm, under 10⁻⁵ at
1.5 cm. And leaving a 6 mm hold asks for 7 cm/s, over the 5 cm/s settle check, so each stray exit restarted it.)

**The hold at the goal.** `SimDrive` has no steering, so the dither above stays a few cm/s. In CTRE's swerve sim
(the 2027 template, 50 Hz) it did not: each nudge toward a goal a few millimetres away pointed the modules a new
way, they lagged 40–100° behind their targets and drove 3–6× the asked speed while turning, and that pushed the
robot back out. It grew into a ±4° heading swing; 12 of 60 pick-up-and-score runs took 5.2–10.3 s instead of
4.4 s, and one never finished. So once the error is inside a deadband the finish now holds still until the robot
is `holdMeters` / `holdRadians` off (1.5 cm, 0.75°: about 5× the pose's noise). The width used is at most 0.75× the
finish tolerance, so a robot holding the goal always counts as on it and the path finishes, and at least the
deadbands. A moving goal that moves 3 mm or 0.3° from where the hold was taken ends it, so a camera's estimate
firming up is still driven to. In CTRE's sim, a first version that held to half the tolerance (1 cm, 0.5°) ran
60 of 60 in 4.33–4.57 s, worst finish error 6.2 mm and 0.98° before, 2.5 mm and 0.28° after; the 1.5 cm default
hasn't been run there.

Why a setting and not half the tolerance: the width has to clear the noise, and half a tight tolerance doesn't.
On a rough swerve model (`FinishHoldProbe` on the review branch: lagging, rate-limited steering, wheels pushing
along where the module points), 40 seeds × 3 paths, the p95 time from arrival to finish:

| Tolerance, pose noise | No hold | Half the tolerance | 1.5 cm / 0.75°, ≤ 0.75× tolerance |
| --- | --- | --- | --- |
| 2 cm / 1°, 2 mm / 0.1° | 6.3 s (119 of 120 finish) | 0.80 s | 0.74 s |
| 2 cm / 1°, 4 mm / 0.2° | never (111 of 120) | 1.92 s | 1.08 s |
| 1 cm / 0.5°, 2 mm / 0.1° | 6.9 s (119 of 120) | 1.64 s | 0.90 s |
| 1 cm / 0.5°, 4 mm / 0.2° | never (109 of 120) | never (110 of 120) | 4.78 s (120 of 120) |

The cost is where it stops: the worst finish error at 2 cm / 2 mm noise was 5.1 mm with no hold, 9.1 mm at half
the tolerance and 12.4 mm at 1.5 cm, all inside the 2 cm. A team that needs it closer tightens the tolerance (the
hold follows it down) or lowers `holdMeters` if its pose is quieter. Without the release, a goal refined by 8 mm
while holding finished 8.1 mm off it, and a goal creeping at 2 cm/s lagged up to 10.4 mm; with it, 1.7 mm and
3.2 mm, as with no hold. The e2e suite passes 33 of 33, settling in at most 0.44 s (0.44 s with no hold).

The hold changes the finish, so the follow fixtures changed (straight, short_hop, joe_auto_cusp and
tangent_scales); the TS port reproduces them. The bench's tests pass, but its RESULTS.md numbers were measured
before these changes and haven't been re-run.
