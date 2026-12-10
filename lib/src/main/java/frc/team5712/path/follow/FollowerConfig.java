package frc.team5712.path.follow;

import frc.team5712.path.core.PathFile;
import frc.team5712.path.core.RobotConfig;
import java.util.Map;

/**
 * The settings a team may change for {@link PathFollower}. The defaults come from DriveToPose and the bench:
 * read the plan 50 ms ahead, P 5 across the path and on heading, brake at the robot's traction limit, and finish
 * within 2 cm and 1°.
 *
 * <p><b>One place for them:</b> the optional {@code "follower"} section of {@code deploy/paths/robot.json}, with
 * these names as its keys ({@link #fromRobotFile}). The robot reads it at boot and the editor's simulated
 * preview reads the same file, so what the editor shows is what the robot will do. A setting changed in code
 * instead ({@code myelin.withSettings}) is the robot's alone: the editor cannot see it.
 *
 * <pre>
 * "follower": { "easeInPerSecond": 8.0, "latencySeconds": 0.07 }
 * </pre>
 *
 * <p>The spin limits are the robot's: {@link RobotConfig#maxAngularRadPerSec} and {@link
 * RobotConfig#maxAngularRadPerSecSquared} (AccelerationLimiter's ANGULAR_ACCEL), or 540°/s and 720°/s² when
 * the robot file leaves them out.
 *
 * @param robot the robot model: the limiter's motor curve, spin lever, traction limit and spin limits
 * @param latencySeconds how late the drivetrain answers a command (measure it on the robot). The plan is read
 *     this far ahead, in plan time (never less than one 20 ms loop, or a robot at rest would read 0 m/s and
 *     never start), and the stopping law leaves this much reaction time (DriveToPose's REACTION_TIME)
 * @param crossTrackKp sideways m/s per metre off the path
 * @param headingKp rad/s per radian of heading error
 * @param brakeMetersPerSecondSquared the stopping law's deceleration, sqrt(2·a·d); NaN (the default) = the robot's
 *     traction limit, so the robot brakes as hard as the plan does (a fixed 6 made it brake early and arrive late
 *     on paths planned harder than that; lower it if the robot overshoots)
 * @param easeInPerSecond DriveToPose's ease-in line at the finish, m/s per metre left
 * @param headingEaseInPerSecond the same for heading, rad/s per radian left
 * @param positionToleranceMeters finished: this close to the goal ...
 * @param headingToleranceRadians ... and this well turned ...
 * @param holdMeters once stopped on the goal (inside the 3 mm stop deadband), the finish leaves the robot alone
 *     until it is this far off, so pose noise doesn't have it nudging (and a swerve's modules turning) every
 *     loop. About 5× the pose's noise. The width used is at most 0.75× the position tolerance, so a robot holding
 *     the goal is always on it and finishes, and at least the 3 mm deadband ({@link #holdWidthMeters}) ...
 * @param holdRadians ... and the same for heading: at most 0.75× the heading tolerance, at least the 0.3°
 *     deadband ({@link #holdWidthRadians})
 * @param settledMetersPerSecond ... and slower than this ...
 * @param settleSeconds ... for this long. Raise it if the next command starts while the robot is still rocking
 * @param finishRadiusMeters within this of a stopping end the follower stops reading the plan and drives
 *     straight at the goal with the stopping law (DriveToPose's finish)
 * @param goalMoveMeters a moving goal ({@code bindGoal}) that has moved less than this ...
 * @param goalMoveRadians ... and turned less than this is taken to be the same goal: the path is not planned
 *     again. Raise them if a camera's goal has the robot re-planning every loop
 * @param replanMeters an on-the-fly drive plans again, round the obstacles, when the robot is knocked further
 *     than this off its path (+∞ = never on its own) ...
 * @param replanCooldownSeconds ... at most once per this long (the robot needs a moment to get back on)
 * @param goalReplanMeters an on-the-fly drive plans again when its moving goal is further than this from the goal
 *     the path was planned to ...
 * @param goalReplanCooldownSeconds ... at most once per this long
 */
