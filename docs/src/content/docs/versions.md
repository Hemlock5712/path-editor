---
title: Versions
description: Which Myelin goes with which WPILib, how to update, and what changed in each version.
---

To update, replace Myelin's file in the robot project's `vendordeps` folder with the newest one and build:
[Myelin.json](https://hemlock5712.github.io/Mylein/vendordep/Myelin.json) on Commands v3, or
[Myelin-CommandsV2.json](https://hemlock5712.github.io/Mylein/vendordep/Myelin-CommandsV2.json) on
Commands v2. A published version never changes, so a fix always has a new number.

The files moved on January 1, 2027. If Gradle can't download Myelin, your file has the old address: replace it with one of these.
beta-6 and earlier still work from the new address: change `path-editor` to `Mylein` in the file you have.

| Myelin | WPILib |
| --- | --- |
| 2027.0.0-beta-1 and later | 2027.1-1.0-beta |
| 2027.0.0-alpha-1 to alpha-9 | 2027 alpha 7 |

The number after `beta-` counts Myelin's own releases. It does not match WPILib's.

## What changed

| Version | What changed |
| --- | --- |
| 2027.0.0-beta-8 | A robot that starts behind its path speeds up on the way to the start and drives through it, where it crept there at about 0.3 m/s. One that is knocked off its path lands on the wrong part less often, where two parts run close together. Robot code needs no change. See [start off the path](/guides/follow-a-path/#start-off-the-path). |
| 2027.0.0-beta-7 | **An event with no command stops the robot code as it starts**, and the error names it. Take `requireAllEventsBound()` off the end of your `on` chain: the library checks by itself. If some events are meant to have no command, call `myelin.allowUnboundEvents()`. See [events](/guides/events/). |
| 2027.0.0-beta-6 | **`Myelin.load` takes one more thing:** `drive::setPose`, after `drive::getPose`. An auto now sets the robot's pose to its start, so take out your own `setPose` before one, or turn off its **Reset pose** in the editor. `addAutos` puts every [auto](/guides/autos/#run-it-on-the-robot) on the Driver Station's list, and `buildAutoChooser` makes a [dashboard chooser](/guides/autos/#on-commands-v2) on Commands v2. `startPose` gives where an auto or a path starts. The first path after boot starts quicker. The [log](/guides/telemetry/) holds the plan as structs, which files drove, and an auto's steps. |
| 2027.0.0-beta-5 | Paths and poses are for red, on the left half of the field, and turned for blue. Drawn paths and named points from before are turned as they load. **Poses typed in robot code are not:** write `(x, y, heading)` as `(-x, -y, heading + 180°)`. An unknown alliance counts as red. A path saved in the editor since 2026-12-28 needs this version. It also plans turns with all four wheels' grip, and `withFeedforwards` sends each wheel's [ramp](/setup/wheel-ramp/). |
| 2027.0.0-beta-4 | The code is the same on Commands v2 and v3. On v2, replace `Myelin.json` with [`Myelin-CommandsV2.json`](/start/#1-install-it), then rename `MyelinV2` to `Myelin` and `PathCommandV2` to `PathCommand`. Nothing changes on v3. |
| 2027.0.0-beta-3 | Adds [autos](/guides/autos/): `myelin.auto(...)` runs one drawn in the editor. With `withWheelForces` or `withFeedforwards`, a robot whose goal moves mid-drive no longer stops about 8 cm short and waits there for seconds. Robot code needs no change. |
| 2027.0.0-beta-2 | Adds `MyelinV2`, for robots on Commands v2. Nothing changes for code on Commands v3. |
| 2027.0.0-beta-1 | The first for WPILib 2027.1-1.0-beta. Poses start at the center of the field, so `withCornerOrigin` is gone. |
| 2027.0.0-alpha-5 | The tag filter, the game-piece filter, the intake assist and the rail are no longer in the library: they are [robot code](/robot/tag-alignment/) a team owns and tunes, so code that calls `TagGoal`, `PieceMap`, `Rail`, `driveOnRail` or `driveTowardPiece` does not compile against it. The follower's settings are read from the [robot file](/files/robot-file/#follower)'s `"follower"` section, which the editor's preview reads too, and nine numbers that were fixed are now settings. `myelin.withStatusListener` hands each loop of a running path to robot code to log. |
| 2027.0.0-alpha-4 | A robot file with no spin limits now plans to the limits the follower applies (540°/s, 720°/s²). Before, a turn that finished at the end of a path swung the heading about 28° past and back. No API change from alpha-3. |
| 2027.0.0-alpha-3 | The smaller API these pages describe: one `Myelin` object, in the package `frc.team5712.myelin`. Code written for alpha-2 does not compile against it. Save the project in the editor once to regenerate `PathEditorNames`. |
| 2027.0.0-alpha-2 | Adds `RailDrive.towardPiece(..., eagerness)`, so a team can set how hard the intake assist turns the driver. |
| 2027.0.0-alpha-1 | The first published version. It stays available. |
