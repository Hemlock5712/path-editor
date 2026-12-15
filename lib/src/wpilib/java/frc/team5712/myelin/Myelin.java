package frc.team5712.myelin;

import frc.team5712.path.core.FieldFrame;
import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.Path;
import frc.team5712.path.core.PathSample;
import frc.team5712.path.core.Pose;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.follow.FollowerConfig;
import frc.team5712.path.plan.Pathfinder;
import java.io.File;
import java.util.Set;
import java.util.function.BiConsumer;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.DoubleSupplier;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.function.UnaryOperator;
import org.wpilib.command3.Command;
import org.wpilib.command3.Mechanism;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.math.geometry.Translation2d;
import org.wpilib.math.kinematics.ChassisVelocities;
import org.wpilib.system.Timer;

/**
 * The path library, wired to one drivetrain. Build it once, in the drivetrain's constructor:
 *
 * <pre>
 * Myelin myelin = Myelin.load(this, this::getPose, this::getFieldVelocity, this::driveFieldVelocity);
 * </pre>
 *
 * It loads everything in {@code deploy/paths} (the paths drawn in the editor, robot.json, field.json and the
 * named points) and builds it all there and then, so starting a command later does no path work. A bad file
 * fails here, at boot. Then there are four things to learn:
 *
 * <pre>
 * myelin.follow(Paths.TO_REEF)                        // a drawn path
 * myelin.driveTo(new Pose2d(2, 1, Rotation2d.ZERO))  // to a pose, round the field's obstacles
 * myelin.driveToThenFollow(Paths.TO_REEF)             // to a path's start, then the path
 * myelin.on(Events.INTAKE_DOWN, intake.lower())       // an event drawn in the editor runs a command
 * </pre>
 *
 * The first three give a {@link PathCommand}. Poses, named points and paths are written for the blue alliance
 * and turned for red when the command starts; {@link #driveToMeasured} takes a pose as it is.
 *
 * <p>{@code Paths}, {@code Events} and {@code Points} are the editor's generated {@code PathEditorNames}: a
 * misspelt or renamed name is a compile error. Every method that takes one also takes the plain name.
 *
 * <p>Options, all set once after {@code load}: {@link #withWheelForces} (send the feed-forward), {@link
 * #withSettings} (the follower's few tuning numbers), {@link #withMirroredField}, {@link #withCornerOrigin}
 * and {@link #withFootprint}. {@link #driverAssist} gives teleop the same limits.
 */
public final class Myelin {
  final PathLibrary library;
  final Mechanism drive;
  final Supplier<Pose2d> pose;
  final Supplier<ChassisVelocities> fieldVelocity;
  final DriveOutput output;
  FollowerConfig settings;
  FieldFrame redFrame = FieldFrame.RED_HALF_TURN;
  DoubleSupplier clock = Timer::getTimestamp;
  BooleanSupplier isRed;
  Supplier<String> footprint;
  Consumer<PathStatus> statusListener;
  /** The field's size when poses are written from the blue corner; NaN when they are written from the centre. */
  double cornerLength = Double.NaN;
  double cornerWidth = Double.NaN;
  /** A path's last command where it ended still moving, for the path that starts next. */
  private FieldSpeeds handedCommand;
  private double handedAt = Double.NEGATIVE_INFINITY;
  /** A path that starts within this long of a rolling end carries on from its command. */
  static final double HAND_OVER_SECONDS = 0.1;

  Myelin(PathLibrary library, Mechanism drive, Supplier<Pose2d> pose, Supplier<ChassisVelocities> fieldVelocity,
      Consumer<ChassisVelocities> fieldOutput) {
    this.library = library;
    this.drive = drive;
    this.pose = pose;
    this.fieldVelocity = fieldVelocity;
    this.output = new DriveOutput(fieldOutput);
    this.settings = library.followerSettings();
  }

  /**
   * Loads {@code deploy/paths} and wires the library to the drivetrain.
   *
   * @param drive the drivetrain mechanism every command will require
   * @param pose the measured field pose
   * @param fieldVelocity the measured field-relative velocity
   * @param fieldOutput takes the field-relative velocity to drive at
   */
  public static Myelin load(Mechanism drive, Supplier<Pose2d> pose, Supplier<ChassisVelocities> fieldVelocity,
      Consumer<ChassisVelocities> fieldOutput) {
    return new Myelin(PathLibrary.loadAll(), drive, pose, fieldVelocity, fieldOutput);
  }

