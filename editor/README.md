# editor: the Myelin editor

| Folder | What |
| --- | --- |
| `core/` | The path maths and planner from `rust/`, built for the browser, and TypeScript ports of `lib/`'s path files, follower and simulator. Reproduces `fixtures/` exactly. |
| `app/` | The editor: React + TypeScript + Vite. Every number it shows comes from `core/`, imported by relative path. |
| `mcp/` | Myelin in Claude: finds the fastest cycles, plays them on the field and saves them. See [mcp/README.md](mcp/README.md). |

## Running it

```
cd editor/app
npm install
npm run dev          # http://localhost:5712
```

`dev`, `build` and `test` first build `rust/` for the browser (`tools/build-wasm.mjs`), so they need
[Rust](https://rustup.rs) and `rustup target add wasm32-unknown-unknown`.

| What | Command (in `editor/app`) |
| --- | --- |
| Production build (typecheck + bundle into `dist/`) | `npm run build` |
| Typecheck only | `npm run typecheck` |
| Unit tests (vitest) | `npm test` |
| End-to-end test (Playwright) | `npm run e2e` |
| The NT4 client against WPILib's real ntcore server (starts the Java harness through gradle) | `npm run test:nt4` |
| Author the phase 6 suite into `e2e/out` (Playwright) | `npm run e2e:author` |
| The whole phase 6 chain (author, then run every path on the simulated robot) | `npm run e2e:full` |
| The core's tests | `cd ../core && npm install && npm test` |

The e2e test builds the app, serves it with `vite preview` and drives the installed Microsoft Edge, so no
browser download is needed. On Mac and Linux it drives Playwright's own Chromium: run `npx playwright install --with-deps chromium`
once. `PW_CHANNEL` (`msedge`, `chrome` or `chromium`) picks another.

Opening a folder in place needs the File System Access API (Chrome or Edge). In other browsers, **Upload**
loads a folder and **Save** downloads a zip to unpack over the robot project.

**Deployed.** Vercel builds `editor/app` (`vercel.json`): `master` is https://paths.frc5712.com and `v2` gets
preview deploys. A clean install builds with
`npm ci --prefix editor/core && npm ci --prefix editor/app && npm --prefix editor/app run build`. The same
deployment serves the library's documentation at `/docs` (built from `docs/` and copied in by
`tools/merge-docs.mjs`; see [docs/README.md](../docs/README.md)) and Myelin for the Claude app at `/myelin.mcpb`
([mcp/README.md](mcp/README.md)). `tools/vercel-install.sh` installs Rust there, and `tools/vercel-build.sh` builds it all. The book icon in the top bar opens it. On the
https site, connecting to a robot needs the browser's permission (see **Live robot**, below).

**Install it as an app.** The deployed site is a PWA. In Edge or Chrome, use **Install app** (or the install
icon in the address bar), and it opens in its own window from the Start menu or the dock. The service worker
(`app/sw-plugin.ts` writes `dist/sw.js` at build time) caches the built app, so once it has been opened it
also opens offline. Opened online, it is always the newest version. One left open looks for a newer one every half hour and
when it is come back to, and then has an **Update** button; until then its own files are kept, so all of it still works
(`src/state/update.ts`, checked by `e2e/update.spec.ts`). `e2e/pwa.spec.ts` checks
that the browser finds it installable and that it reloads with the network off. The worker isn't registered
in development or under test automation. For native file access and NT4 without the browser's rules, see
the desktop app (`editor/desktop/`).

## What it reads and writes

Open the robot project's root folder (the one with `build.gradle`, or `Cargo.toml` for a Rust robot project).
A Rust project's files are in `deploy/paths` instead of `src/main/deploy/paths`, and it gets no
`PathEditorNames.java` (`editor/app/src/io/rustProject.ts`). The editor works in:

