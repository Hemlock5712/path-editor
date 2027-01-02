# Myelin in Claude

An MCP server. Ask Claude "what's our fastest cycle from the middle?" and it plans the real paths, plays them on
Myelin's field in the conversation in 2D or 3D, and saves them into the robot project when you say so.

## Setting it up

In the Claude app, on Windows, a Mac or Linux:

1. Download https://paths.frc5712.com/myelin.mcpb (**Add Myelin to Claude** on the Plan page).
2. In the Claude app, open Settings, then Extensions. Some versions have it under Settings > Desktop app: click **Manage**
   beside Extensions.
3. Drag the file in and click **Install**. The robot project it asks for is optional.

There is nothing else to install: the app has its own Node. With no project, Claude asks for the robot's size, weight and
gearing, and it can open a project later.

**Updating.** It updates itself from 0.9.2 on: it fetches a newer version while Claude is open, and runs it the next time Claude is
closed fully and opened again. One from before that is installed once more by hand, the same way, over the old one. So is any the Plan
page shows **Update Myelin in Claude** for: its network may block GitHub. When it says the page is out of date, reload the page.

In Claude Code, or to run it from this repository:

```
npm ci --prefix editor/core && npm ci --prefix editor/app      # its drawing and fonts are used here
cd editor/mcp && npm ci
npm run build                       # dist/myelin-mcp.mjs: one file, nothing to install beside it (Node 22)
claude mcp add --scope user myelin -- node <this folder>/dist/myelin-mcp.mjs
```

It opens the project Claude was started in, or the one given with `--project <folder>` or `MYELIN_PROJECT`, or whichever
one you tell Claude to open.

## The file for the Claude app

`npm run mcpb` builds the server and packs `dist/myelin.mcpb` (1.8 MB): a zip of `manifest.json`, the icon, the server and its launcher,
in Anthropic's [MCPB format](https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md). The site's own build
(`tools/vercel-build.sh`) packs it too, so the file and the Plan page always come from the same commit.

The version is `package.json`'s, and its middle number is `PROTOCOL`: raise both together, and the last number for any other
change teams should install: the Plan page tells anyone connected with an older one. A new tool goes in `manifest.json`'s
list. `test/mcpb.test.ts` checks both.

## How it updates itself

The Claude app starts `src/launcher.ts`, which runs the newest version it has: one in `~/.myelin/versions`, or the one installed.

- **It looks** at `https://paths.frc5712.com/claude-release.json` at each start and every 6 hours. `vercel.json` sends that on to the GitHub
  release `claude-newest`, so releases can move. A newer one is fetched for the next start. With no internet it runs what it has.
- **Only what our key signed runs.** The signature is over the version and the server's SHA-256, and both are checked when it is fetched
  and at every start. An older version is never fetched.
- **One that doesn't work is left.** If it can't be loaded, the one before runs in the same start. If it crashes before it answers Claude,
  or hangs 3 times, the one before runs from the next start. A crash later than that, in a tool, isn't noticed: release a fix.
- **The launcher, `manifest.json` and the icon don't update.** A change there needs a new install. When a server needs a newer launcher, raise
  `LAUNCHER` and the `launcher` in `release/sign.mjs`: older installs leave it, and the Plan page links to the file.
- `MYELIN_UPDATES=off` turns it off. A server run from this repository has no launcher, and doesn't update.

### Releasing

Raise the version in `package.json` and merge to `master`. `.github/workflows/claude-release.yml` builds and tests it, then waits for
approval in GitHub's Actions tab. Approve it soon after: the site's page is newer than installed copies until then, and with a new
`PROTOCOL` the two don't connect. To undo a release, release the old code as a higher version.

Once, before the first release:

1. `node release/make-key.mjs <a file outside this repository>` makes the key. Commit `release/public-key.txt`. A build without it can't
   update itself, and a test fails until it is there.
2. On GitHub, in Settings > Environments, make `claude-release`: required reviewers, deployments from `master` only, and the private key
   as its secret `MYELIN_SIGNING_KEY`. As a secret of the repository, any workflow could use it with no approval.
3. Keep a copy of the private key offline. Without it, or if it leaks, every team has to install again by hand.

There is no Claude Code plugin: this file covers Chat and the Code tab, and Anthropic's directory no longer takes `.mcpb` files.

## What Claude can do with it

