package frc.team5712.myelin;

import frc.team5712.path.core.FieldFrame;
import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.Path;
import frc.team5712.path.core.PathSample;
import frc.team5712.path.core.Pose;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.follow.FollowerConfig;
import frc.team5712.path.plan.Planner;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.BiConsumer;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.DoubleSupplier;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.function.UnaryOperator;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.math.geometry.Translation2d;
import org.wpilib.math.kinematics.ChassisVelocities;
import org.wpilib.opmode.OpMode;
import org.wpilib.system.Timer;
import org.wpilib.tunable.Selectable;

/**
 * Everything the two {@code Myelin} classes share, which is all but the drivetrain's type and the commands themselves:
 * one is in {@code src/commandsV3}, the other in {@code src/commandsV2}, and a robot's jar has one of them. Robot code
 * uses {@code Myelin} and never names this class.
 *
 * <p>Nothing in this folder may use a type of either framework: it is built without them.
 *
 * @param <M> the library object itself, so the options chain
 * @param <C> the framework's command, which events are bound to
 * @param <P> the framework's path command
 */
public abstract class MyelinBase<M extends MyelinBase<M, C, P>, C, P extends C> {
  final PathLibrary library;
  final Supplier<Pose2d> pose;
  final Supplier<ChassisVelocities> fieldVelocity;
  final DriveOutput output;
  private final Map<String, C> eventCommands = new HashMap<>();
  FollowerConfig settings;
  FieldFrame blueFrame = FieldFrame.BLUE_HALF_TURN;
  DoubleSupplier clock = Timer::getTimestamp;
  BooleanSupplier isRed;
  Supplier<String> footprint;
  Consumer<PathStatus> statusListener;
  Consumer<PathPlan> planListener;
  Consumer<AutoStatus> autoListener;
  /** What its Telemetry tables' names start with: nothing, but for {@link WarmUp}. */
  String tables = "";
  /** A path's last command where it ended still moving, for the path that starts next. */
  private FieldSpeeds handedCommand;
  private double handedAt = Double.NEGATIVE_INFINITY;
  /** A path that starts within this long of a rolling end carries on from its command. */
  static final double HAND_OVER_SECONDS = 0.1;

  MyelinBase(PathLibrary library, Supplier<Pose2d> pose, Supplier<ChassisVelocities> fieldVelocity,
      Consumer<ChassisVelocities> fieldOutput) {
    this.library = library;
    this.pose = pose;
    this.fieldVelocity = fieldVelocity;
    this.output = new DriveOutput(fieldOutput);
    this.settings = library.followerSettings();
  }

  /** This object, as its own type. */
  abstract M self();

  /** The framework's command that drives {@code run}. */
  abstract P command(PathRun run);

  /** Starts {@code command}, from robot code that isn't a command. */
  abstract void schedule(C command);

  /** Cancels {@code command}, if it is running. */
  abstract void unschedule(C command);

  /** A command that calls {@code first}, then runs {@code command} in the same loop. */
  abstract C startingWith(String name, Runnable first, C command);

  /** A command that does nothing. */
  abstract C nothing(String name);

  /** The framework's command that runs {@code steps} one after another, telling {@code log} as each starts and ends. */
  abstract C sequence(String name, List<C> steps, AutoTelemetry log);

  // ------------------------------------------------------------------------------ options

  /**
   * Sends the feed-forward too: each loop, {@code drive} gets the velocity and the push every wheel needs for
   * the acceleration the command asked for, in place of the velocity-only output. See {@link WheelForceDrive}
   * for the drivetrain's side.
   *
   * @param moduleLocations the modules' positions, in the drivetrain's order
   */
  public M withWheelForces(Translation2d[] moduleLocations, WheelForceDrive drive) {
    output.withWheelForces(library.robot(), moduleLocations, drive);
    return self();
  }

  /**
   * Sends each module's drive feed-forward too, as PathPlanner's {@code AutoBuilder} does: each loop, {@code
   * drive} gets the field velocity and a {@link DriveFeedforwards} (every module's acceleration, push and torque
   * current along its direction, its whole push robot-relative, and the ramp for its drive motor's Motion Magic), in
   * place of the velocity-only output. For a drivetrain that runs its own modules; CTRE's swerve takes {@link
   * #withWheelForces} instead. If both are called, the last one called is used.
   *
   * @param moduleLocations the modules' positions, in the drivetrain's order
   */
  public M withFeedforwards(Translation2d[] moduleLocations,
      BiConsumer<ChassisVelocities, DriveFeedforwards> drive) {
    output.withFeedforwards(library.robot(), moduleLocations, drive);
    return self();
  }