  /** {@link #load(Mechanism, Supplier, Supplier, Consumer)} from any folder laid out like deploy/paths. */
  public static Myelin load(File dir, Mechanism drive, Supplier<Pose2d> pose,
      Supplier<ChassisVelocities> fieldVelocity, Consumer<ChassisVelocities> fieldOutput) {
    return new Myelin(PathLibrary.loadAll(dir), drive, pose, fieldVelocity, fieldOutput);
  }

  // ------------------------------------------------------------------------------ options

  /**
   * Sends the feed-forward too: each loop, {@code drive} gets the velocity and the push every wheel needs for
   * the acceleration the command asked for, in place of the velocity-only output. See {@link WheelForceDrive}
   * for the drivetrain's side.
   *
   * @param moduleLocations the modules' positions, in the drivetrain's order
   */
  public Myelin withWheelForces(Translation2d[] moduleLocations, WheelForceDrive drive) {
    output.withWheelForces(library.robot(), moduleLocations, drive);
    return this;
  }

  /**
   * Sends each module's drive feed-forward too, as PathPlanner's {@code AutoBuilder} does: each loop, {@code
   * drive} gets the field velocity and a {@link DriveFeedforwards} (every module's acceleration, push and torque
   * current along its direction, and its whole push robot-relative), in place of the velocity-only output. For a
   * drivetrain that runs its own modules; CTRE's swerve takes {@link #withWheelForces} instead. If both are
   * called, the last one called is used.
   *
   * @param moduleLocations the modules' positions, in the drivetrain's order
   */
  public Myelin withFeedforwards(Translation2d[] moduleLocations,
      BiConsumer<ChassisVelocities, DriveFeedforwards> drive) {
    output.withFeedforwards(library.robot(), moduleLocations, drive);
    return this;
  }

  /**
   * Changes the follower's settings for every command built after this, e.g. {@code withSettings(s ->
   * s.latencySeconds(0.07).easeInPerSecond(8))}. The settings are {@link FollowerConfig}'s: {@code
   * latencySeconds} (measure it on the robot), {@code crossTrackKp}, {@code headingKp}, {@code
   * brakeMetersPerSecondSquared}, {@code easeInPerSecond}, {@code headingEaseInPerSecond}, {@code
   * positionToleranceMeters} and {@code headingToleranceRadians}.
   */
  public Myelin withSettings(UnaryOperator<FollowerConfig.Builder> change) {
    this.settings = change.apply(settings.toBuilder()).build();
    return this;
  }

  /** For a field that is mirrored, not turned, between the alliances: red is blue reflected, not rotated. */
  public Myelin withMirroredField() {
    this.redFrame = FieldFrame.RED_MIRROR;
    return this;
  }

  /**
   * For a robot whose poses are written from the blue alliance's corner, +X toward the red wall (WPILib before
   * the 2027 field frame). The library writes them from the middle of the field, +X toward the blue wall, and
   * with this it converts everything that crosses: the poses and velocities it reads, the goals it is given,
   * and the velocities and forces it sends. Delete the call once the robot's WPILib has the origin in the
   * middle.
   *
   * @param fieldLengthMeters blue wall to red wall
   * @param fieldWidthMeters across
   */
  public Myelin withCornerOrigin(double fieldLengthMeters, double fieldWidthMeters) {
    this.cornerLength = fieldLengthMeters;
    this.cornerWidth = fieldWidthMeters;
    return this;
  }

  /**
   * Every command plans with this footprint (robot.json's, or {@code "bumpers"}, the default), read as each
   * one starts: e.g. {@code () -> intake.isOut() ? "intakeOut" : "bumpers"}.
   */
  public Myelin withFootprint(Supplier<String> footprintName) {
    this.footprint = footprintName;
    return this;
  }

  /** Replaces the clock (default {@code Timer.getTimestamp()}), e.g. for tests or replay. */
  public Myelin withClock(DoubleSupplier seconds) {
    this.clock = seconds;
    return this;
  }

  /**
   * Hands every loop of every running path to {@code listener}, for robot code that logs its own way: e.g.
   * {@code withStatusListener(s -> Logger.recordOutput("Path/CrossTrack", s.crossTrackMeters()))} makes them
   * AdvantageKit outputs that a replay regenerates. The library still publishes the same numbers under {@code
   * /Telemetry/Path/<name>/} (the editor's live view reads them there).
   */
  public Myelin withStatusListener(Consumer<PathStatus> listener) {
    this.statusListener = listener;
    return this;
  }

