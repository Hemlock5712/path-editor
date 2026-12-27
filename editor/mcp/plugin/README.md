# Myelin

Plans the paths an FRC swerve robot drives. Ask Claude how fast your robot can cycle, and Myelin plans real paths for your
robot on the field, runs them in simulation, and plays them in the conversation where the app shows viewers.

It needs Node 22 or newer: https://nodejs.org.

## Things to ask

- "What's our fastest cycle from the middle? The robot is 33 inches square with bumpers, 120 lb, geared 6.75."
- "What's our best 20 second auto?"
- "Which MK4i gearing is best for us, and does it hold up on a tired battery?"
- "Where are we easiest to block?"

With a robot project open that has Myelin paths, it uses that project's robot, field and paths. Without one, tell Claude the
robot's size, weight and gearing.

## What it runs, reads and writes

- It runs one program, `server/myelin-mcp.mjs`, on your computer. It has no account, collects nothing, and sends nothing to
  the internet.
- It reads the robot project you open: `src/main/deploy/paths`.
- When you ask it to save, it writes paths there, with the copies linked to them, their named points and the generated names. It never replaces a path without
  asking you.
- It keeps its newest 200 plans in `.myelin` in your home folder. Deleting that folder is safe.
- It answers at `127.0.0.1:15712`, which only this computer can reach, and only for Myelin's own pages. That is how the Plan page at
  https://paths.frc5712.com shows what Claude planned. Set `MYELIN_PORT` to 0 to turn it off.

## When something is wrong

- **The tools are missing:** check that `node --version` says 22 or more, then start Claude again.
- **The Plan page can't find Claude:** open Claude first, then click Connect to Claude, and allow the browser to reach apps on
  this computer.
- **Anything else:** https://github.com/Hemlock5712/path-editor/issues

The source is at https://github.com/Hemlock5712/path-editor, in `editor/mcp`.
