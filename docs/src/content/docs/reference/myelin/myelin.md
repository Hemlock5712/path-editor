---
title: Myelin
description: The path library wired to one drivetrain. It loads deploy/paths at boot and builds every path command.
sidebar:
  order: 1
---

`Myelin` loads everything in `deploy/paths` once, when the robot program starts, wires it to your drivetrain, and builds every path command after that.

You meet it in the drivetrain's constructor, and every other class in `frc.team5712.myelin` takes one or comes out of one. [Project files](/files/) describes the folder.

## Example

```java
import static frc.robot.PathEditorNames.*;   // written by the editor on every save
import frc.team5712.myelin.*;

// Drivetrain constructor. getPose, getFieldVelocity and driveFieldVelocity are your own
// drivetrain's methods. See /start/.
Myelin myelin = Myelin.load(
    drive,                                             // the mechanism every command requires
    () -> drive.getPose(),                             // where the robot is
    pose -> drive.setPose(pose),                       // tell it where it is, as an auto starts
    () -> drive.getFieldVelocity(),                    // how fast, field-relative
    velocity -> drive.driveFieldVelocity(velocity));   // how to drive

// intake.lower() and shooter.shoot() are commands from your own code
myelin.on(Events.INTAKE_DOWN, intake.lower())
    .on(Events.SHOOT, shooter.shoot());                // an event with no command fails at boot

PathCommand toMiddle = myelin.follow(Paths.TO_MIDDLE);                                // a drawn path
PathCommand toSpot = myelin.driveTo(new Pose2d(-6.0, -2.5, Rotation2d.ZERO));    // written for red
PathCommand toDepot = myelin.driveTo(Points.DEPOT, Rotation2d.k180deg);           // a named point
PathCommand getThere = myelin.driveToThenFollow(Paths.TO_MIDDLE);                   // to its start, then the path
```

## Loading

Call one of these once, at boot. A bad file fails here and not on the field.

| Method | Returns | What it does |
| --- | --- | --- |
| `static load(Mechanism drive, Supplier<Pose2d> pose, Consumer<Pose2d> resetPose, Supplier<ChassisVelocities> fieldVelocity, Consumer<ChassisVelocities> fieldOutput)` | `Myelin` | Loads the deploy directory's `paths` folder, builds everything in it, and keeps the arguments for every command. |
| `static load(File dir, Mechanism drive, Supplier<Pose2d> pose, Consumer<Pose2d> resetPose, Supplier<ChassisVelocities> fieldVelocity, Consumer<ChassisVelocities> fieldOutput)` | `Myelin` | The same, from any folder laid out like `deploy/paths`. |

| Argument | Meaning | When it is used |
| --- | --- | --- |
| `drive` | The drivetrain mechanism. Every [`PathCommand`](/reference/myelin/pathcommand/) requires it. | When the scheduler asks a command for its requirements. |
| `pose` | The robot's measured field pose, in meters, as the robot measures it. It is not turned for blue. | Read when a command starts and every loop it runs. |
| `resetPose` | Sets the robot's pose, in the same frame as `pose`. | Called as an [auto](/guides/autos/#where-it-starts) starts, unless its **Reset pose** is off. |
| `fieldVelocity` | The robot's measured velocity, field-relative, in m/s and rad/s, in the same frame as `pose`. | Read when a command starts and every loop it runs. |
| `fieldOutput` | Takes the velocity to drive at, field-relative, in the same frame as `pose`. | Called every loop a command runs, and with zero when it stops. Not called once `withWheelForces` is set. |

## Options

Each returns the same `Myelin`, so they chain after `load`.