  /**
   * Changes the follower's settings for every command built after this, e.g. {@code withSettings(s ->
   * s.latencySeconds(0.07).easeInPerSecond(8))}. The settings are {@link FollowerConfig}'s: {@code
   * latencySeconds} (measure it on the robot), {@code crossTrackKp}, {@code headingKp}, {@code
   * brakeMetersPerSecondSquared}, {@code easeInPerSecond}, {@code headingEaseInPerSecond}, {@code
   * positionToleranceMeters} and {@code headingToleranceRadians}.
   */
  public M withSettings(UnaryOperator<FollowerConfig.Builder> change) {
    this.settings = change.apply(settings.toBuilder()).build();
    return self();
  }

  /**
   * For a field that is mirrored, not turned, between the alliances: blue is red reflected, not rotated. Call it
   * right after {@code load}: paths and points saved for blue by an older editor are read again to match.
   */
  public M withMirroredField() {
    this.blueFrame = FieldFrame.BLUE_MIRROR;
    library.mirrorOlderFiles();
    return self();
  }

  /**
   * Every command plans with this footprint (robot.json's, or {@code "bumpers"}, the default), read as each
   * one starts: e.g. {@code () -> intake.isOut() ? "intakeOut" : "bumpers"}.
   */
  public M withFootprint(Supplier<String> footprintName) {
    this.footprint = footprintName;
    return self();
  }

  /** Replaces the clock (default {@code Timer.getTimestamp()}), e.g. for tests or replay. */
  public M withClock(DoubleSupplier seconds) {
    this.clock = seconds;
    return self();
  }

  /**
   * Hands every loop of every running path to {@code listener}, for robot code that logs its own way: e.g.
   * {@code withStatusListener(s -> Logger.recordOutput("Path/Status", PathStatus.struct, s))} makes them an
   * AdvantageKit output that a replay regenerates. The library still publishes the same numbers under {@code
   * /Telemetry/Path/<name>/} (the editor's live view reads them there).
   */
  public M withStatusListener(Consumer<PathStatus> listener) {
    this.statusListener = listener;
    return self();
  }

  /**
   * Hands {@code listener} the path the robot is to follow, when one starts and when one is planned again, and an empty
   * one when it ends: what {@link #withStatusListener} is for the loops. See {@link PathPlan}.
   */
  public M withPlanListener(Consumer<PathPlan> listener) {
    this.planListener = listener;
    return self();
  }

  /** Tells {@code listener} each time a step of an {@link #auto} starts or ends. See {@link AutoStatus}. */
  public M withAutoListener(Consumer<AutoStatus> listener) {
    this.autoListener = listener;
    return self();
  }

  /** Replaces the alliance lookup (default: the driver station, read as each command starts). */
  public M withAlliance(BooleanSupplier isRed) {
    this.isRed = isRed;
    return self();
  }

  // ------------------------------------------------------------------------------ events

  /** Runs {@code command} whenever a path fires the event {@code event} ({@code Events.X}), or an auto gets to it. */
  public M on(EventId event, C command) {
    return on(event.eventName(), command);
  }

  /** {@link #on(EventId, Object)} by the event's name as the editor shows it. */
  public M on(String eventName, C command) {
    eventCommands.put(eventName, command);
    return self();
  }

  /**
   * Fails unless every event the paths use, and every command the autos run, has a command: call it after the
   * {@code on(...)}s, so a forgotten one is a boot error and not a path that silently does nothing.
   */
  public M requireAllEventsBound() {
    Set<String> unbound = unboundEventNames();
    if (!unbound.isEmpty()) {
      throw new IllegalStateException("events with no command bound: " + String.join(", ", unbound)
          + " (bind each with myelin.on(Events.X, command))");
    }
    return self();
  }

  // ------------------------------------------------------------------------------ the commands

  /** Follows the drawn path {@code path} ({@code Paths.X}), firing its events. Flipped on blue. */
  public P follow(PathId path) {
    return follow(path.fileName());
  }

  /** {@link #follow(PathId)} by the path file's name, without {@code .path.json}. */
  public P follow(String pathName) {
    return command(PathRun.following(this, pathName, library.get(pathName)));
  }