| Tool | What |
| --- | --- |
| `open_project` | Reads a project's robot, field, paths and named points |
| `describe_robot` | Sets the robot from a few answers. The year's four are kept for next time; the rest is for this conversation |
| `find_route` | Finds the fastest route through several stops, picking the quickest point at each; with no stops, the auto with the most pickups that fits in the time. With `partners`, one that keeps clear of their autos |
| `find_cycles` | Plans every score and pickup pair there and back, ranks them, and shows the best for each pickup |
| `scouted_autos` | The autos teams ran at an event, from FRC Vision Scout: where each starts, picks up and scores, in how many matches. Each has an id to plan beside |
| `team_map` | How teams did at an event, from the same data. With no teams, every team in one table, which is where questions about teams start. With up to 6, where they drive: a heat map, their usual trips and where they shoot from, in auto and in teleop. `defense` keeps only the matches where a team likely played it, likely faced it, or neither |
| `compare_autos` | Runs the autos teams already have together, in every combination: which score the most, and where any two would touch. Each robot can be one team, a list, or anyone at the event, after a wait if asked |
| `plan_alliance` | Plans the autos of a whole alliance together: each robot keeps its scouted auto or gets a new one, with waypoints to type into PathPlanner or Choreo |
| `compare_what_ifs` | Runs up to 12 what-ifs side by side: any change to the robot, its times, the points it uses, or where another robot is parked, and every ratio a swerve module is sold with. Says what each changes and why |
| `look_at_field` | The points, what stands in the way, and each narrow gap: how wide, how high, its bump, and whether this robot fits |
| `edit_spots` | Adds, moves, turns, renames and removes the user's own points, each a place to pick up or to score |
| `show_path` | Shows paths the project already has |
| `see_plan_page` | Reads what the user has on Myelin's Plan page: robot, times, and the plan on show, or the match's teams and what the user drew |
| `set_up_alliances` | Puts teams, autos and waits in the Plan page's match, and draws arrows, lines, circles, rectangles and words on its field |
| `myelin_version` | Says which version this is, and whether a newer one is waiting for a restart |
| `save_paths` | Saves a cycle or route as paths, one for each drive |

`viewer_data`, `viewer_save` and `viewer_undo` are the viewer's own. An app that shows viewers doesn't offer them to
Claude, and the server refuses them from any other.

## The Plan page, live

Myelin's Plan page (`app/src/ui/pages/PlanPage.tsx`) shows what Claude plans. **Claude**, then **Connect to Claude** there links it to this
server, on the same computer:

- The robot, field and named points of the project open in Myelin are what Claude plans with. With no
  project open in Myelin, the page uses the one Claude has open. With two different ones open, Claude plans with its own
  and the page says so.
- What Claude finds shows on the page as well as in the conversation. What the
  user tells Claude of the robot shows too, and can be put back.
- The points are one list, changed from either side: `edit_spots` here, or under **My robot and points** there. **Points** shows them by name on the field, and a change of Claude's turns it on. With a project open in
  Myelin they are its named points, and Save writes them. With none they are kept on the computer, by the browser and in
  `page.json`. A project open only in Claude keeps its own points as they are, and changes to them go in that list.
- They start with the field's own 8, which can be moved or deleted too. A project with no pickup of its own, or nowhere
  to score from, is planned with the field's.
- Blue's side has its points too, by name ("blue depot"), for stealing. They are planned to only when asked for.
- Nothing is saved to a project over the link. "Add to my paths" puts new paths in the open project, under names nothing has.

`src/link.ts` answers at `127.0.0.1:15712` (`MYELIN_PORT` moves it, 0 turns it off), and only for Myelin's own pages. One
copy of the server has the port. The others reach the page through `page.json` and `showing.json` beside the plans, and one
takes over when that copy ends. When what they send each other changes, raise `PROTOCOL` in `app/src/plan/board.ts`, and the
version with it: the page then says which of the two is old.

## Your robot for the year's game

Four answers, on the Plan page under **My robot and points** or told to Claude. A blank one counts as the usual.

| Question | Usual |
| --- | --- |
| Fuel it holds | 60 |
| Fuel it shoots a second | 4.6 |
| Fits under the trench | yes |
| Inches longer with the intake out | 0 |

- They are one file a year with the rest of the game: `app/src/season/2026.json`. A new year is a new file, and nothing about a game goes in the
  robot project or the library. Answers are kept on your computer, and last year's are dropped.
- **Intake out** (`app/src/plan/intake.ts`). It is planned with the intake out all the way, at the front unless `intake_side` says, and starts with
  it in. At a point by a wall it stops as far back as the intake needs. Saved paths are the same as ever: they don't put the intake out.