| File | What | Read by |
| --- | --- | --- |
| `src/main/deploy/paths/<name>.path.json` | one per path tab, written by `core`'s `writePath` (schema 5, for red; schemas 1 to 4 were for blue and are read as red's version) | `PathLibrary.loadAll()` |
| `src/main/deploy/paths/<name>.auto.json` | one per auto: its paths and commands in order (`"schema": 1`, `editor/app/src/io/autoFile.ts`) | `PathLibrary.loadAll()` |
| `src/main/deploy/paths/field.json` | field size and obstacle polygons (`"schema": 2`; a file without it is read turned half a turn) | `FieldMap.read` |
| `src/main/deploy/paths/robot.json` | the robot (`RobotConfig`'s keys) plus `bumperLengthMeters` / `bumperWidthMeters` | `RobotFile`, `PlannerConfig.fromRobotFile` |
| `src/main/deploy/paths/.pathproject.json` | editor-only: tab order and colours, named points (with their headings, what they are for, and twins) and which waypoints follow them, locked waypoints, linked copies, the blue-frame and enum settings, how long each command takes in an auto's preview, the view | the editor only |
| `src/main/java/<package>/PathEditorNames.java` | the project's names as constants: `Paths` (every path file), `Events` (every event name the paths use) and `Points` (the named points), implementing lib's `PathId`, `EventId` and `PointId`; package set in Robot > Project (`frc.robot` by default). It replaces the old `PathName.java`, which saving deletes | robot code (checked against deploy by `PathLibrary.loadAll()` at boot) |

- **Only changed files are written.** `field.json` and `robot.json` are only created once you edit them.
- **Unknown keys are kept.** That applies to the keys in `field.json` and `robot.json` that the editor
  doesn't edit.
- **Renamed or deleted tabs lose their old file on the next save.** Only files this session loaded or
  saved are removed.
- **What you see is what the robot plans.** Edits are rounded to what the file holds (5 decimals; angles
  to 1e-5°), so the preview is exactly the plan the robot builds from the saved file.

## Layout

The editor is built as an app in a window: no page scroll, its own controls, menus and dialogs. What you use on
every path is on screen; the rest is one click away, in a menu or on the selected item's card.

- **Top bar.** The project (its menu opens, uploads and downloads it, and has help and the docs), the active path
  (its menu has the other paths and this one's settings), the pages (**Draw**, **Plan**, **Review**, **Robot**), undo,
  redo, the command palette (**Ctrl+K**: every command by name, with its shortcut) and **Save**.
- **Draw page.**
  - **Path menu.** One card per path with a small preview: New (from the active path's end, ready to draw), Copy,
    Rename (F2), Mirror and Delete (undoable). A path whose checks found an error has a red dot, a warning an amber
    one. Beside them, the active path's speed limits, start and end speed and heading mode.
  - **Tools (left).** Select, Draw, Named Point, Event, Obstacle, Slow Zone, Heading, Aim At and Measure. Drag them, or press
    Alt+Up and Alt+Down on one, into your own order; this browser remembers it. Right-click them to reset it
    (`state/toolOrder.ts`).
  - **2D | 3D** (top right). 3D shows the simulated robot driving the path (below). It loads in the background once
    the editor is up; its button fills as it does, and opens when it is ready.
  - **Field.** Drawn by the editor: what the bumpers can't go through is lighter with a bright edge, and turns red
    when the path hits it. **View** can show the photo instead, and has the blue view, grid
    snap, robot outlines, the simulated robot, the lists, the charts and Fit.
  - **The card.** Whatever is selected has a card beside it: a point's shows Across, Up, Facing and whether the
    robot drives through or turns to face; the rest is folded under **Lock, name or shape this point**. It steps
    aside during a drag, and stays away for a point just added, until you click the point.
  - **Timeline (bottom).** Speed over time. Drag it to move the clock; drag an event along it; click a point, zone
    or event to open its card. Under it: the checks (the badge lists them), the clearance and what the current tool
    does. To its right: the time, the top speed and **Optimise path**.
  - **Lists** (beside the field, open to start with; the strip on their side collapses them and brings them back): every point, heading, event, zone and named point as rows, the
    optimiser's settings and the sim preview's card.
- **An auto, in Draw's place** (`ui/pages/AutoPage.tsx`). Autos are in the path menu. An open one plays on the field with
  the Plan page's player, in 2D or 3D, over one timeline: its paths as the sim preview drives them, one after another
  (`state/autoRuns.ts`), and its commands for as long as "Takes about" says. A path's time runs to when its command finishes
  on the robot, not to when it arrives, as that is when the next step starts. Paths and stops in order is all an auto is.
  Steps are dragged along the row, and a + between two of them adds one there (`ui/pages/AutoSteps.tsx`).
- **Plan page.** A match on the field, set up by hand, with Claude there when it is wanted (`ui/pages/PlanPage.tsx`,
  [mcp/README.md](mcp/README.md)). The **Claude** button connects to it and has things to ask. Its answer takes the match's place until **Back to match**: the fastest cycles or autos, or what-ifs in a table with the
  reasons they differ. Each plays in 2D or 3D. Planning and setting up are Claude's, with the code in `plan/`.
  **My robot and points** has the year's questions, and the project's named points on the field (`plan/spotEdit.ts`): click the field to add one, drag it to move it, drag its
  handle to turn it, and its card has its name, whether it is for picking up or scoring, and its place. With no
  project open they are kept in the browser. Over an answer, **Edit points** brings them back. With Claude connected, **Points** shows them by name over anything, to talk about. **Add to my paths** makes new paths from a cycle or auto, and never replaces one.
  The match (`ui/pages/Alliances.tsx`, `plan/lineup.ts`) plays teams' autos together by hand, with opponents
  and waits. The teams are picked once, by number or name, or all six from a match in Statbotics' schedule, for auto and teleop alike, with the score each alliance would make
  (`plan/predict.ts`). Each has its own colour ([frc-colors.com](https://frc-colors.com)) where that can be seen and told from the others',
  or else one of ours (`plan/teamColours.ts`), and a click changes it. Names and matches are from [Statbotics](https://www.statbotics.io) (`plan/statbotics.ts`). On the field a team's number is on a red or blue
  plate, as on its bumpers. It needs no Claude: a worker downloads the event from FRC Vision Scout, and the browser keeps what is used of it, 2 to 3 MB.
  **Teleop** (`plan/matchMap.ts`) has no one drive to play, so it draws each team's heat map, shots or trips over all its matches, or only
  those with or without likely defense (`playedDefense` in `plan/teamMap.ts`). The pen (`plan/marks.ts`) draws lines, arrows, circles and rectangles on either half, in the teams' colours too, a pencil
  without turning it on, and Claude draws in pink, which clears by itself.
- **Robot page.** Robot (robot.json), Path defaults (what a new path starts with), Field (size and
  obstacles), Project (the robot project folder, blue flip, the generated names' package), Sim preview drivetrain (latency,
  lag, grip), and Editor (snapping, footprints, the quick start).
- **Draw's 3D view.** The Sim preview's run in 3D: the robot drives the active path on the field, and one
  timeline shows its speed, its events and where the bumpers hit. Drag to look round; Space plays. The
  **Top** camera looks straight down, the way up 2D has the field.
  - **Our 2026 robot** ships with the editor (0.9 MB, `src/run3d/robots/2026.robot`) and drives until another is chosen
    under **Models and motion**. To replace it, pack an AdvantageScope folder:
    `node --experimental-strip-types tools/pack-robot.mjs <folder> editor/app/src/run3d/robots/2026.robot`.
  - **Models** are AdvantageScope's asset folders (`config.json`, `model.glb`, `model_0.glb`…). Choose one with
    **Models and motion**, **Choose a model folder**: it stays on the computer, slimmed in the browser (the 2026 robot goes from 6.5
    million triangles to under a million) and remembered. **Plain chassis** is a swerve
    chassis of the robot settings' size drives on the field picture, its wheels steering and rolling with the run.
    `npm run dev` finds the ones AdvantageScope has on this computer by itself (`advantagescope-dev.ts`).
  - **A robot from CAD** is one `.glb` file: **Choose a robot file (.glb)** (SolidCraft exports it from File > Export). It
    stands on the floor with its drive base (the lowest 25 cm) in the middle; **Its front in CAD** says which side leads.
    It is one piece, so its parts don't move, and the bumper size the checks use is still the Robot page's.
  - **Moving parts.** Each motion says which event moves which part, where to and in how long; **Which part carries
    which** puts a hood on its turret. It is an animation, not the robot's command, and is kept in this browser,
    not in the project.
  - It climbs the bumps, and the timeline shades where no wheel is on the ground (see Sim preview, below).
- **Review page.** The NT4 connection and live data. The connection stays up on the other pages, and a
  switch shows the live robot on the editor's field.
- **Feel.** Number fields scrub when you drag their label (Shift for finer) and step with the arrow keys or
  their steppers. They show 3 decimals for metres, 1 for degrees and 2 for speeds, and every decimal while
  you edit them. Selects, switches, sliders, menus, tooltips (with shortcuts) and toasts are the app's own.
  The field pans with a little inertia and zooms smoothly toward the pointer. Ctrl+wheel, pinch and
  Ctrl +/−/0 zoom the field, never the page. There is no text selection or drag ghost on the app's chrome.
  Motion is 120-180 ms and off with the system's reduced-motion setting.
- **Screenshots.** `npm run screenshots` saves the empty editor, a drawn path, a selected waypoint, Robot
  and Review at 1440×900 and 1280×800 to `app/screenshots/`.

## Features

**Field.**
- The 2026 field, drawn or as a photo, with grid lines every metre, in the WPILib 2027 field frame: the origin at the centre and
  +X towards the blue alliance wall, so red is on the left. Paths are drawn there, for red. A project drawn for blue opens as red's version
  of it, and is saved so.
- Wheel to zoom about the pointer. Drag the empty field, or right- or middle-drag anywhere, to pan.
  **Fit** (F) resets the view.
- **Red/blue view** (A). Paths are always stored for red. The blue view draws them through the
  project's blue frame (a half-turn about the centre, or a mirror; set in Robot > Project), and edits
  made there are converted back to red. Obstacles are physical, so they never flip.
- The path line is the robot's centre, coloured by planned speed. Every waypoint is drawn as the robot
  there (its bumper footprint). Faint footprints between waypoints are optional (every 0.5, 1 or 2 m).
- A one-line hint under the timeline says what the current tool does. A quick start shows on the
  first run; **?** shows it again with the keyboard shortcuts.

**Drawing a swerve path.** A swerve's heading is its own, so a waypoint is a robot pose: a position and,
optionally, a heading.
- **Draw (W) adds points.** Each click on the empty field adds a point after the selected waypoint (between it and the
  next), or to the path's end with nothing selected, and selects it, so clicks carry on from there. Clicking a robot
  selects it. Undoing or deleting the point just added goes back to the one before it. A dashed line and a ghost robot
  show where it goes, with the distance. Robots and knobs still drag. Double-clicking another waypoint's robot puts
  the new point exactly there (a loop auto's end back on its start). **Esc** or right-clicking the field goes back to
  Select; **Enter** does too, with the last point's card open. A project with an empty path, and every new path, opens
  in Draw.
- **Select (V) never adds one on a click.** A click selects what is under it, or deselects. Drag a robot to move it.
  To put a point in the middle of a path, press on the path and drag, or double-click the field to add one after the
  selected waypoint. **Add after** on its card (halfway to the next point, or 1 m past the end) and right-clicking the
  field do that too.
- In both, dragging the empty field moves the view. Each point is its own undo step, and Delete or right-click removes
  one. A new path (**+**) starts with just its start, at the last path's end.
- **Place or select?** The ghost robot shows only where a click places a point. Over a robot or marker it goes, the
  thing lights up, and a label says what the click does ("Select 2"). Of points close together it is the nearest.
  Points on top of each other (within 4 px on screen) share a label ("0, 3"): click again for the one underneath.
  The selected one is the one that drags. Zoom in to take close points apart.
- Drag the knob on a robot's ring to turn it. Headings snap to 15° (hold Alt to turn freely); the
  waypoint's **Heading** field takes a typed angle. Right-click a waypoint for **Set heading…**,
  pass-through, lock and delete.
- A waypoint without a heading is **pass-through** (dashed): the robot blends between the set headings.
  The first and last waypoints always have one. A new end takes the old end's heading, and the old end
  becomes pass-through.
- **Guided adding.** Headings, events, zones and named points are each added in a few steps. A step bar
  over the field says which step is next (the current one lit), Esc cancels, and nothing changes until the
  last step, so the whole thing is one undo step. The tools, the keys, the command palette and the
  lists' **+** buttons all start the same flows:
  - **Heading** (R): click the path, then turn the ghost robot there by its knob (letting go sets it) or
    type an angle. Afterwards, drag its robot along the path, or its knob to turn it.
  - **Event** (M): click the path, then name it. The project's names are offered as
    you type and as one-click chips.
  - **Slow Zone** (Z): click where it starts on the path, then where it ends, then give its top speed
    (and, optionally, its acceleration; blank is none).
  - **Aim At** (T): its start and end on the path, then the point to face. That click snaps to a
    named point or a field element's centre (a hub, say) when it's close; Shift doesn't.
  - **Named Point** (N): click the spot, then its name and (optionally) its heading.
- The path's **Heading between set headings** is *hold* (blend between them: the default) or *face
  travel*. Files from schemas 1 and 2 read as face travel, as they always behaved.
- **=** in an x, y or heading field takes that value from another point, once: it isn't linked.
- Every point on the field is a named point. A new project starts with the field's 8 (depot, outpost, middle, shots), to move,
  rename or delete like any other. A project saved before that has a button for them in the **Named** list.
- Snapping: to named points (a magnet, which also links the waypoint), to a 25 cm grid (**Grid** in the
  tabs row), and to 5 cm with Shift.
- **+** starts a new path where the active one ends, facing the way the robot ends up. A named point's
  **Start a path here** starts one there, linked to it.
- Travel direction is automatic, so clicks alone make a smooth path. In Select, the selected point has a line off each
  side the path runs (one at the start and end, two between). Drag either square to bend the path by hand: its
  direction sets the travel direction, its length the `tangentScale`. The two sides stay in line and the same
  length. A filled square was set by hand and **Optimise path** keeps it; a hollow one is automatic. Double-click a
  square, or press **Reset to auto** in the card, to let it go.
- **Obstacle** (O): click corners, then double-click or press Enter to finish.
- Face points, named points, events (they slide along the path) and obstacles drag too. Each zone has a chip beside its middle (its
  speed limit, or "faces n") that selects it.
- **Removing things.** Hover an event, a heading, a zone's chip or a named point and a small × shows by it
  (the selected one keeps its ×): click it to delete. Right-click any of them for **Delete**; the Delete key
  deletes the selection; every row in the lists has a trash icon. All of them undo.
- **Measure** (L): drag between two points for the distance, direction and Δx, Δy. Its ends snap to
  waypoints and named points, and to 5 cm with Shift.
- Hovering the path shows the stretch under the pointer: which waypoints, its length and the plan's time
  on it.
- **Facing.** **Face next** (the waypoint's card, or its right-click menu) turns a waypoint toward the
  next one (the last one: the way it arrives). **Face target** turns it toward a named point or a field
  element's centre.
- **Poses by field elements.** Double-click a waypoint down beside a field element and a toast offers the
  pose in front of it: square to the element's nearest face, the bumpers 0.45 m off it, facing it
  ("Snap to 0.45 m in front of the blue hub, facing it?"). The elements are the field file's obstacles.
- **Copy and paste** (Ctrl+C, Ctrl+V). With a waypoint selected: a copy of it goes in after the selected
  one, 30 cm on. With nothing selected: the path, pasted as a new path (and its file is put on the system
  clipboard as text, so a path file copied from anywhere pastes as a new path too).

**Waypoints.**
- Add, insert, drag, delete and nudge (arrow keys: 1 cm, or 5 cm with Shift). Q and E turn the selected
  waypoint, heading or named point 5° left or right; with the field focused, Tab and Shift+Tab step through
  the waypoints, and past either end move on to the next control. Typed headings are kept in (-180°, 180°]. **Locked** (the waypoint's
  card, its right-click menu, or **Optimiser settings**) keeps a waypoint where it is whatever the
  optimiser does (a padlock marks it). Pass-through is only about heading: it never fixes or frees a point.
- The path's Global constraints and Start and end state cards set the top speed, the maximum acceleration
  and the start and end speeds.
- Inserting or deleting a waypoint renumbers the waypoint-relative positions of targets, zones and
  events, so each stays on the same stretch of path.

**Heading.**
- Waypoint headings (above), and headings along the path (rotation targets), by waypoint position or
  by metres.
- Face-point zones, with a blend distance. New ones default to a 1 m blend: lib's README notes that
  0.5 m can turn the robot over 100° and slow the plan to 0.7 m/s.
- Constraint zones.

**Named events.**
- Placed on the path by clicking. Each is stored as `atWaypoint` (it stays on its stretch when the path
  changes) or `atMeters`; switch on the event's card.
- The name field suggests every event name already used in the project.
- The card shows each event's distance along the path and its fire time in the plan.
- Event markers on the field and the charts light up as the playback passes them.

**Flip and mirror** (**Mirror** in the path menu, a path's right-click menu, or the palette).
- **Flip** turns a path half-way round the field's centre (the other alliance's version). **Mirror top ↔
  bottom** (y → −y) makes the other side's auto. **Mirror left ↔ right** (x → −x) turns it end to end.
- Everything on the path turns with it: waypoints, headings, tangents, rotation targets and face points.
  Events and zones keep their places along it.
- The result can replace the path itself, be a new path (a copy), or be a **linked copy**. A linked copy
  follows its source: edit the source and the copy is remade, and the copy's own shape can't be edited (its
  named-point waypoints can still be dragged, which moves the shared point). Both cards show a link badge
  with **Unlink**.
- Named points the path uses get **twins** ("Score L" ↔ "Score L (mirror)"), made the first time and reused
  after. The pair stays in step: move either one and the other moves to match, and with it every waypoint on
  it. The point's card shows the twin, with **Unlink**.
- Links between paths, and between twin points, are kept in the sidecar (`.pathproject.json`).

**Named points (linked targets).**
- Field points shared across paths. Link any waypoint to one, from the waypoint's card (pick a point,
  or make one there).
- Moving the point, by dragging it, dragging a linked waypoint or typing, moves every linked waypoint
  in every path, as one undo step.

**Obstacles.**
- Edits the polygons in `field.json`: draw, drag corners, drag whole obstacles, rename and delete
  (on the field, or in **Robot → Field**).
- Each polygon is used as its convex hull, as `FieldMap` does. The editor always writes `field.json`, in
  `FieldMap`'s format, so the robot loads the same obstacles. A project's own `field.json` keeps its own.
- **The 2026 field (REBUILT) by default**, origin at the centre, blue at x > 0. The positions come from WPILib's
  2026 AprilTag layout (`2026-rebuilt-welded`), the sizes from the game manual:
  - **Hubs** (47 in square at x = ±3.645 m). Solid.
  - **Towers** (49.25 in by 45 in, against each alliance wall). Solid.
  - **Trench supports**: the solid part of each trench, between the bump and the 50.34 in lane. The lane
    itself, under the 22.25 in arm, is left free, so a robot under 22.25 in tall can use it. Taller robots:
    add the lanes as obstacles.
  - **Not obstacles**: the bumps (6.5 in ramps at 15°, driven over), the depots (a 1 in barrier) and the
    outposts (part of the wall, which is checked anyway).

**Live checks** (the badge on the field lists them, and they are marked on the path). All of them run on the
core's plan, and each has its fix-it buttons in the list:
- a cusp (the path doubles back, so the robot overshoots and comes back): **Reset waypoint n's curve to
  auto** or **Optimise**;
- a collision: **Optimise**;
- a tight bend: **Slow to … m/s here** (a constraint zone over the bend at its cornering speed) or **Optimise**;
- a turn too sharp for its distance: **Lengthen the blend** of the face-point zone that makes it (or **Edit
  the heading** that does);
- an event or heading off the path: **Snap to the path**; a zone running off it: **Clip to the path**;
- a start or end speed the plan can't hold: **Start at …** or **End at …** the speed it can.

A zone's card also has **Split at the middle**.

- **Tight bend.** The steady cornering speed `sqrt(μg/|κ|)` is under half the path's top speed.
- **Turn too sharp for its distance.** The planned heading slows the plan to under 75 % of the same path
  planned without turning, and by at least 0.3 m/s. The message gives the turn, the distance, and both
  speeds. On lib's example route it reports "turns 128° over 1.54 m … slows to 0.77 m/s".
- **Cusp** (an error). The path reverses direction somewhere: the core's `PathGeometry.cusps` (a speed
  minimum where the direction turns more than 120°; the profile stops the robot there). A tangent set against the way the path goes makes one (as in an auto of Joe's, whose
  end tangent pointed back against its approach); so can automatic tangents at very sharp zigzags. The
  message gives where ("The path reverses direction at s = 11.67 m (a cusp): the robot will overshoot and
  come back.") and the fix names the waypoint whose curve to reset.
- **Bumpers.** The bumper rectangle is swept along the plan every 2 cm, with the planned heading.
  Touching an obstacle or the field wall is an error, and the path turns red there with the bumpers drawn
  where they hit. Passing closer than 5 cm (the pathfinder's default margin) is a warning. The optimiser
  panel says how far the path clears them.
- **Off the path.** An event placed off the path is an error. A rotation target or zone off the path is
  a warning.
- **Speed.** A start or end speed that the plan can't hold, because a bend or turn caps it there.

**Charts and playback.**
- Charts of v(s), a(s), κ(s), θ(s) and ω(t), with the total time.
- Hovering a distance chart marks that point on the field, and hovering the path marks the charts.
  Clicking a chart seeks the playback.
- Play, pause and step (Space, comma and full stop). The robot moves along the plan using t(s) from
  the core.

**Robot.**
- Mass, moment of inertia, module radius, wheel radius, gear ratio, motor count, stator current limit
  and grip μ.
- Maximum wheel speed, spin and spin acceleration (`maxAngularRadPerSecSquared`). Leave one blank for no
  limit.
- A drive motor preset, and the bumper size.

**Editing.**
- Undo and redo are commands (one per edit, or per drag), covering every path, the field, the robot and
  the named points.
- Path tabs: new, duplicate, rename and delete. `[` and `]` switch between them.
- Every shortcut is listed under `?`.

**Off the UI thread.** Building and checking the active path runs in a Web Worker. At most one job is in
flight; a newer request replaces the one pending, so dragging stays smooth and the preview never starves.
Hit tests and snapping use the core's geometry on the main thread, which is cheap.

## The phase 6 authoring suite

`e2e-author/author.spec.ts` builds the end-to-end paths entirely through the UI: the cards, the lists and the Robot page, plus Event-tool clicks
on the path. The paths are the bench courses, a short hop, a turn on the spot, zones, a named point and a rolling
pair. It saves them with the editor's save flow into a folder on disk (a directory handle whose writes go through
Playwright to the file system). It reads each path's preview through `window.pathEditorTest.preview()`, a
read-only hook that waits for the worker to plan the current document and returns the total time, the peak speed
and each event's s and t(s). `E2E_ONLY=Straight,Hairpin` authors just those paths.

## Sim preview

**Simulated robot** in the View menu runs the robot's own follower on a simulated drivetrain. It is a TS port of
`PathFollower` that matches Java exactly: `core/src/follow.ts`, checked against the golden traces in
`fixtures/follow`. It runs in a worker (`app/src/sim/`) whenever the path, the robot or a sim setting changes.

- **The line under the timeline** shows when the simulated robot arrives (within the finish's 2 cm and 1° from then on) against the plan, when it
  has settled (stopped, and held still for 0.1 s: a robot command waits for this), and the cross-track max.
- **The field** shows the simulated trace, shaded by cross-track error; where each event fired against its
  tag; the shove; and the simulated robot (dashed) at the playback time, next to the plan's.
- **The Sim preview card** (Lists, Tune) has a shove (a hit at a chosen time), cross-track over time (click to
  seek), and a table of when each event fired against the plan.
- **The drivetrain** is in **Robot > Sim preview**: command latency, velocity lag and floor grip. It is
  saved in the project's sidecar file, not robot.json, because it describes the sim, not the robot. The
  defaults are the end-to-end suite's: 20 ms, 40 ms, no grip cap.
- **The bumps** (the 2026 field's size only; `app/src/sim/bump.ts`). The robot is one body on four stiff springs: it
  climbs the 15° ramps, tilts, can leave the ground at the top, and has only the grip its wheels' load gives it, so
  none in the air. The finish and cross-track include that; the plan and the robot's code don't. It is an estimate:
  the springs' stiffness and bounce are guesses until measured on a robot, and the chassis or bumpers touching the
  ramp, each wheel's own slip and odometry error in the air are left out. **Drive over the bumps** turns it off.
- **What it assumes.** The floor grips: slip sensing and adaptive grip run only on the robot. The drive gets the
  velocity alone, as on a robot without `withWheelForces`: with that feed-forward the robot follows closer than this.

## Optimiser

Shaping a path is mostly the optimiser's job: draw the poses, then press **Optimise path** at the bottom right of the
Draw page. It is enabled for any path with a start and an end.

- **What one press does** (`app/src/compute/findPath.ts`), stopping as soon as the path is clear:
  1. A point where the robot itself is under the 5 cm margin moves the shortest way clear, with 1 cm to spare: 0.5 m
     at most, and never a locked point or one on a named point.
  2. The curve is reshaped (below).
  3. If no curve through the points is clear, the robot's planner routes round what is in the way (below).

  It says which points it moved or added, and nothing changes until **Apply** (one undo step). To keep a point
  exactly where it is, lock it. Limited to a segment, it only reshapes the curve.
- **Curves and speeds.** Reshaping changes only the curve, not the waypoints or headings:
  the tangent's direction (up to 60° either way) and scale (half to double) at every waypoint, the ends
  included, less any handle set by hand. The speed plan follows (it slows where the curve bends harder), and that is
  also how it clears a wall: bend harder and slow down.
- **Also move unlocked waypoints** (a switch in **Optimiser settings**, off by default). The interior
  waypoints may also move, each within the corridor (0.5 m by default), with or without a heading; a heading
  goes with its waypoint unchanged.
- **Never moves, in either mode.** The start and end poses, locked waypoints, waypoints linked to a named
  point, and any that a zone starts or ends on or between. **Only between waypoint … and waypoint …** limits it
  to one segment (the tangents at its two ends included). Events, rotation targets and zones placed by waypoint
  keep their waypoint position; those placed by metres keep the same fraction of the path's length.
- **Never doubles back.** A candidate with a tangent more than 100° from its local chord, or with a cusp
  anywhere, is ruled out (the speed profile can't see a cusp, so a reversed tangent could look faster). A
  tangent that already points backwards starts from its automatic direction, and a path with a reversal is
  repaired first, like a collision, so running Optimise on one fixes it.
- **What it must keep.** A candidate counts only if it plans, its swept bumpers clear every obstacle and the
  field wall by the 5 cm margin, and it adds no heading warnings or other errors. Clearance is a hard rule:
  a path that starts in collision (or under the margin) is first reshaped clear, by minimising its time plus a
  large weight times the clearance it lacks along the path. It is then made faster among clear paths, even if
  the clear result is slower than the colliding one. A clear path never comes back unclear.
- **Routing round.** The robot's own planner (`PosePlanner`, `rust/` built for the browser) plans from the waypoint
  before the first colliding stretch to the one after it, then does the next stretch, up to six. Points on its curve
  go in as unlocked pass-through waypoints, replacing the plain pass-through points in between. A waypoint in between
  that is locked, linked to a named point or has a heading is kept, and the route goes through it leg by leg. Where
  the robot has to turn to fit, the turn goes in as headings along the path (purple until applied), as few as keep it
  clear; a leg with headings or point-towards zones of its own keeps those instead. The curve is then shaped with
  those points where they are.
- **When it can't.** It says which point is in the way and why ("Point 0 is 3.9 cm from the wall and needs 5 cm.
  Unlock it or move it"), or what it can't clear and between which waypoints, and marks the spot. A path that stays
  under 5 cm but doesn't hit can still be used, with **Apply anyway**. One that still hits can't be applied.
- **Budget and repeatability.** The budget (3 s by default) sets how many plans it tries: 500 per second of
  budget. So the same path, budget and seed give the same result on any machine. The clock only stops a slow
  machine at twice the budget.
- **Results.** The field shows the best path so far, dashed. The corner by the timeline gives the before and after
  times and what changed, with **Apply** where the button was. It is one undo step (it refuses if the path changed meanwhile); **Discard** keeps the path.
- **Method.** Nelder-Mead with adaptive coefficients, restarted around the best point as it converges, in
  Rust (`rust/src/optimiser.rs`); `app/src/compute/optimiser.ts` says which waypoints it may change and reads the
  answer. In the editor it runs in a Web Worker in chunks, so **Stop** keeps the best
  so far. 1,500 plans take 0.05 to 0.5 s in Node on Joe's PC (2026-12-22), half of what they took in TypeScript, with the
  same result on 907 random paths.

**Headless.** The same optimiser runs from the repo root under Node 22.6+ (it loads the TypeScript sources
with type stripping, and builds the Rust path maths the first time):

```
node tools/optimise.mjs <path.json> --robot <robot.json> --field <field.json> --budget-ms 3000 --seed 1     [--out <file>] [--move-waypoints] [--corridor 0.5] [--lock 2,5] [--segment 1,4] [--no-scales]
```

It writes the optimised path file (to `--out`, or stdout) and a one-line summary to stderr, with the clearance.
By default it reshapes the curve only, as in the editor; `--move-waypoints` also moves the unlocked interior
waypoints within `--corridor`. If it can't get the path clear, it writes the path unchanged, says what blocks it
and where (with a waypoint that would help), and exits with code 3. `--robot` and
`--field` are the robot project's `robot.json` and `field.json`; both default to the editor's defaults. There is
no clock here, so the result depends only on the inputs, the budget and the seed. A unit test checks it against
the in-browser optimiser byte for byte.

## Bench comparison

The **How Myelin compares** page (in the project menu; `ui/BenchView.tsx`, data in `bench/matchedData.ts`) is a read-only comparison of ours with
Choreo, PathPlanner and BLine, every library planning to the same limits on the same simulated robot.
It reads one committed snapshot, `app/public/bench/matched.json`, written by `python bench/matched.py export`
(see `bench/matched.py` for how the limits are matched, and `bench/MATCHED.md` for the tables).

In order: the short version (runs that finish, courses won, how close it ends after a shove or on a slippery
floor), speed (time to finish all courses, and the planned time), when something goes wrong, without vision
(wheel odometry), course by course, and how it was tested. One switch picks the traction rule. A run
"finishes" when it settles within 2 cm and 1 degree of the end pose; ties at the precision shown count for both.

## Live robot (NT4)

`nt4/client.ts` is an NT4 client following WPILib 2027's ntcore sources.

- **Protocol.** WebSocket to `ws://<robot>:5810/nt/<name>` with the v4.1 subprotocol. It subscribes by prefix,
  handles announce, unannounce and properties, and decodes MessagePack binary values.
- **Time sync.** It sends `[-1, 0, int, its time]` and the server answers with its own clock. The client keeps
  the shortest round trip's offset, as ntcore's client does.
- **Connection.** It reconnects when the robot goes away. It is read-only.
- **The Review page** shows how well the robot tracks a path. The connect box takes a team number
  (5712 → 10.57.12.2) or an address (`localhost` for a simulation) and the pose topic.
  - **Recording.** Every run of the follower is recorded loop by loop (`nt4/recorder.ts`), from
    PathFollower/Active naming a path until it goes back to "". The last 10 runs are listed, and each can be
    exported as JSON or imported back.
  - **The field.** The path the robot is following: the plan it published, or the open project's path of that
    name. Where it should be (the reference, ghosted), where it is (solid), a line between them, the trail
    coloured by cross-track error (green on the line, red from 10 cm), and the path's events lighting up as
    they fire.
  - **Graphs** over time or over distance along the path: cross-track, along-track (ahead of or behind the
    plan's schedule) and heading error, planned and actual speed, and planned and actual turn rate. The
    finish phase is shaded and events are marked where they fired.
  - **A cursor** is shared by the field and the graphs. It follows the live run (**Live**), or scrubs and
    replays a recorded one.
  - **The summary** gives cross-track RMS and max, final position and heading error, the time against the plan,
    and the events fired against the path's.
- **On the editor's field.** The robot (pink), the reference, and the follower's progress, drawn on the path when
  the editor shows the path the robot is running (a switch on the Review page turns this off).
- **Topics.** It reads what `PathTelemetry` publishes.
  - `/Telemetry/PathFollower/{Active, EventsFired, LastEvent}`.
  - Each loop, `/Telemetry/Path/<path>/{Phase, Progress, Remaining, CrossTrack, AlongTrack, HeadingError, Speed,
    PlannedSpeed, Omega, PlannedOmega, Elapsed, Reference, Goal}`.
  - Once per start, `Plan`: the planned path every 5 cm as 48-byte structs (distance, pose, time, speed), in the frame the
    robot runs it in. About 9 kB for a 9 m path. A Myelin up to 2027.0.0-beta-5 sends the same numbers as one list, which is read
    too. Also `PlanEvents`, `PlanEventMeters` and `PlanSeconds`.
  - It subscribes with "all" so no loop is coalesced away.

**Tested against the real thing.** `npm run test:nt4` starts lib's `Nt4TelemetryServer` with `gradlew nt4Server`.
That is WPILib's ntcore as an NT4 server, from the beta's jars and desktop natives, with a real `PathFollower` in
`FollowPathCommand` running the S-curve on the simulated drivetrain in real time. The client connects and checks:

- the v4.1 protocol is negotiated;
- the telemetry arrives: the active path, progress rising inside the path's length, cross-track, and the
  reference and robot pose as Pose2d structs;
- a whole run's events arrive in order;
- the time sync works. The harness publishes ntcore's own clock (ns) and flushes each loop. On arrival, the
  client's estimate of server time sits at or just after that clock: measured median 0.8 ms, never earlier than
  half a round trip, with about a 1 ms round trip;
- a whole run, recorded as the Review page records it, matches the follower's own account of it. At the end
  of each run the harness publishes `Harness/RunSummary` from the follower's values each loop. Measured: 183 of
  183 loops, cross-track RMS 0.389 cm (follower 0.389), max 1.105 cm (1.105), final error 0.16 cm (0.15).

`npm run e2e:live` runs the Review page against the same harness in a browser. It records runs, checks the
summary and the graphs, and saves `screenshots/telemetry-during-run.png` and `telemetry-after-run.png`.

It hasn't been on a robot yet.

**From the deployed (https) site.** The robot speaks plain `ws://`. In Chrome 155 and Edge 155, measured from
https://paths.frc5712.com, a `ws://` connection is not blocked as mixed content when it goes to a private IP
(the robot's 10.TE.AM.2, or any 10.x, 172.16-31.x, 192.168.x) or to localhost. Instead it is gated by **Local
Network Access**. The browser asks once per site: "local network" for the robot and "apps on this device" for a
simulation on localhost. Until that is allowed, the connection fails with
`net::ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`. Granting it, the same connections opened.

- **What the Review page does.** On https it checks the permission (`navigator.permissions.query` with
  `local-network` or `loopback-network`). If the browser will ask, the page says to allow it. If it was
  blocked, the page says where to re-allow it (the site settings, left of the address bar).
- **Other browsers.** If the browser has no such permission (the query throws), it blocks `ws://` from https
  pages outright, so the page says to use Chrome or Edge or to run locally. A bare host name
  (`roborio-5712-frc`) or a public address counts as mixed content too.
- **Managed computers.** An administrator can pre-allow the site with Chrome's `LocalNetworkAccessAllowedForUrls`
  policy.
- **Running locally always works.** `npm --prefix editor/app run dev` serves the editor over http on this
  computer, where none of this applies.
- **Tests.** `e2e/https.spec.ts` serves the production build at the real site's origin and checks the Review page's
  notes, before and after the permission is granted. The Chrome background is
  [the Local Network Access permission prompt](https://developer.chrome.com/blog/local-network-access) and
  [its extension to WebSockets (Chrome 147)](https://groups.google.com/a/chromium.org/g/blink-dev/c/O6GMKt44Ups).

## Not done

- Freehand stroke to waypoints.
- **Motor presets other than the Kraken X60 FOC** use vendor datasheet figures (stall torque, stall
  current, free speed) and haven't been checked against dyno data. The FOC numbers are the core's.
- **No tab reordering, no multi-select, and no numeric editing of obstacle corners** (drag them on the
  field).