  /**
   * Drives to a pose and stops on it, round the field's obstacles (field.json; with none, straight there).
   * Write the pose for the red alliance: it is turned for blue when the command starts.
   */
  public P driveTo(Pose2d redGoal) {
    return command(PathRun.planning(this, "Pathfind", frame -> frame.fromRed(Conversions.toPose(redGoal)), null));
  }

  /** Drives to an editor named point ({@code Points.X}), arriving at {@code heading}. Both turned for blue. */
  public P driveTo(PointId point, Rotation2d heading) {
    return driveTo(point.pointName(), heading);
  }

  /** {@link #driveTo(PointId, Rotation2d)} by the point's name as the editor shows it. */
  public P driveTo(String pointName, Rotation2d heading) {
    double[] xy = library.namedPoint(pointName);
    return command(PathRun.planning(this, "Pathfind " + pointName,
        frame -> frame.fromRed(new Pose(xy[0], xy[1], heading.getRadians())), null));
  }

  /**
   * Drives to a pose that was measured, not written: where a camera says the goal is, or a spot worked out
   * from the field map's tags. It is used as it is, never turned for blue, and read when the command starts and
   * again at each re-plan.
   */
  public P driveToMeasured(Supplier<Pose2d> goal) {
    return command(PathRun.planning(this, "Pathfind", frame -> Conversions.toPose(goal.get()), null));
  }

  /**
   * Drives to the start of the drawn path {@code path} from wherever the robot is, arriving along its first
   * direction at its start speed, then follows it.
   */
  public P driveToThenFollow(PathId path) {
    return driveToThenFollow(path.fileName());
  }

  /** {@link #driveToThenFollow(PathId)} by the path file's name. */
  public P driveToThenFollow(String pathName) {
    Path path = library.get(pathName);
    PathRun follow = PathRun.following(this, pathName, path);
    return command(PathRun.planning(this, "Pathfind to " + pathName, frame -> start(path, frame), follow));
  }

  /**
   * Runs the auto {@code auto} ({@code Autos.X}), as the editor plays it: its paths and commands one after another,
   * each starting when the one before it has finished. The commands are the ones bound with {@link #on}, so bind them
   * first. It holds what every step requires from start to end, as any sequence of commands does.
   *
   * <p>A path that ends moving hands its speed to a path right after it. Before a command, or at the auto's end, the
   * robot is told to stop instead.
   */
  public C auto(AutoId auto) {
    return auto(auto.autoName());
  }

  /** {@link #auto(AutoId)} by the auto's name as the editor shows it. */
  public C auto(String autoName) {
    List<AutoFile.Step> steps = library.auto(autoName).steps();
    List<C> commands = new ArrayList<>();
    for (int i = 0; i < steps.size(); i++) {
      AutoFile.Step step = steps.get(i);
      if (step.path() != null) {
        PathRun run = PathRun.following(this, step.path(), library.get(step.path()));
        if (i + 1 == steps.size() || steps.get(i + 1).path() == null) {
          run.setStopAtEnd();
        }
        commands.add(command(run));
        continue;
      }
      C c = eventCommands.get(step.command());
      if (c == null) {
        throw new IllegalStateException("auto " + autoName + " runs \"" + step.command()
            + "\", which has no command yet: call myelin.on(\"" + step.command() + "\", command) first");
      }
      commands.add(c);
    }
    return sequence(autoName, commands, new AutoTelemetry(autoName, steps, this));
  }

  /**
   * Puts every auto made in the editor on the Driver Station's list, by its name, so none needs a class of its own. Call it
   * at the end of the robot's constructor, after {@link #on}: an auto with a command that isn't bound fails there. Then
   * publish the list:
   *
   * <pre>{@code
   * myelin.addAutos((name, auto) -> addOpMode(RobotMode.AUTONOMOUS, name, auto), drive::setPose);
   * publishOpModes();
   * }</pre>
   *
   * @param add adds one auto to the robot's list
   * @param setPose given the auto's start pose ({@link #autoStartPose}) as it starts, to set the robot's pose to. An auto
   *     with no path in it has none
   */
  public void addAutos(BiConsumer<String, Supplier<OpMode>> add, Consumer<Pose2d> setPose) {
    for (String name : autoNames()) {
      C command = auto(name);
      boolean drives = hasPath(name);
      add.accept(name, () -> new OpMode() {
        @Override
        public void start() {
          if (drives) {
            setPose.accept(autoStartPose(name));
          }
          schedule(command);
        }

        @Override
        public void end() {
          unschedule(command);
        }
      });
    }
  }