## What-ifs

`compare_what_ifs` is the general tool: most questions that aren't "what is fastest" are a few what-ifs. Robot types are what-ifs with
different sizes, weights and gearing. Which gearing is `module`: a what-if for each ratio in the maker's table (`app/src/plan/modules.ts`). A choke point, or a defender, is a robot parked in a gap. Too tall for the trench is `fits_trench: false`.

- Each what-if is the user's robot with only what it names changed, and carries that robot itself, so several agents can
  compare at once without changing each other's.
- They share paths (`app/src/plan/compare.ts`): each drives the best the others found as well as its own, where that is
  clear for it and at its own speeds. Planned apart, a slower robot could win by finding a luckier path.
- The reasons are read off the two runs: the gaps it goes by, where it scores, how far it drives, the speed it reaches, and
  what it is held to over the bump. 0.05 s a trip or less is called the same.
- `tired_battery` is WPILib's battery model, 0.02 V lower for each amp (`app/src/plan/gearing.ts`). It leaves out brownouts.
- Of what-ifs that differ only in what drives the robot, the slowest, middle and fastest find paths, and the rest drive those.
- Gaps come from the field's own obstacles (`app/src/plan/field.ts`). The 2026 trench's is 22.25 in high.
- A parked robot doesn't move, and is the size of the user's. There is no pushing, chasing or colliding.

Four ways blocked over the whole field take about 12 s, three different robots about 25 s, and every ratio of a
module about 30 s.

## The best auto

With no stops, `find_route` finds the auto that should score the most fuel in the time (`app/src/plan/fuel.ts`), and so does
`compare_what_ifs` with `on: "auto"`.

- **Where the fuel is** (the 2026 manual, 6.3.4). The depot and the outpost have 24 each. The middle has 360 or more, taken as
  120 in each of its upper, middle and lower parts: even parts are a guess. Each pickup gets a full load or what is left there.
  A point of the user's anywhere else never runs out.
- **Our robot.** `hopper` is how much it holds: left out, the team's own answer, or 60, as most hold 40 to 80. `preload` is what it starts with: 8, the
  most allowed, when left out. The answer says which were assumed. Each what-if can have its own hopper.
- **Not counted:** misses, what opponents take, the room the preload takes in the first load, and that a fuller robot takes longer
  to fill and to score, as every stop takes the time given.

## Beside partners' autos

`find_route` takes up to 2 `partners`, each `{ name, path, mirrored?, length_inches?, width_inches?, fuel? }`, and plans our route
among them. `path` is `[[t, x, y, off], ...]`: seconds from the start of auto, metres from the field's centre with our own
wall at -x, and about how far from there the robot may really be. `scouted` is an id from `scouted_autos` in place
of `path`, and brings its `fuel` too; anything else given wins over it.

