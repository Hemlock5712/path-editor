# CLAUDE.md

Myelin: team 5712's path editor and swerve path follower. Read `README.md` first; `lib/README.md` ("How it works")
is the design as built, `TODO.md` is the open work, `RESEARCH.md` is what to try next in the controller.

## The pieces, and what must stay in step

| Folder | What | Check it with |
| --- | --- | --- |
| `lib/` | Java library (WPILib 2027.1-1.0-beta, JDK 25): the follower, the files, and reading a built path. `rust/` builds the paths, so nothing runs without its library. Robot code imports `src/commandsV3` or `src/commandsV2` (the same class names, one jar each) and what they share, `src/wpilib` | `lib/gradlew -p lib check` |
| `editor/core/` | What the editor is built on: `rust/`'s path maths in the browser (`src/rust.ts`; the TypeScript only reads its arrays), and TypeScript ports of the path files, the follower and its simulator. Must reproduce `fixtures/` exactly | `cd editor/core && npm test` |
| `editor/app/` | The editor (React + Vite) | `cd editor/app && npm test` (`npm run e2e` drives Edge) |
| `editor/mcp/` | Myelin in Claude: an MCP server that finds cycles with the editor's own code (`editor/app/src/plan/`, shared with the Plan page), a live link to that page, a viewer, and saving that asks before replacing | `cd editor/mcp && npm test` (drives Edge) |
| `rust/` | The only path maths and the only planner: the robot (`lib/`'s `Path.build` and `PosePlanner`) and the editor both call it. Must reproduce `fixtures/`. `node tools/build-wasm.mjs` builds it for the browser | `cd rust && cargo test --release`; `node tools/compare_planners.mjs` (browser build = native) |
| `fixtures/` | Test vectors Rust, Java and TS must reproduce, first made by the Java maths Rust replaced. `lib/gradlew -p lib fixtures` writes them again, now from Rust: a changed number is a change in how robots drive | all three suites |
| `bench/` | Python sim that races the follower against PathPlanner, Choreo, BLine | `python bench/matched.py ...`, see `bench/RESULTS.md`; `python bench/compare.py` fetches the newest Choreo, PathPlanner and BLine and races again (`bench/COMPARISON.md`) |
| `docs/` | The vendordep's docs site (Astro Starlight) | `cd docs && npm run build` |
| everything | Editor authors paths, Java follower drives them in sim | `node tools/e2e.mjs` |

Build Java with `JAVA_HOME=C:/Users/Public/wpilib/2027_alpha7/jdk` (the alpha-7 installer's JDK 25; WPILib itself comes from its web maven).
On Mac and Linux it is `~/wpilib/2027_alpha7/jdk`, or any JDK 25, and Playwright drives its own Chromium, not Edge.
`.github/workflows/suites.yml` runs the quick suites on Ubuntu for a pull request, and all but the bench's on all three when run by hand.

- A change to the path maths goes in `rust/` only, with fixtures regenerated. A change to how a path is *read* at a
  distance or time goes in `rust/`, `lib/` and `editor/core/` (`geometry.ts`, `heading.ts`, `profile.ts`).
- A change to the numbers Rust and Java or the browser pass each other needs a new `LAYOUT` (`rust/src/robot_link.rs`,
  `RustLibrary.java`).
- A claim about speed or accuracy is measured on the bench before it goes in a README or on a robot.
- **Never change a published vendordep version** (robot projects cache it): publish a new one. See
  `lib/README.md`, "The vendordep".
- The robot-facing API is `frc.team5712.myelin`; renaming anything there needs a `lib/MIGRATION.md` entry.

## Who uses it

**A change to the vendordep also goes into Hemlock5712/Precision-Drive-2027, team 5712's robot code, and is tested there.**
After publishing a version, replace its `vendordeps/Myelin.json` in the first step that has it (step 7) and merge that
forward through every later step's branch. Turn or rename whatever `lib/MIGRATION.md` lists, in the step where that code
first appears. Build every step, then run both autos, the rail and the hub tag in sim on red, blue and unknown.

## Writing style

Docs and comments here are plain and short: say what the code does and the number behind it. Delete a `TODO.md`
item when it is done.