  /**
   * A chooser with every auto made in the editor, and None, for a dashboard. {@code defaultAuto} ({@code Autos.X}) is
   * picked until someone picks another. Each is the auto's command, and starts by giving {@code setPose} its start pose
   * ({@link #startPose(AutoId)}), if it has a path in it. Call this once, in the robot's constructor, after {@link #on}: an
   * auto with a command that isn't bound fails there.
   *
   * <pre>{@code
   * autoChooser = myelin.buildAutoChooser(Autos.TWO_SHOTS, drive::setPose);
   * autoChooser.add("Two piece", AutoRoutines.twoPiece(this)); // autos written in code go in too
   * Tunables.publish("Auto", autoChooser);
   * }</pre>
   *
   * Then schedule {@code autoChooser.getSelected()} as autonomous starts.
   */
  public Selectable<C> buildAutoChooser(AutoId defaultAuto, Consumer<Pose2d> setPose) {
    return buildAutoChooser(defaultAuto.autoName(), setPose);
  }

  /** {@link #buildAutoChooser(AutoId, Consumer)} by the auto's name as the editor shows it. */
  public Selectable<C> buildAutoChooser(String defaultAutoName, Consumer<Pose2d> setPose) {
    library.auto(defaultAutoName); // a name that isn't there fails now, and doesn't leave the robot sitting still
    Selectable<C> chooser = buildAutoChooser(setPose);
    chooser.setDefault(defaultAutoName);
    return chooser;
  }

  /** {@link #buildAutoChooser(AutoId, Consumer)} with None picked until someone picks an auto. */
  public Selectable<C> buildAutoChooser(Consumer<Pose2d> setPose) {
    Selectable<C> chooser = new Selectable<>();
    chooser.addDefault("None", nothing("None"));
    for (String name : autoNames()) {
      C command = auto(name);
      chooser.add(name, hasPath(name) ? startingWith(name, () -> setPose.accept(autoStartPose(name)), command) : command);
    }
    return chooser;
  }

  private boolean hasPath(String autoName) {
    return library.auto(autoName).steps().stream().anyMatch(s -> s.path() != null);
  }

  // ------------------------------------------------------------------------------ where they start

  /**
   * Where the robot is put down for the auto {@code auto} ({@code Autos.X}): the start of its first path, on the alliance
   * now. For setting the robot's pose, or checking it is in its place.
   */
  public Pose2d startPose(AutoId auto) {
    return autoStartPose(auto.autoName());
  }

  /** {@link #startPose(AutoId)} by the auto's name as the editor shows it. */
  public Pose2d autoStartPose(String autoName) {
    return library.auto(autoName).steps().stream().filter(s -> s.path() != null).findFirst()
        .map(s -> pathStartPose(s.path()))
        .orElseThrow(() -> new IllegalStateException("auto " + autoName + " has no path in it, so no start pose"));
  }

  /** Where the path {@code path} ({@code Paths.X}) starts, and which way the robot faces there, on the alliance now. */
  public Pose2d startPose(PathId path) {
    return pathStartPose(path.fileName());
  }

  /** {@link #startPose(PathId)} by the path file's name. */
  public Pose2d pathStartPose(String pathName) {
    return Conversions.toPose2d(start(library.get(pathName), frame()));
  }

  /**
   * Teleop driving at the limits the paths use: the sticks through the limiter. Make one per command.
   */
  public DriverAssist driverAssist() {
    return new DriverAssist(this);
  }

  // ------------------------------------------------------------------------------ what was loaded

  /** The built path {@code path} ({@code Paths.X}), in the library's own types: its length, time and samples. */
  public Path path(PathId path) {
    return library.get(path);
  }

  /** {@link #path(PathId)} by the path file's name. */
  public Path path(String pathName) {
    return library.get(pathName);
  }

  /** The robot's numbers, from robot.json. */
  public RobotConfig robot() {
    return library.robot();
  }

  /** The follower's settings in use ({@link #withSettings}). */
  public FollowerConfig settings() {
    return settings;
  }

  /** Every path loaded, by file name, sorted. */
  public Set<String> pathNames() {
    return library.all().keySet();
  }

