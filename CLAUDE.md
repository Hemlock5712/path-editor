# CLAUDE.md

Myelin: team 5712's path editor and swerve path follower. Read `README.md` first; `lib/README.md` ("How it works")
is the design as built, `TODO.md` is the open work, `RESEARCH.md` is what to try next in the controller.

## The pieces, and what must stay in step

| Folder | What | Check it with |
| --- | --- | --- |
| `lib/` | Java library (WPILib 2027 alpha-7, JDK 25). The reference maths; `src/wpilib` is what robot code imports | `lib/gradlew -p lib check` |
| `editor/core/` | What the editor is built on: `rust/`'s path maths in the browser (`src/rust.ts`; the TypeScript only reads its arrays), and TypeScript ports of the path files, the follower and its simulator. Must reproduce `fixtures/` exactly | `cd editor/core && npm test` |
| `editor/app/` | The editor (React + Vite) | `cd editor/app && npm test` (`npm run e2e` drives Edge) |
| `rust/` | Port of the maths, and the planner robots use for on-the-fly paths (`lib/`'s `PosePlanner` calls it, and so does the editor's Route around). The editor builds every path with it. Must reproduce `fixtures/`. `node tools/build-wasm.mjs` builds it for the browser | `cd rust && cargo test --release`; `node tools/compare_planners.mjs` (browser build = native) |
| `fixtures/` | Test vectors both Java and TS must reproduce. Regenerate with `lib/gradlew -p lib fixtures` | both suites |
| `bench/` | Python sim that races the follower against PathPlanner, Choreo, BLine | `python bench/matched.py ...`, see `bench/RESULTS.md` |
| `docs/` | The vendordep's docs site (Astro Starlight) | `cd docs && npm run build` |
| everything | Editor authors paths, Java follower drives them in sim | `node tools/e2e.mjs` |

Build Java with `JAVA_HOME=C:/Users/Public/wpilib/2027_alpha7/jdk`.

- A change to the path maths goes in `lib/` and `rust/` together, with fixtures regenerated. A change to how a path is
  *read* at a distance or time also goes in `editor/core/` (`geometry.ts`, `heading.ts`, `profile.ts`).
- A claim about speed or accuracy is measured on the bench before it goes in a README or on a robot.
- **Never change a published vendordep version** (robot projects cache it): publish a new one. See
  `lib/README.md`, "The vendordep".
- The robot-facing API is `frc.team5712.myelin`; renaming anything there needs a `lib/MIGRATION.md` entry.

## Who uses it

Team 5712's 2027 robot template (Hemlock5712/2027-Template, branch `workshop-template-main` on AydenLo17's fork, PR #7)
loads Myelin as a vendordep: `Drivetrain` builds `Myelin.load(...)` on the logged pose, and its sim tests and
`replayCheck` drive an editor-drawn path on both alliances. A change to the robot API is checked there too.

## Writing style

Docs and comments here are plain and short: say what the code does and the number behind it. Delete a `TODO.md`
item when it is done.