public record FollowerConfig(
    RobotConfig robot,
    double latencySeconds,
    double crossTrackKp,
    double headingKp,
    double brakeMetersPerSecondSquared,
    double easeInPerSecond,
    double headingEaseInPerSecond,
    double positionToleranceMeters,
    double headingToleranceRadians,
    double holdMeters,
    double holdRadians,
    double settledMetersPerSecond,
    double settleSeconds,
    double finishRadiusMeters,
    double goalMoveMeters,
    double goalMoveRadians,
    double replanMeters,
    double replanCooldownSeconds,
    double goalReplanMeters,
    double goalReplanCooldownSeconds) {

  /** The robot file's key for these settings. */
  public static final String ROBOT_FILE_KEY = "follower";

  /** The defaults for a robot. */
  public static FollowerConfig defaults(RobotConfig robot) {
    return builder(robot).build();
  }

  /**
   * The defaults, with whatever the robot file's {@code "follower"} section sets ({@code robotFile} is the
   * parsed {@code robot.json}). A key that is not a setting, or not a number, is an error: a mistyped name
   * would otherwise be silently ignored.
   */
  public static FollowerConfig fromRobotFile(RobotConfig robot, Map<String, Object> robotFile) {
    Builder b = builder(robot);
    Object section = robotFile.get(ROBOT_FILE_KEY);
    if (section == null) {
      return b.build();
    }
    for (Map.Entry<String, Object> e : PathFile.asMap(section, ROBOT_FILE_KEY).entrySet()) {
      if (!(e.getValue() instanceof Number n) || !b.set(e.getKey(), n.doubleValue())) {
        throw new IllegalArgumentException("robot.json: \"" + ROBOT_FILE_KEY + "\" has no number setting \""
            + e.getKey() + "\" (the settings are FollowerConfig's)");
      }
    }
    return b.build();
  }

  /** The spin cap: the robot's, or 540°/s (rad/s). */
  public double maxOmegaRadPerSec() {
    return robot.spinCapRadPerSec();
  }

  /** The spin acceleration cap, for the limiter and the heading's stopping law: the robot's, or 720°/s² (rad/s²). */
  public double maxAlphaRadPerSecSquared() {
    return robot.spinAccelCapRadPerSecSquared();
  }

  /** The stopping law's deceleration in use: the set one, or the robot's traction limit (m/s²). */
  public double brakeDecel() {
    return Double.isNaN(brakeMetersPerSecondSquared) ? robot.tractionMetersPerSecondSquared() : brakeMetersPerSecondSquared;
  }

  /**
   * The hold is never wider than this share of the finish tolerance: a robot left anywhere in it is on the goal,
   * with a quarter of the tolerance to spare for the pose's noise, so it settles and the path finishes.
   */
  public static final double HOLD_MAX_SHARE_OF_TOLERANCE = 0.75;

  /** The hold in use, m: {@link #holdMeters}, at most 0.75× the position tolerance, at least the 3 mm deadband. */
  public double holdWidthMeters() {
    return Math.max(PathFollower.STOP_DEADBAND_METERS,
        Math.min(holdMeters, HOLD_MAX_SHARE_OF_TOLERANCE * positionToleranceMeters));
  }

  /** The same for heading, rad: {@link #holdRadians}, at most 0.75× the heading tolerance, at least 0.3°. */
  public double holdWidthRadians() {
    return Math.max(PathFollower.HEADING_DEADBAND_RADIANS,
        Math.min(holdRadians, HOLD_MAX_SHARE_OF_TOLERANCE * headingToleranceRadians));
  }

  public static Builder builder(RobotConfig robot) {
    return new Builder(robot);
  }

  public Builder toBuilder() {
    Builder b = new Builder(robot);
    b.latencySeconds = latencySeconds;
    b.crossTrackKp = crossTrackKp;
    b.headingKp = headingKp;
    b.brakeMetersPerSecondSquared = brakeMetersPerSecondSquared;
    b.easeInPerSecond = easeInPerSecond;
    b.headingEaseInPerSecond = headingEaseInPerSecond;
    b.positionToleranceMeters = positionToleranceMeters;
    b.headingToleranceRadians = headingToleranceRadians;
    b.holdMeters = holdMeters;
    b.holdRadians = holdRadians;
    b.settledMetersPerSecond = settledMetersPerSecond;
    b.settleSeconds = settleSeconds;
    b.finishRadiusMeters = finishRadiusMeters;
    b.goalMoveMeters = goalMoveMeters;
    b.goalMoveRadians = goalMoveRadians;
    b.replanMeters = replanMeters;
    b.replanCooldownSeconds = replanCooldownSeconds;
    b.goalReplanMeters = goalReplanMeters;
    b.goalReplanCooldownSeconds = goalReplanCooldownSeconds;
    return b;
  }

  /** Fluent builder; every field starts at its default. */
  public static final class Builder {
    private final RobotConfig robot;
    private double latencySeconds = 0.05;
    private double crossTrackKp = 5.0;
    private double headingKp = 5.0;
    private double brakeMetersPerSecondSquared = Double.NaN;
    private double easeInPerSecond = 12.0; // DriveToPose ships 6; the bench sweep's pick (tuning seeds)
    private double headingEaseInPerSecond = 5.0;
    private double positionToleranceMeters = 0.02;
    private double headingToleranceRadians = Math.toRadians(1.0);
    private double holdMeters = 0.015;
    private double holdRadians = Math.toRadians(0.75);
    private double settledMetersPerSecond = 0.05;
    private double settleSeconds = 0.1;
    private double finishRadiusMeters = 0.3;
    private double goalMoveMeters = 0.02;
    private double goalMoveRadians = Math.toRadians(2.0);
    private double replanMeters = 0.20;
    private double replanCooldownSeconds = 0.5;
    private double goalReplanMeters = 0.10;
    private double goalReplanCooldownSeconds = 0.2;

    private Builder(RobotConfig robot) {
      this.robot = robot;
    }

    public Builder latencySeconds(double v) { latencySeconds = v; return this; }
    public Builder crossTrackKp(double v) { crossTrackKp = v; return this; }
    public Builder headingKp(double v) { headingKp = v; return this; }
    public Builder brakeMetersPerSecondSquared(double v) { brakeMetersPerSecondSquared = v; return this; }
    public Builder easeInPerSecond(double v) { easeInPerSecond = v; return this; }
    public Builder headingEaseInPerSecond(double v) { headingEaseInPerSecond = v; return this; }
    public Builder positionToleranceMeters(double v) { positionToleranceMeters = v; return this; }
    public Builder headingToleranceRadians(double v) { headingToleranceRadians = v; return this; }
    public Builder holdMeters(double v) { holdMeters = v; return this; }
    public Builder holdRadians(double v) { holdRadians = v; return this; }
    public Builder settledMetersPerSecond(double v) { settledMetersPerSecond = v; return this; }
    public Builder settleSeconds(double v) { settleSeconds = v; return this; }
    public Builder finishRadiusMeters(double v) { finishRadiusMeters = v; return this; }
    public Builder goalMoveMeters(double v) { goalMoveMeters = v; return this; }
    public Builder goalMoveRadians(double v) { goalMoveRadians = v; return this; }
    public Builder replanMeters(double v) { replanMeters = v; return this; }
    public Builder replanCooldownSeconds(double v) { replanCooldownSeconds = v; return this; }
    public Builder goalReplanMeters(double v) { goalReplanMeters = v; return this; }
    public Builder goalReplanCooldownSeconds(double v) { goalReplanCooldownSeconds = v; return this; }

    /**
     * Sets a field by its name (the record component's name), for option maps such as the bench's and the robot
     * file's. Returns false for an unknown name.
     */
    public boolean set(String name, double v) {
      switch (name) {
        case "latencySeconds" -> latencySeconds = v;
        case "crossTrackKp" -> crossTrackKp = v;
        case "headingKp" -> headingKp = v;
        case "brakeMetersPerSecondSquared" -> brakeMetersPerSecondSquared = v;
        case "easeInPerSecond" -> easeInPerSecond = v;
        case "headingEaseInPerSecond" -> headingEaseInPerSecond = v;
        case "positionToleranceMeters" -> positionToleranceMeters = v;
        case "headingToleranceRadians" -> headingToleranceRadians = v;
        case "holdMeters" -> holdMeters = v;
        case "holdRadians" -> holdRadians = v;
        case "settledMetersPerSecond" -> settledMetersPerSecond = v;
        case "settleSeconds" -> settleSeconds = v;
        case "finishRadiusMeters" -> finishRadiusMeters = v;
        case "goalMoveMeters" -> goalMoveMeters = v;
        case "goalMoveRadians" -> goalMoveRadians = v;
        case "replanMeters" -> replanMeters = v;
        case "replanCooldownSeconds" -> replanCooldownSeconds = v;
        case "goalReplanMeters" -> goalReplanMeters = v;
        case "goalReplanCooldownSeconds" -> goalReplanCooldownSeconds = v;
        default -> {
          return false;
        }
      }
      return true;
    }

    public FollowerConfig build() {
      return new FollowerConfig(robot, latencySeconds, crossTrackKp, headingKp, brakeMetersPerSecondSquared,
          easeInPerSecond, headingEaseInPerSecond, positionToleranceMeters, headingToleranceRadians, holdMeters,
          holdRadians, settledMetersPerSecond, settleSeconds, finishRadiusMeters, goalMoveMeters, goalMoveRadians, replanMeters,
          replanCooldownSeconds, goalReplanMeters, goalReplanCooldownSeconds);
    }
  }
}