- **Would touch, or could.** They would where our bumpers, in the simulated run, come within half the partner's narrow side
  of where it was tracked. They could where its corners may reach (its heading isn't known), within `off`, with its timing
  up to 0.5 s out, or while nobody saw it. Points over 1.5 s apart are such a gap: there it may be off by 2 m more for each
  second from the nearer point, which is a guess.
- **Ours is looked at all through,** stopped and after its last stop too, until the partners are done. A partner stays where
  its path ends.
- **Keeping clear** is waiting at a stop, other points, or another gap in the hub line (`app/src/plan/around.ts`). The
  quickest way to each stop isn't enough with others moving, as being there sooner can be in the way, so it keeps the best
  way to be there by every 0.05 s. It doesn't bend a path round a partner or slow down on the way.
- **What comes first is the score:** never touching a partner that runs as tracked, then the most fuel, then keeping clear of
  them however they run, then the middle first, then time. Where the best could touch, the answer also gives the one that is sure
  to keep clear, if there is one, and the quickest as if nobody were there. Where every route touches, the first is the least bad,
  and it says so.
- **Partners' fuel.** `fuel` is `[{ from, to, scored, low, high, runs }, ...]`, one for each time it shot: the median it scored over
  its runs, and their range. It may be empty or left out. The answer adds them to ours for the alliance, and says whose is missing.
- **What they take** is worked out from their paths, and is rough. One within 1 m of a depot's or outpost's point for 0.5 s takes
  all 24. One in the middle takes what it scores less 8 and what it got elsewhere, or 60 a visit with no `fuel`, shared over the
  parts it was in by time. It is gone from the start for ours, even if we would be there first: it is no gain for the alliance.
  Where nobody saw whether one was at a depot or outpost, the answer says so and takes it as not.
- **`try_mirrored`** plans each partner as given and mirrored (y negated), in every mix, and ranks them. A mix where the two
  partners hit each other goes last.
- **The start.** Our robot starts with its bumpers over the starting line and off the bumps (the 2026 manual's G303), where no
  partner does. The points to score from are 0.6 m and more behind the line, so a route asked to start at one drives there from the line first.
  An auto goes straight to its first pickup, in the middle of the field to be there before other teams unless that costs
  fuel (`any_first` lets it be anywhere), and scores what it starts with along with that one. It scores that first only where it takes up more than half of what it
  holds, or where a partner makes it wait anyway and it gets to the pickup no later for it. Of 1,159 tracked autos that went to the
  middle at three 2026 events, 61 scored first. That is how the best auto
  starts without partners too, here and in `compare_what_ifs`. Stops given without partners start at the first of them, as
  they may be teleop's.
- A wait isn't in the saved paths: the auto has to wait there.

The best auto beside two partners takes about 15 s, and every mirrored mix about 17 s.

## Where scouted autos come from

`scouted_autos` reads [FRC Vision Scout](https://frcscout.app)'s tracks of match video (`app/src/plan/visionScout.ts`, which the Plan page reads them with too). They are free to use.
The one request it makes is for the event's file, `https://data.frcscout.app/downloads/<event>.zip`, with an event's code such as `2026mimas`.

- **The first look at an event downloads its file**, 38 MB for Mason. What is kept is where each robot drove, about 2 MB in
  `~/.myelin/vision-scout`. It looks for a newer file after 6 hours, and uses what it has when there is no internet.
- **Only what was seen counts.** Points they filled in are left out, and so are robots whose team they aren't sure of.
- **Runs that stay within 1 m of each other on average are one auto**, mirrored ones too. It is given as the run in the middle of them.
- **How good it is.** At Mason, 473 of 552 robot autos could be used. Typical runs of three teams were 0.3 to
  0.6 m from a second tracking of the same matches. `off` is at least 0.4 m, and more where the runs differ. Fuel is their estimate, and can read low.
- Only the season Myelin is set to (`app/src/season/current.ts`).

## Teams' maps

With no teams, `team_map` gives every team at the event in one table (`app/src/plan/eventTable.ts`): fuel a match in auto and teleop over its whole
matches, how much they differ, passes, likely defense, teleop fuel facing it and not, and the playoff alliances. Claude is told to start there for any
question about teams, and never to pick on autos alone: asked who to pick next with only the autos' tools, it named a team five others outscored.

- **What defense does** is one number for the event, each team against its own matches without it: 16% less teleop fuel at Curie (40 teams) and 24% at
  Mason (31). One team's own two numbers are from 1 to 8 matches.
- **Playoffs:** 24 robots are on an alliance, captains included, and 32 at a division of the world championship.
- **Not in it:** climbing, fouls, breakdowns, ranks, captains and the order of picks. The answer says so.

With teams, it draws up to 6 of them from that data (`app/src/plan/teamMap.ts`), with their own wall on the left whichever side they were on.
It shows in the conversation. The Plan page's match draws the same maps, for both alliances at once.

- **Heat map:** seconds a match in each place, spread by 0.4 m, which is about how far off a position is.
- **Trips:** from leaving its own end until back in it, put together by the gaps it took and the part of the middle it was in. The line
  drawn is one real trip, the one most like the others. A trip through a gap nobody saw isn't counted.
- **Shots:** at its own goal, and passes. Shots whose purpose couldn't be told are left out, so there were more.
- **What it is good for.** At Mason, maps from half of a team's matches were like the other half's: 0.72 in teleop, where 1 is the same and
  other teams' are 0.39 (the middle of 40 teams; 0.67 and 0.06 in auto). Trips repeat less. The most common one was 27% of a team's teleop trips, and it was
  the same in both halves for 13 of the 40.
- **Fuel, and no accuracy.** Nothing in the tracking says whether a shot went in, only an estimate of what each robot scored. Dividing that by the
  shots seen gives over 100% for 43% of robots' matches at Mason and 34% at Curie, so it isn't shown.
- **Likely defense:** 30% or more of teleop in the other end, with at most 10 shots and 10 passes. That is 23 robots' matches at Mason, 8 of them one
  team's, and 22 at Curie, by 13 teams. Alliances facing it took 22% and 15% fewer shots than usual, which may have other causes. It hasn't been checked against video,
  and which robot was being defended can't be told.
- It is what they did, not what they will do.

## Predicted scores

The Plan page says what two alliances would score once each has three teams (`app/src/plan/predict.ts`): the fuel each robot was tracked
scoring, on average over its matches at the event, plus what alliances there score beyond that (climbs, people's throws, and fuel nobody was given).

Tested on 382 matches at 6 events in 2026 (tuis4, caasv, njski, mimas, casac, cur), each from only the matches before it, with 3 or more for every team:

| | Off by, points | Picked the winner |
| --- | --- | --- |
| Tracked fuel | 47.5 | 84.3% |
| EPA, as Statbotics predicted it | 52.4 | 80.6% |
| OPR, pulled towards the average | 55.4 | 78.8% |
| OPR | 60.5 | 78.5% |
| Average score | 74.1 | 76.4% |

- Against EPA that is 4.9 points nearer (95% sure of 2.6 to 7.2) and 3.7% more winners (0.3 to 7.1).
- The middle one of the scores was 18% off. Fouls aren't in it.
- How sure it is of a winner was about right: of those it gave 80 to 90%, 89% won. It never says more than 95%.
- It doesn't change with the autos picked, or with defense. Neither was tested.

## How long a stop takes

In an auto, `pickup_seconds` and `score_seconds` are for a full load of `hopper`, and less fuel takes less: a nearly empty depot, or
the last load, which is only as big as there is time to score. What a robot starts with takes time to score too, and room until it
has: one that holds 30 and starts with 8 picks up 22.

- Left out, it picks up 10 fuel a second, which is 5712's (about 30 in 3 s).
- Left out, ours shoots as the team answered. Others shoot as they did in its tracked bursts (`plan_alliance`), or else 4.6 a second: 5712's usual burst at Mason was 32 in
  7 s. Bursts read slow, as robots collect during them: the team says 5712 shoots 30 in about 3 s.
- Being in the middle first is worth 2 fuel, less than these numbers can tell.
- `find_cycles`, and stops given one by one, take the seconds as they are.

## A robot that has to set up for the bump

Some robots bottom out on the bump and get stuck unless they cross it turned 45 degrees, a corner first, with the intake behind.
`bump_corner_first`, `intake_side` (left out: the front) and `bump_max_speed` say so, in `describe_robot`, in a what-if's `robot` and
for each robot of `plan_alliance`. The path may cross at any angle; the rule is which way the robot faces.

- Two headings do each way, 45 degrees to either side. It takes the one that needs less turning, if there is room, and is turned
  from 5 cm before its first wheel is on the ramp until its last is off. The turn is in the path as rotation targets, so its time counts.
- A path that breaks the rule is never used: the plan may be 1 degree off, and the simulated robot 3 (`app/src/plan/bumpRule.ts`).
- From the line by a bump it starts already turned.
- It is never planned flat out over the bump. With no `bump_max_speed`, its speed is the quickest that kept it within 5 cm of its path
  in simulation, which says nothing about damage.
- The bump has to save more than 0.1 s at each crossing, or it goes by the trench: 0.4 s where the team said it fits.
- They aren't in `robot.json`: say them again in a new conversation, unless the Plan page still has them.

## Autos teams already have, together

`compare_autos` takes 2 or 3 `robots`, and tries every combination of their autos (`app/src/plan/together.ts`). Each robot is a team, a list of
teams, autos by id, a path, or anyone at the event when left empty. That makes it many tools: three teams are a qualification match, one
team and an open robot rank first picks, two and an open robot rank second picks, and `leave_out` has those already picked.

- **Touching** means nearer than their bumpers allow whichever way they face, both seen there. For a second or less it is only a warning, as
  robots bump and drive on; for longer the set **collides** and is left out. Of pairs that really played together at Mason
  and Curie 3 to 4% touch, 23 of 28 for no longer than that, and of any two autos 28 to 38%. **Close** is near enough for their corners to touch. Whether they "could"
  touch, as `find_route` counts it, is true of 63 to 78% of pairs that really played, so it isn't used here.
- **Both sides** are tried unless `side` says otherwise, and the answer says how often a team ran it from that side.
- **Fuel** is the average of each auto's runs from either side, less what two of them would pick up at the same place. `rank_by` also takes their
  worst day, how far apart they stay, and how often the autos were run.
- **A change that frees a set**: a wait of 0.5 to 5 s, or the other side, for one robot. Only for sets that would then beat the best as
  they are. An auto from the other side is taken to score the same, less what it got at a depot or outpost that isn't there. If the answer says it
  was never run from there, the team has to try it.
- An auto run once may have been luck: `min_runs: 2` leaves those out.
- The 91,524 combinations of 5712 and any two teams at Curie take 1 s.

## A whole alliance's autos

`plan_alliance` takes 2 or 3 `robots`. One with `new_auto: false` runs its `scouted` auto, or the `path` given; one with `new_auto: true` gets a new
auto (`app/src/plan/alliance.ts`). First no two touch, then the alliance scores the most fuel, then the least time any two could
touch. `keep_clear` puts never being near enough to touch before fuel.

- **The search isn't exact.** Each robot is planned round the ones before it, in every order, then each again round all the
  others while that helps, 3 rounds at most. It starts nothing new after 40 s, and says how many orders it tried. Three alike
  robots take about 30 s, and three different ones longer, as each needs its own drives planned.
- **Trench and bump.** `trench` and `bump` are the team's own word. Left out, they come from `fits_trench`, then from
  where its `scouted` auto was seen to go. Only "yes" there is sure: "rarely" and "unsure" are planned as if it can,
  and the answer says so where the route depends on it. A robot that can't is never sent that way.
- **How it takes the bump** is in `robot`, each robot's own: see below.
- **Path tools** (`app/src/plan/pathTools.ts`). Drives take 3% longer with Choreo and 11% with PathPlanner than with Myelin,
  from `bench/COMPARISON.md`, tuned and in simulation. A robot may be 15 cm off its path with either and 10 cm with Myelin, and
  every two robots are also checked for one being half a second out.
- **Defaults**, each named in the answer: the editor's default robot, a load of the most it scored in one burst or else 60, 8
  preloaded, PathPlanner, and the rates under "How long a stop takes".
- **What a team gets:** each stop's times, place and heading, and every path's waypoints, in metres from the corner at the right
  of its own wall. There are no PathPlanner or Choreo files: see `TODO.md`.

## The rules it saves by

- **A path is only replaced on your yes.** Claude has no tool that can. The viewer asks, or Claude Code puts the
  question to you, with the time now and the new one, and what would be lost (events, zones). If the file changes between
  the question and the answer, it asks again.
- **It writes the paths, the copies linked to them, `.pathproject.json` and the generated names.** `robot.json` is never
  written, and `field.json` only when there is none.
- **A cycle is saved in the project it was planned for**, whatever is open by then.
- **A project with a file that doesn't read isn't saved to.**
- If Myelin has the project open, open it again there before saving from it.

## Where plans are kept

The newest 200 plans and cycles are files in `~/.myelin/plans` (`MYELIN_HOME` moves it). The Claude app runs two copies of
the server and sends the viewer's calls to the one that didn't plan, so a plan in memory never reaches the viewer.
Deleting the folder is safe: old viewers then ask for the plan to be found again.

## What the times mean

Each leg is the path that would be saved, from the editor's Optimise path, and its time is a simulated run of it: the
robot's follower on the editor's simulated drivetrain (`app/src/sim`), over the bumps. They assume a stop at both ends and
an empty field, but for any partners given.

Optimise sees a flat floor, so the search drives each path at 13 bump speeds from 4.5 to 1.5 m/s, and at full speed, and
keeps the quickest that stays within 5 cm of the path. That speed is saved as a slow zone. The bounce is a guess until it is
measured on a robot, so the speed must also hold with a spring half as soft and four times as soft. A way through the
trench is tried too, unless the team says it doesn't fit.

Paths are drawn for red; the library turns them for blue. The field's points are from `app/src/season/2026.json`, and the project's
named points that have a heading.

## The viewer

The Plan page's player (`app/src/plan/player.ts`): the editor's field drawing, 3D scene and timeline. 3D shows our 2026 robot for a robot its size (33.8 in square), and a
plain swerve chassis of the right size for any other. `src/viewer/field-2026.webp` is the editor's field picture, smaller.

## Checking it

`npm test` builds it, then tests the search, the saving rules, the built server over stdio, the file for the Claude app (unpacked and started), the link to the Plan page, and the viewer in Edge (on Mac and Linux, Playwright's Chromium) under
the page rules the MCP Apps specification sets, with a second server answering it as in the Claude app. The viewer's pictures go in `test-results/`. `app/e2e/plan.spec.ts` tests the page itself with this server on the other end, once it is built.