  /** Replaces the alliance lookup (default: the driver station, read as each command starts). */
  public Myelin withAlliance(BooleanSupplier isRed) {
    this.isRed = isRed;
    return this;
  }

  // ------------------------------------------------------------------------------ events

  /** Runs {@code command} whenever a path fires the event {@code event} ({@code Events.X}). */
  public Myelin on(EventId event, Command command) {
    return on(event.eventName(), command);
  }

  /** {@link #on(EventId, Command)} by the event's name as the editor shows it. */
  public Myelin on(String eventName, Command command) {
    library.bindEvent(eventName, command);
    return this;
  }

  /**
   * Fails unless every event the path files use has a command: call it after the {@code on(...)}s, so a
   * forgotten event is a boot error and not a path that silently does nothing.
   */
  public Myelin requireAllEventsBound() {
    library.requireAllEventsBound();
    return this;
  }

  // ------------------------------------------------------------------------------ the commands

  /** Follows the drawn path {@code path} ({@code Paths.X}), firing its events. Flipped on red. */
  public PathCommand follow(PathId path) {
    return follow(path.fileName());
  }

  /** {@link #follow(PathId)} by the path file's name, without {@code .path.json}. */
  public PathCommand follow(String pathName) {
    return PathCommand.following(this, pathName, library.get(pathName));
  }

  /**
   * Drives to a pose and stops on it, round the field's obstacles (field.json; with none, straight there).
   * Write the pose for the blue alliance: it is turned for red when the command starts.
   */
  public PathCommand driveTo(Pose2d blueGoal) {
    // converted when the command starts, not here: withCornerOrigin may be called after this
    return PathCommand.planning(this, "Pathfind", frame -> frame.fromBlue(poseIn(blueGoal)), null);
  }

  /** Drives to an editor named point ({@code Points.X}), arriving at {@code heading}. Both turned for red. */
  public PathCommand driveTo(PointId point, Rotation2d heading) {
    return driveTo(point.pointName(), heading);
  }

  /** {@link #driveTo(PointId, Rotation2d)} by the point's name as the editor shows it. */
  public PathCommand driveTo(String pointName, Rotation2d heading) {
    double[] xy = library.namedPoint(pointName);
    return PathCommand.planning(this, "Pathfind " + pointName,
        frame -> frame.fromBlue(new Pose(xy[0], xy[1], headingIn(heading.getRadians()))), null);
  }

  /**
   * Drives to a pose that was measured, not written: where a camera says the goal is, or a spot worked out
   * from the field map's tags. It is used as it is, never turned for red, and read when the command starts and
   * again at each re-plan.
   */
  public PathCommand driveToMeasured(Supplier<Pose2d> goal) {
    return PathCommand.planning(this, "Pathfind", frame -> poseIn(goal.get()), null);
  }

  /**
   * Drives to the start of the drawn path {@code path} from wherever the robot is, arriving along its first
   * direction at its start speed, then follows it.
   */
  public PathCommand driveToThenFollow(PathId path) {
    return driveToThenFollow(path.fileName());
  }

