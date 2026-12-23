package frc.team5712.path.plan;

import frc.team5712.path.core.Footprint;
import frc.team5712.path.core.PathFile;
import java.util.Map;

/**
 * Planner settings.
 *
 * @param marginMeters the gap a path keeps between the robot's outline and everything else. Where the field has room
 *     the planner keeps 15 cm by itself; this is what it keeps in the gaps
 * @param maxMetersPerSecond path speed cap
 * @param maxMetersPerSecondSquared path acceleration and braking cap
 * @param footprint the outline planned with: the bumpers, or the bumpers with a mechanism out ({@link
 *     #withFootprint}), e.g. to pathfind with the intake deployed
 */
public record PlannerConfig(double marginMeters, double maxMetersPerSecond, double maxMetersPerSecondSquared,
    Footprint footprint) {

  private static final double BUMPER_METERS = 0.85;

  /** 0.85 m square bumpers, 5 cm margin, 4 m/s and 6 m/s². */
  public static final PlannerConfig DEFAULT = new PlannerConfig(0.05, 4.0, 6.0, Footprint.bumpers(BUMPER_METERS, BUMPER_METERS));

  public PlannerConfig {
    if (!(marginMeters >= 0) || !(maxMetersPerSecond > 0) || !(maxMetersPerSecondSquared > 0)) {
      throw new IllegalArgumentException("bad planner settings");
    }
    if (footprint == null) {
      throw new IllegalArgumentException("a footprint is needed (Footprint.bumpers for the bumpers alone)");
    }
  }

  /**
   * {@link #DEFAULT} with the bumper size from a robot file's tree ({@code deploy/paths/robot.json},
   * keys {@code bumperLengthMeters} and {@code bumperWidthMeters}, both optional). The editor writes
   * them next to the {@code RobotConfig} keys, which {@code RobotFile} reads.
   *
   * <p>Two more optional keys set how hard on-the-fly paths (drive to a pose, pathfind) drive:
   * {@code onTheFlyMaxMetersPerSecond} (4 unless set) and {@code onTheFlyMaxMetersPerSecondSquared} (6 unless
   * set), the one limit for speeding up and for slowing down. The robot's own traction limit still applies, so
   * a number above it changes nothing. On the bench, 9 m/s² was 6 % faster than 6 with the wheel odometry no
   * further off; from there to the traction limit gained 1 % more and the odometry drifted 20 % further
   * (bench/RESULTS.md).
   */
  public static PlannerConfig fromRobotFile(Map<String, Object> robot) {
    return new PlannerConfig(DEFAULT.marginMeters,
        PathFile.number(robot, "onTheFlyMaxMetersPerSecond", DEFAULT.maxMetersPerSecond),
        PathFile.number(robot, "onTheFlyMaxMetersPerSecondSquared", DEFAULT.maxMetersPerSecondSquared),
        Footprint.bumpers(
            PathFile.number(robot, "bumperLengthMeters", BUMPER_METERS),
            PathFile.number(robot, "bumperWidthMeters", BUMPER_METERS)));
  }

  public PlannerConfig withMargin(double margin) {
    return new PlannerConfig(margin, maxMetersPerSecond, maxMetersPerSecondSquared, footprint);
  }

  public PlannerConfig withLimits(double maxSpeed, double maxAccel) {
    return new PlannerConfig(marginMeters, maxSpeed, maxAccel, footprint);
  }

  /** The same settings planning with {@code outline} (one of {@link Footprint#fromRobotFile}'s). */
  public PlannerConfig withFootprint(Footprint outline) {
    return new PlannerConfig(marginMeters, maxMetersPerSecond, maxMetersPerSecondSquared, outline);
  }
}
