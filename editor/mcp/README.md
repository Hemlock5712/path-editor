# Myelin in Claude

An MCP server. Ask Claude "what's our fastest cycle from the middle?" and it plans the real paths, plays them on
Myelin's field in the conversation in 2D or 3D, and saves them into the robot project when you say so.

## Setting it up

```
cd editor/app && npm install        # its drawing and fonts are used here
cd ../mcp && npm install
npm run build                       # dist/myelin-mcp.mjs: one file, nothing to install beside it (Node 22)
claude mcp add --scope user myelin -- node <this folder>/dist/myelin-mcp.mjs
```

It opens the project Claude was started in, or the one given with `--project <folder>` or `MYELIN_PROJECT`, or whichever
one you tell Claude to open. With no project it asks for the robot's size, weight and gearing.

## What Claude can do with it

| Tool | What |
| --- | --- |
| `open_project` | Reads a project's robot, field, paths and named points |
| `describe_robot` | Sets the robot from a few answers, for this conversation only |
| `find_route` | Finds the fastest route through several stops, such as an auto, picking the quickest spot at each |
| `find_cycles` | Plans every score and pickup pair there and back, ranks them, and shows the best for each pickup |
| `show_path` | Shows paths the project already has |
| `save_paths` | Saves a cycle or route as paths, one for each drive |

`viewer_data`, `viewer_save` and `viewer_undo` are the viewer's own. An app that shows viewers doesn't offer them to
Claude, and the server refuses them from any other.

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
an empty field.

Optimise sees a flat floor, so the search drives each path at 13 bump speeds from 4.5 to 1.5 m/s, and at full speed, and
keeps the quickest that stays within 5 cm of the path. That speed is saved as a slow zone. The bounce is a guess until it is
measured on a robot, so the speed must also hold with a spring half as soft and four times as soft. A way through the
trench is tried too, unless the robot is given as 22.25 in or taller.

Paths are drawn for blue; the library turns them for red. The spots are `bench/fields/match_2026.json`'s, and the project's
named points that have a heading.

## The viewer

The editor's field drawing, 3D scene and timeline. 3D shows our 2026 robot for a robot its size (33.8 in square), and a
plain swerve chassis of the right size for any other. `src/viewer/field-2026.webp` is the editor's field picture, smaller.

## Checking it

`npm test` builds it, then tests the search, the saving rules, the built server over stdio, and the viewer in Edge under
the page rules the MCP Apps specification sets, with a second server answering it as in the Claude app. The viewer's pictures go in `test-results/`.