  /** {@link #driveToThenFollow(PathId)} by the path file's name. */
  public PathCommand driveToThenFollow(String pathName) {
    Path path = library.get(pathName);
    PathCommand follow = PathCommand.following(this, pathName, path);
    return PathCommand.planning(this, "Pathfind to " + pathName, frame -> start(path, frame), follow);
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

  /** Every event name the paths use, sorted. */
  public Set<String> eventNames() {
    return library.eventNames();
  }

  /** The events with no command yet ({@link #on}), sorted. */
  public Set<String> unboundEventNames() {
    return library.unboundEventNames();
  }

  /** Every named point loaded. */
  public Set<String> pointNames() {
    return library.namedPoints().keySet();
  }

  /**
   * A named point ({@code Points.X}), for the blue alliance, written as the robot's own pose is written: from
   * the blue corner once {@link #withCornerOrigin} is set, else from the middle of the field.
   */
  public Translation2d point(PointId point) {
    return point(point.pointName());
  }

  /** {@link #point(PointId)} by the point's name. */
  public Translation2d point(String pointName) {
    double[] xy = library.namedPoint(pointName);
    return poseOut(new Pose(xy[0], xy[1], 0.0)).getTranslation();
  }

  /**
   * The pathfinder over field.json's obstacles for the bumpers, its graph built at load: for code that plans
   * by hand with {@code frc.team5712.path.plan}. It works in the library's own frame (the middle of the field,
   * +X toward the blue wall) whatever {@link #withCornerOrigin} says.
   */
  public Pathfinder pathfinder() {
    return library.pathfinder();
  }

  /** How long loading took, milliseconds: every path built, then the field's graph with the planner's warm-up. */
  public double loadMillis() {
    return library.buildMillis() + library.fieldMillis();
  }

  // ------------------------------------------------------------------------------ the alliance

  /** True on red: {@link #withAlliance}'s answer, or the driver station's when none was given. */
  public boolean isRed() {
    return frame() != FieldFrame.BLUE;
  }

  /**
   * A pose written for blue, on the alliance now: turned for red, or mirrored with {@link #withMirroredField},
   * the way the library's own goals and paths are. Written and returned as the robot's pose is written.
   */
  public Pose2d forAlliance(Pose2d bluePose) {
    return poseOut(frame().fromBlue(poseIn(bluePose)));
  }

  /**
   * The field heading the driver's "forward" faces, away from their own wall, as the robot's pose is written:
   * from the blue corner ({@link #withCornerOrigin}) 0 on blue and π on red; from the middle π on blue and 0 on
   * red.
   */
  public Rotation2d driverForward() {
    // in the library's frame +X is toward the blue wall, so blue's driver faces π
    return poseOut(new Pose(0.0, 0.0, frame().headingFromBlue(Math.PI))).getRotation();
  }

  // ------------------------------------------------------------------------------ frames (library side)

  /** The alliance's frame now: blue, or the red flip. */
  FieldFrame frame() {
    if (isRed == null) {
      return Conversions.allianceFrame(redFrame);
    }
    return isRed.getAsBoolean() ? redFrame : FieldFrame.BLUE;
  }

  boolean cornerOrigin() {
    return !Double.isNaN(cornerLength);
  }

  /** A pose from the robot's code, in the library's frame. */
  Pose poseIn(Pose2d p) {
    if (!cornerOrigin()) {
      return Conversions.toPose(p);
    }
    return new Pose(cornerLength / 2.0 - p.getX(), cornerWidth / 2.0 - p.getY(),
        p.getRotation().plus(Rotation2d.k180deg).getRadians());
  }

  /** A pose in the library's frame, as the robot's code writes it (the same sum both ways). */
  Pose2d poseOut(Pose p) {
    if (!cornerOrigin()) {
      return Conversions.toPose2d(p);
    }
    return new Pose2d(cornerLength / 2.0 - p.xMeters(), cornerWidth / 2.0 - p.yMeters(),
        new Rotation2d(p.headingRadians()).plus(Rotation2d.k180deg));
  }

  /** A heading from the robot's code, in the library's frame. */
  double headingIn(double radians) {
    return cornerOrigin() ? new Rotation2d(radians).plus(Rotation2d.k180deg).getRadians() : radians;
  }

  /** A field-relative velocity from the robot's code, in the library's frame. */
  FieldSpeeds velocityIn(ChassisVelocities v) {
    double sign = cornerOrigin() ? -1.0 : 1.0;
    return new FieldSpeeds(sign * v.vx, sign * v.vy, v.omega);
  }

  Pose measuredPose() {
    return poseIn(pose.get());
  }

  FieldSpeeds measuredVelocity() {
    return velocityIn(fieldVelocity.get());
  }

  /** Sends a command in the library's frame to the drivetrain. */
  void send(FieldSpeeds velocity, FieldSpeeds acceleration, double headingRadians) {
    output.send(velocity, acceleration, headingRadians, cornerOrigin());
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
    return frame.fromBlue(new Pose(p.xMeters(), p.yMeters(), p.headingRadians()));
  }

  /** The direction a library path sets off in, in the frame it will run in. */
  static double startTangent(Path path, FieldFrame frame) {
    PathSample p = path.sample(0.0);
    return frame.fromBlue(new Pose(p.xMeters(), p.yMeters(), Math.atan2(p.tangentY(), p.tangentX()))).headingRadians();
  }
}
