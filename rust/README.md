# rust: the path maths and the planner in Rust

A port of `lib/`'s `path.core` (spline, geometry, heading, speed plan) and `path.plan` (`Pathfinder`), and the planner
robots use for on-the-fly paths, `PosePlanner` (below). Followed paths are still built in `lib/`, and the editor still runs
`editor/core/`. Not ported: `PathFollower`, `OnTheFly`, reading path, robot and field files, the simulator.

| What | Command (in this folder) |
| --- | --- |
| Tests: every path and plan in `../fixtures`, to 1e-9 (all but one match to the last bit) | `cargo test --release` |
| Time the planner | `cargo run --release --example plan_bench -- ../fixtures/plan/field_2026.json [plans] [warm-up]` |
| The same plans in Java | `java -XX:+UseSerialGC -cp ../lib/build/libs/pathcore.jar frc.team5712.path.tools.PlanBench ../fixtures/plan/field_2026.json [plans] [warm-up]` |

Time the planners on a Systemcore (builds, copies to `~/myelin-bench`, runs): `../tools/robot_bench.ps1 <address>`, in
PowerShell, after `rustup target add aarch64-unknown-linux-gnu`. It needs WPILib 2027 installed for the compiler.

Both benches print the sum of the planned times as `check`. On the default 5,000 plans Rust's is 0.001 % below
Java's: `Math.hypot` and a plain square root differ in the last bit, which changes a few borderline refits. With
the square root in Java the two are equal.

## Timings

2026-12-21, a 2-core x86-64 cloud machine, Java 21 with the serial collector, one run of three alike. Not measured
on a Systemcore. "Java, tuned" is a scratch copy of `lib/` with the three changes below; it is not in the repo.

| Milliseconds per plan | Java (`lib/`) | Java, tuned | Rust |
| --- | --- | --- | --- |
| Warm (3,000 plans first): median | 0.65 | 0.26 | 0.22 |
| Warm: 99th percentile of 5,000 | 4.4 | 1.5 | 1.2 |
| Warm: worst | 24 | 12.6 | 12 |
| After 80 plans, about what `Myelin.load` warms up with: worst of the next 100 | 6.5 | 3.0 | 1.7 |
| First plan in a new process | 13-19 | 11-17 | 0.23-0.33 |
| Building the graph at boot | 24 | 24 | 0.6 |

What made it faster, none of which needs Rust:

1. a plain square root for `Math.hypot`, which is most of `lib/`'s planning time;
2. an obstacle is measured exactly only when a cheap lower bound says it could matter (`ConvexPolygon::separation`);
3. the last smoothed curve is kept for the speed plan instead of being built twice.

The worst plans are slow because their paths are wrong: one of them drives 149 m for a 6 m route.

## The new planner

`PosePlanner` (`pose_planner.rs`, `pose_map.rs`) plans robots' on-the-fly paths and the editor's Route around in place of `Pathfinder`. The old one finds a route for a circle
and then checks the robot's outline; the new one knows at every point which headings fit. Its routes go between 100 to
240 points round the obstacles' corners and through the gaps.

One search finds the routes, which prefer 15 cm of room where that is at most 15 % longer. The first 8 shapes are tested for
15 cm; if none has it, up to 16 for 5 cm, then a few that turn where there is room or stop first. The counts are fixed, not a time
limit, so a log replays the same. Only a start that is still not clear gets every shape.
The grid stops 30 m across, so a robot with no `field.json` still plans.

1,000 match-like drives on each of the 2023 to 2026 fields (`match_plans`, `../bench/fields/match_*.json`), 2026-12-21, on a
Windows PC, both planners in Rust. The 2023 to 2025 obstacles are read off field images, to a few centimetres.

| | `Pathfinder` | `PosePlanner` |
| --- | --- | --- |
| Called clear but hits something | 565 | 0 |
| Says it isn't clear | 9 | 0 |
| Median, 99th percentile, worst, ms | 0.27, 1.9, 50 | 0.55, 2.7, 7.4 |
| Start-up, ms | 1 | 75 to 155 |

The times are from `compare_planners` on a quiet PC (Ryzen 7 5800H, 2026-12-22), and repeat within a few percent; with other
programs busy they double or triple. Not timed on a Systemcore. Its Cortex-A76 ran another planner 4.5 to 7 times slower than
a desktop Ryzen 9 7950X (VAMP, `../RESEARCH.md`).

The same 4,000 drives, followed by the real `OnTheFly` and `PathFollower` on the simulated drivetrain (`DriveSurvey` in
`lib/`, 2026-12-22). Not driven on a robot yet.

| | `Pathfinder` | `PosePlanner` |
| --- | --- | --- |
| Finished | 3,999 | 4,000 |
| Hit something by over 5 mm | 576 | 0 |
| Touched something, up to 5 mm | 64 | 20 |
| Planned again on the way | 101 | 0 |
| Total time, s | 13,141 | 11,695 |
| Furthest off the path, 99th percentile, mm | 482 | 104 |

A moving robot needs care at the start, so the planner:

- goes straight on for 0.07 s before the path bends, about as long as the drive takes to respond;
- brakes at up to 0.7 of the traction limit at the start, only if the usual 6 m/s² leaves no clear way to go or braking
  straight ahead at it would come inside the margin;
- stops at a corner that turns back with a radius under 8 cm, so the follower can't mistake one side for the other.

A few plans still start slower than the robot is going: it is too close to something to slow down in time.

With a mechanism 30 cm out the front, 1,514 drives: 50 hit something, against 243 for `Pathfinder`. Most of the 50 begin or
end within about 2 cm of an obstacle. The rest are fast starts beside something and tight corners. 41 of them were called
clear: a path may come as close as its start or goal already is.

### From Java

`plan/PosePlanner.java` calls this crate (`src/robot_link.rs`) through Java 25's foreign-function API, so there is no C in
between. One call a plan, into buffers that are kept. The finished path comes back as numbers and Java works nothing out
again. A panic is caught and becomes a Java exception. `cargo build --release` makes the library,
`target/release/myelin_core.dll` (`libmyelin_core.so` on the Systemcore). The vendordep carries it for
the Systemcore and Windows (`lib/README.md`, "The vendordep"); elsewhere robots' code warns and uses `Pathfinder`.

### From the browser

`node tools/build-wasm.mjs` builds the crate for `wasm32-unknown-unknown` into `editor/core/wasm/` (not in git; 340 KB, 120 KB
compressed), and `editor/core/src/rust.ts` calls the same `robot_link.rs` functions as Java. `src/browser_link.rs` adds the path maths (a whole path in, its
arrays out), the robot's gaps to the obstacles along a path (`clearance.rs`), the editor's optimiser (`optimiser.rs`), and memory
for the arrays and the message after a panic. The editor's Route
around plans with it, in a worker (`editor/app/src/compute/route.ts`, `routeWorker.ts`).

`node tools/compare_planners.mjs` plans 5,000 drives in the native library and in WebAssembly: 1,000 on each of the match fields above and
250 more on each with a mechanism 30 cm out the front. All 8.9 million numbers were the same, bit for bit (2026-12-22, Windows, Node 22).

## Notes

- `maths.rs` has its own sin and cos, the original fdlibm ones, to match Java's `StrictMath` and V8 bit for bit.
  The `libm` crate's differ in the last bit now and then.
- Bad input is an `Err`, not a panic. `robot_link.rs` catches any panic there still is: it would end the robot program.
- Builds for the Systemcore (`aarch64-unknown-linux-gnu`); not timed there yet.