| Method | Default | What it does |
| --- | --- | --- |
| `withWheelForces(Translation2d[] moduleLocations, WheelForceDrive drive)` | Velocity only, through `fieldOutput`. | Each loop [`drive`](/reference/myelin/wheelforcedrive/) gets the velocity and each wheel's force in newtons, and `fieldOutput` is no longer called. `moduleLocations` are in meters, in the drivetrain's module order. It reaches commands that were already built. Throws `IllegalArgumentException` if the array is empty or every module is at the same place. |
| `withSettings(UnaryOperator<FollowerConfig.Builder> change)` | The defaults, with what the robot file's `"follower"` section sets. | Changes the follower's [settings](/reference/follow/followerconfig/), for example `s -> s.latencySeconds(0.07).easeInPerSecond(8)`. Applies to commands and driver assists made after the call. |
| `withMirroredField()` | Blue is red turned half a turn. | For a field that is mirrored between the alliances: blue is red reflected. Call it before the first command. |
| `withFootprint(Supplier<String> footprintName)` | `"bumpers"` | Planned paths plan with this [footprint](/concepts/on-the-fly/#keeping-clear) from `robot.json`. Name it with the editor's constant, `Footprints.INTAKE_OUT`. Read once, as each command starts. A name `robot.json` does not have throws `NoSuchElementException` then. |
| `withStatusListener(Consumer<PathStatus> listener)` | None. | Hands every loop of every running path to `listener` as a `PathStatus` record (run, phase, progress, errors, speeds, events fired, reference and goal), for robot code that logs its own way. `PathStatus.struct` logs it as one value. See [Log entries](/guides/telemetry/#advantagekit). |
| `withPlanListener(Consumer<PathPlan> listener)` | None. | Hands `listener` each path as it starts or is planned again: its name, samples, events, files and hashes. When a path ends it gets an empty one, and when one can't be planned, an empty one with the reason in `failure`. |
| `withAutoListener(Consumer<AutoStatus> listener)` | None. | Tells `listener` each time a step of an [auto](/guides/autos/) starts or ends. |
| `withClock(DoubleSupplier seconds)` | `Timer.getTimestamp()` | Replaces the clock, in seconds. Read when a command starts and every loop. For tests and replay. |
| `withAlliance(BooleanSupplier isRed)` | The driver station's alliance. Unknown counts as red. | Replaces the alliance lookup. Read as each command starts and when a driver assist is reset. |

The options may be set in any order, before or after you build commands. A goal is converted when its command starts.

## Events

| Method | Returns | What it does |
| --- | --- | --- |
| `on(EventId event, Command command)` | this `Myelin` | Runs `command` whenever a path fires this event, on every path that uses it. Binding the same name again replaces the earlier command. |
| `on(String eventName, Command command)` | this `Myelin` | The same, by the event's name as the editor shows it. |
| `allowUnboundEvents()` | this `Myelin` | Turns off the check that every event has a command. An event with none then does nothing. An auto still needs a command for each step. |
| `requireAllEventsBound()` | this `Myelin` | Makes the check now, for a test of your bindings. Robot code does not need it. |

## Commands

Each call except `auto`, `addAutos` and `buildAutoChooser` builds a new [`PathCommand`](/reference/myelin/pathcommand/). Build them at boot where you can.

| Method | The goal is | What it does |
| --- | --- | --- |
| `follow(PathId path)` | The drawn path, written for red and turned for blue. | Follows a path drawn in the editor and fires its events. Nothing is planned. |
| `follow(String pathName)` | The same. | The same, by the path file's name without `.path.json`. An unknown name throws `NoSuchElementException` when you call it. |
| `driveTo(Pose2d redGoal)` | A pose written for red, turned for blue when the command starts. | Plans around the obstacles in `field.json` to the pose and stops on it. With no field file it drives straight there. |
| `driveTo(PointId point, Rotation2d heading)` | A named point and a heading, both written for red and turned for blue. | Plans to a named point from the editor, arriving at `heading`. |
| `driveTo(String pointName, Rotation2d heading)` | The same. | The same, by the point's name as the editor shows it. An unknown name throws `NoSuchElementException` when you call it. |
| `driveToMeasured(Supplier<Pose2d> goal)` | A pose as the robot measures it, in the frame of the robot's own pose. Never turned for blue. | Plans to a pose that was measured, for example by a camera. The supplier is read when the command starts and again at each re-plan, and must return a pose every time. |
| `driveToThenFollow(PathId path)` | The drawn path's start, written for red and turned for blue. | Plans to the start of the path, arriving along its first direction at its start speed, then follows the path. |
| `driveToThenFollow(String pathName)` | The same. | The same, by the path file's name. An unknown name throws `NoSuchElementException` when you call it. |
| `auto(AutoId auto)` | The [auto](/guides/autos/)'s paths, written for red and turned for blue. | Returns a `Command` that sets the pose to the auto's start, unless its **Reset pose** is off, then runs its paths and commands one after another. Throws `IllegalStateException` if one of its commands has no binding yet, so call it after the last `on`. |
| `auto(String autoName)` | The same. | The same, by the auto file's name. An unknown name throws `NoSuchElementException` when you call it. |
| `addAutos(BiConsumer<String, Supplier<OpMode>> add)` | Each auto's own. | Hands `add` every auto as an OpMode, to put on the [Driver Station's list](/guides/autos/#run-it-on-the-robot), then sends the list. Throws `IllegalStateException` if a command has no binding yet. |
| `buildAutoChooser()` | Each auto's own. | Commands v2 only. Returns a `Selectable<Command>` with every auto and "None", for [the dashboard](/guides/autos/#on-commands-v2). It starts on "None". Throws `IllegalStateException` if a command has no binding yet. |
| `buildAutoChooser(AutoId defaultAuto)` | The same. | The same, starting on that auto. Also takes the auto file's name. |

## Driving by hand

| Method | Returns | What it does |
| --- | --- | --- |
| `driverAssist()` | [`DriverAssist`](/reference/myelin/driverassist/) | A new teleop helper that drives at the limits the paths use. Make one per command. |

## The alliance

For robot code that needs the alliance's numbers itself, so it holds no field maths. Each reads the alliance when it is called.

| Method | Returns | What it gives |
| --- | --- | --- |
| `isRed()` | `boolean` | True on red: `withAlliance`'s answer, or the driver station's. Unknown counts as red. |
| `forAlliance(Pose2d redPose)` | `Pose2d` | A pose written for red, on the alliance now: turned for blue, or mirrored with `withMirroredField`, the way `driveTo` turns its goal. |
| `startPose(AutoId auto)`, `autoStartPose(String autoName)` | `Pose2d` | Where the robot is put down for an auto: the start of its first path. Throws `IllegalStateException` if it has no path. |
| `startPose(PathId path)`, `pathStartPose(String pathName)` | `Pose2d` | Where a drawn path starts, and which way the robot faces there. |
| `driverForward()` | `Rotation2d` | The field heading the driver's forward faces, away from their own wall. 0 on red and 180° on blue. |

## What was loaded

| Method | Returns | What it gives |
| --- | --- | --- |
| `path(PathId path)` | `Path` | The built path, as drawn for red, in the library's own types and frame. |
| `path(String pathName)` | `Path` | The same, by the path file's name. Throws `NoSuchElementException`, listing the names that exist, if there is none. |
| `robot()` | `RobotConfig` | The robot's numbers from `robot.json`, or `RobotConfig.DEFAULT` if the file is absent. |
| `settings()` | [`FollowerConfig`](/reference/follow/followerconfig/) | The follower's settings in use now. |
| `pathNames()` | `Set<String>` | Every path loaded, by file name, sorted. |
| `autoNames()` | `Set<String>` | Every auto loaded, by file name, sorted. |
| `eventNames()` | `Set<String>` | Every event name the loaded paths use and command the autos run, sorted. |
| `unboundEventNames()` | `Set<String>` | The event names with no command yet, sorted. |
| `pointNames()` | `Set<String>` | Every named point loaded. Empty when there is no project file. |
| `point(PointId point)` | `Translation2d` | A named point, in meters, for red, from the field center. Not turned for blue. |
| `point(String pointName)` | `Translation2d` | The same, by the point's name. Throws `NoSuchElementException`, listing the points that exist, if there is none. |
| `planner()` | `Planner` | The planner over `field.json`'s obstacles for the bumpers, built at load. For code that plans by hand. |
| `loadMillis()` | `double` | How long loading took, in milliseconds: building every path, then the field, the pathfinders and their warm-up. |

## What load reads

The steps run in this order, and the first one that fails stops the load.

| Step | File | What happens | If the file is absent |
| --- | --- | --- | --- |
| 1 | `robot.json` | Read as the robot model, a `RobotConfig`. | `RobotConfig.DEFAULT` is used. |
| 2 | every `*.path.json` | Each is read and built into a `Path`. The path's name is the file name without `.path.json`. Then every `*.auto.json` is read: the paths it drives must be there. | The library has no paths, or no autos. |
| 3 | `robot.json` again | The bumper size, the on-the-fly speed limits and the [footprints](/concepts/on-the-fly/#keeping-clear) are read. | 0.85 m square bumpers, 4 m/s and 6 m/s², bumpers only. |
| 4 | the paths | Every footprint a path starts with, or an event switches to, must be one that `robot.json` names. | |
| 5 | `field.json` | The obstacles are read and the [pathfinders](/concepts/on-the-fly/#finding-a-route) are built. The bumpers' one is warmed up with 40 throwaway plans. | An open floor, 1000 m across, with no walls and no obstacles. |
| 6 | | A pretend robot drives pretend paths, so the first real one starts quickly. Nothing of it reaches your drive, the log or your callbacks. A failure here is printed and does not stop the load. | |
| 6 | `.pathproject.json` | The editor's named points and the Java package of the generated names are read. A named point from a project older than schema 2 is turned half a turn, `(x, y)` to `(-x, -y)`. | No named points and no names check. |
| 7 | `PathEditorNames` | If that class is compiled into the robot program, every constant is checked against what was loaded. | No check. |

## Boot failures

`load` throws these, and the robot program stops at startup.

| Exception | Message starts with | Meaning |
| --- | --- | --- |
| `IllegalStateException` | `path <file>:` | That path file could not be read or built. The rest of the message is the reason. |
| `IllegalStateException` | `auto <file>:` | That auto file could not be read, or it drives a path that is not in the folder. |
| `IllegalStateException` | `robot.json has no such footprint:` | A path starts with a footprint, or an event switches to one, that `robot.json` does not list. The message names each path and event, and lists the footprints that exist. |
| `IllegalStateException` | `field <file>:` | `field.json` is not valid. The reason follows. |
| `IllegalStateException` | `named points in <file>:` | `.pathproject.json` could not be read. |
| `IllegalStateException` | `<class> doesn't match deploy/paths:` | The [generated names](/files/generated-names/) are stale. Each missing constant is listed with what it wanted: a path file, an auto file, an event, or a named point. Save the project in the editor, then build and deploy again. |
| `IllegalArgumentException` | varies | `robot.json` has a bad footprint or a bumper size that is not positive. |
| `UncheckedIOException` | | A file exists but could not be read from disk. |
| the robot file reader's error | | `robot.json` is invalid. It fails at step 1. See [The robot file](/files/robot-file/). |

:::caution
A `deploy/paths` folder that does not exist is not an error. The library loads with no paths, and the first `follow` throws. If every path is "missing", check that the folder was deployed.
:::

## Good to know

- **The field frame** is WPILib 2027's: the origin at the field center, +X toward the blue alliance wall.
- **Starting a drawn path does no path work.** The command follows the object built at load, on either alliance. Nothing is rebuilt for blue. Only a robot [behind the start](/guides/follow-a-path/#start-off-the-path) has the path's speeds planned again, to get there already moving.
- **Every event needs a command.** In the scheduler's first loop, just after the robot's constructor, the library throws `IllegalStateException` listing the events, and the autos' commands, that have none. `allowUnboundEvents()` turns this off.
- **An event's command is looked up when the event fires**, so an `on` after a path command was built still counts.
- **The alliance is read when a command starts**, not when it is built.
- **With no `field.json` the library knows no walls.** On a real field, deploy the field file so planned paths stay inside the walls and around the obstacles.
- **On-the-fly paths are planned at 4 m/s and 6 m/s²** unless `robot.json` sets `onTheFlyMaxMetersPerSecond` and `onTheFlyMaxMetersPerSecondSquared`.

## The other classes

The rest of the library is documented in its source, which ships with the vendordep. Ctrl-click a class in VS Code to
read it. These are the ones robot code is most likely to use on its own:

| Class | Package | What it is for |
| --- | --- | --- |
| `Path` | `frc.team5712.path.core` | A built path: its length, its time, and where the robot is at any distance or time |
| `RobotConfig` | `frc.team5712.path.core` | The numbers in `robot.json`, and the limits worked out from them |
| `StoppingLaw` | `frc.team5712.path.follow` | The fastest speed that can still stop in time, for an assist of your own |
| `OutputLimiter` | `frc.team5712.path.follow` | Holds a velocity to what the tires and motors can do |
| `WheelForces` | `frc.team5712.path.follow` | Shares an acceleration out between the wheels |
| `PathFollower` | `frc.team5712.path.follow` | One path being driven. Start here to read how it works. |

## More

- [Follow a path](/guides/follow-a-path/), [Do something along the way](/guides/events/), [Drive to a spot](/guides/drive-to-pose/) and [Go around obstacles](/guides/drive-to-pose/#go-around-obstacles): the guides.
- [Red and blue](/guides/follow-a-path/#red-and-blue) and [The field frame](/concepts/planning/#the-field-frame): written for red, turned for blue.
- [The drivetrain](/start/#2-connect-your-drivetrain): what the library needs from `drive`.
