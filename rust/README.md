# rust: the path maths and the planner in Rust

A port of `lib/`'s `path.core` (spline, geometry, heading, speed plan) and `path.plan` (`Pathfinder`), to find out
whether the planner should move out of Java. Nothing uses it yet: robots still run `lib/`, the editor still runs
`editor/core/`. Not ported: `PathFollower`, `OnTheFly`, reading path, robot and field files, the simulator.

| What | Command (in this folder) |
| --- | --- |
| Tests: every path and plan in `../fixtures`, to 1e-9 (all but one match to the last bit) | `cargo test --release` |
| Time the planner | `cargo run --release --example plan_bench -- ../fixtures/plan/field_2026.json [plans] [warm-up]` |
| The same plans in Java | `java -XX:+UseSerialGC -cp ../lib/build/libs/pathcore.jar frc.team5712.path.tools.PlanBench ../fixtures/plan/field_2026.json [plans] [warm-up]` |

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

The worst plans are slow because their paths are wrong: see "Planned paths that loop" in `../TODO.md`.

## Notes

- `maths.rs` has its own sin and cos, the original fdlibm ones, to match Java's `StrictMath` and V8 bit for bit.
  The `libm` crate's differ in the last bit now and then.
- Bad input is an `Err`, not a panic. A panic must still be caught at a JNI boundary: it would end the robot program.
- Not built yet for the Systemcore (`aarch64-unknown-linux-gnu`) or the browser (`wasm32-unknown-unknown`).
