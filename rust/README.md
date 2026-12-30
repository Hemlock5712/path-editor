# rust: the path maths and the planner

The one place paths are worked out: the spline, its length, the headings, the speed plan, and `PosePlanner`, which plans
on-the-fly paths. The robot calls it from Java and the editor from the browser. Not here: the follower, `OnTheFly`,
reading path, robot and field files, the simulator.

| What | Command (in this folder) |
| --- | --- |
| Tests: every path in `../fixtures`, to 1e-9 (all but one match to the last bit) | `cargo test --release` |
| Time the planner on match-like drives | `cargo run --release --example robot_bench -- ../bench/fields/match_2026.json 1000` |

Time it on a Systemcore (builds, copies to `~/myelin-bench`, runs): `../tools/robot_bench.ps1 <address>`, in
PowerShell (7 on Linux), after `rustup target add aarch64-unknown-linux-gnu`. It needs WPILib 2027 installed for the compiler.

It replaced a Java version on 2026-12-22. 5,000 random paths built by both were the same, bit for bit. Building one from
Java took 266 µs against 217 µs (median, a drawn auto route), and the first path in a new program 105 ms against 11: Java
sets up its calls to the library once, at boot.

## The planner

`PosePlanner` (`pose_planner.rs`, `pose_map.rs`) knows at every point on the floor which headings the robot fits at. Its
routes go between 100 to 240 points round the obstacles' corners and through the gaps.

One search finds the routes, which prefer 15 cm of room where that is at most 15 % longer. The first 8 shapes are tested for
15 cm; if none has it, up to 16 for 5 cm, then a few that turn where there is room or stop first. The counts are fixed, not a time
limit, so a log replays the same. Only a start that is still not clear gets every shape.
The grid stops 30 m across, so a robot with no `field.json` still plans.

1,000 match-like drives on each of the 2023 to 2026 fields (`match_plans`, `../bench/fields/match_*.json`), 2026-12-21 and 22, on a
quiet Windows PC (Ryzen 7 5800H). The 2023 to 2025 obstacles are read off field images, to a few centimetres. Then the same
drives followed by the real `OnTheFly` and `PathFollower` on the simulated drivetrain (`DriveSurvey` in `lib/`). The planner it
replaced, a route for a circle checked afterwards, is there to compare; it is in git before 2026-12-22.

| | The one it replaced | `PosePlanner` |
| --- | --- | --- |
| Called clear but hits something | 565 | 0 |
| Says it isn't clear | 9 | 0 |
| Median, 99th percentile, worst, ms | 0.27, 1.9, 50 | 0.55, 2.7, 7.4 |
| Start-up, ms | 1 | 75 to 155 |
| Driven: finished | 3,999 | 4,000 |
| Driven: hit something by over 5 mm | 576 | 0 |
| Driven: touched something, up to 5 mm | 64 | 20 |
| Driven: planned again on the way | 101 | 0 |
| Driven: total time, s | 13,141 | 11,695 |
| Driven: furthest off the path, 99th percentile, mm | 482 | 104 |

The times repeat within a few percent; with other programs busy they double or triple. Not timed or driven on a robot. A
Systemcore's Cortex-A76 ran another planner 4.5 to 7 times slower than a desktop Ryzen 9 7950X (VAMP, `../RESEARCH.md`).

A moving robot needs care at the start, so the planner:

- goes straight on for 0.07 s before the path bends, about as long as the drive takes to respond;
- brakes at up to 0.7 of the traction limit at the start, only if the usual 6 m/s² leaves no clear way to go or braking
  straight ahead at it would come inside the margin;
- stops at a corner that turns back with a radius under 8 cm, so the follower can't mistake one side for the other.

A few plans still start slower than the robot is going: it is too close to something to slow down in time.

With a mechanism 30 cm out the front, 1,514 drives: 50 hit something. Most of the 50 begin or
end within about 2 cm of an obstacle. The rest are fast starts beside something and tight corners. 41 of them were called
clear: a path may come as close as its start or goal already is.

### From Java

`core/RustLibrary.java` and `plan/PosePlanner.java` call this crate (`src/robot_link.rs`) through Java 25's foreign-function API, so there is no C in
between. One call a path or a plan. The finished path comes back as numbers and Java works nothing out
again. A panic is caught and becomes a Java exception. `cargo build --release` makes the library,
`target/release/myelin_core.dll` (`libmyelin_core.so` on Linux and the Systemcore). The vendordep carries it for
the Systemcore, Windows, Mac and Linux (`lib/README.md`, "The vendordep"). Without it `Myelin.load` stops with a message.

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