  /** Every auto loaded, by name, sorted. */
  public Set<String> autoNames() {
    return library.autos().keySet();
  }

  /** Every event name the paths use and command the autos run, sorted. */
  public Set<String> eventNames() {
    return library.eventNames();
  }

  /** The events with no command yet ({@link #on}), sorted. */
  public Set<String> unboundEventNames() {
    Set<String> names = library.eventNames();
    names.removeAll(eventCommands.keySet());
    return names;
  }

  /** Every named point loaded. */
  public Set<String> pointNames() {
    return library.namedPoints().keySet();
  }

  /**
   * A named point ({@code Points.X}), for the red alliance, from the middle of the field.
   */
  public Translation2d point(PointId point) {
    return point(point.pointName());
  }

  /** {@link #point(PointId)} by the point's name. */
  public Translation2d point(String pointName) {
    double[] xy = library.namedPoint(pointName);
    return new Translation2d(xy[0], xy[1]);
  }

  /**
   * The planner over field.json's obstacles for the bumpers, built at load: for code that plans
   * by hand with {@code frc.team5712.path.plan}.
   */
  public Planner planner() {
    return library.planner();
  }

  /** How long loading took, milliseconds: every path built, then the planners with their warm-up. */
  public double loadMillis() {
    return library.buildMillis() + library.fieldMillis();
  }

  // ------------------------------------------------------------------------------ the alliance

  /**
   * True on red: {@link #withAlliance}'s answer, or the driver station's when none was given. Unknown counts as
   * red, so a path runs as drawn.
   */
  public boolean isRed() {
    return frame() == FieldFrame.RED;
  }

  /**
   * A pose written for red, on the alliance now: turned for blue, or mirrored with {@link #withMirroredField},
   * the way the library's own goals and paths are.
   */
  public Pose2d forAlliance(Pose2d redPose) {
    return Conversions.toPose2d(frame().fromRed(Conversions.toPose(redPose)));
  }

  /**
   * The field heading the driver's "forward" faces, away from their own wall: 0 on red and π on blue.
   */
  public Rotation2d driverForward() {
    // +X is toward the blue wall, so red's driver faces 0
    return new Rotation2d(frame().headingFromRed(0.0));
  }

  // ------------------------------------------------------------------------------ frames (library side)

  /** The alliance's frame now: red, or the blue flip. */
  FieldFrame frame() {
    if (isRed == null) {
      return Conversions.allianceFrame(blueFrame);
    }
    return isRed.getAsBoolean() ? FieldFrame.RED : blueFrame;
  }

  Pose measuredPose() {
    return Conversions.toPose(pose.get());
  }

  FieldSpeeds measuredVelocity() {
    return Conversions.toFieldSpeeds(fieldVelocity.get());
  }

  /** The command bound to an event, or null. */
  C eventCommand(String eventName) {
    return eventCommands.get(eventName);
  }

  /** Sends a command to the drivetrain. */
  void send(FieldSpeeds velocity, FieldSpeeds acceleration, double headingRadians) {
    output.send(velocity, acceleration, headingRadians, clock.getAsDouble());
  }

  // ------------------------------------------------------------------------------ hand-overs

  /** A path ended still moving at {@code command}: the next path to start carries on from it. */
  void leaveHandOver(FieldSpeeds command, double timeSeconds) {
    handedCommand = command;
    handedAt = timeSeconds;
  }

  /** The command of a path that has just ended still moving, or null: taken once. */
  FieldSpeeds takeHandOver(double timeSeconds) {
    FieldSpeeds c = timeSeconds - handedAt <= HAND_OVER_SECONDS && timeSeconds >= handedAt ? handedCommand : null;
    handedCommand = null;
    return c;
  }

  /** Where to go, in the real field frame, given the frame the robot runs in. */
  interface Goal extends Function<FieldFrame, Pose> {}

  /** The start of a library path, in the frame it will run in. */
  static Pose start(Path path, FieldFrame frame) {
    PathSample p = path.sample(0.0);
    return frame.fromRed(new Pose(p.xMeters(), p.yMeters(), p.headingRadians()));
  }

  /** The direction a library path sets off in, in the frame it will run in. */
  static double startTangent(Path path, FieldFrame frame) {
    PathSample p = path.sample(0.0);
    return frame.fromRed(new Pose(p.xMeters(), p.yMeters(), Math.atan2(p.tangentY(), p.tangentX()))).headingRadians();
  }
}
