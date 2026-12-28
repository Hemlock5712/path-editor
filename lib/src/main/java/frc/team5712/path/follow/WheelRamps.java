package frc.team5712.path.follow;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.RobotConfig;

/**
 * How hard each drive motor should ramp to the speed it was just sent (Motion Magic velocity's own acceleration), so
 * the wheel gets there as the next one arrives.
 *
 * <p>A new velocity comes every 20 ms. Sent as it is, it is a step: near the limit it breaks the wheel loose, and a
 * sliding wheel holds less and miscounts the distance. One fixed ramp, fast enough for the hardest launch, is still a
 * step the rest of the time. This one asks for the change over the time between the last two requests.
 *
 * <p>It follows what the motor's ramp has done, so a late or an early loop leaves nothing behind. The change is the
 * change of the wheel's speed, or the whole change of its velocity where it is asked to go more than a quarter turn from
 * where it was going: the module then runs it backward instead of turning round. A module that scales its speed while it
 * steers changes it by more than this knows of, so no ramp is under a quarter of the grip limit: a wheel left behind
 * catches up.
 *
 * <p>Keep one for a drivetrain, and call it once for every velocity sent.
 */
public final class WheelRamps {
  /** After a longer gap than this the motors' own ramps are used once: the wheels may be doing anything. */
  static final double GAP_SECONDS = 0.1;

  /** The gentlest ramp, as a share of the grip limit. */
  static final double GENTLEST_SHARE = 0.25;

  /** Two requests closer than this count as this far apart. */
  private static final double SHORTEST_SECONDS = 0.004;

  private final double gentlest;
  private final double[] moduleX;
  private final double[] moduleY;
  // where each motor's ramp was heading and how far it had come, as a velocity in the robot's frame
  private final double[] fromX;
  private final double[] fromY;
  private final double[] toX;
  private final double[] toY;
  private double lastTime = Double.NaN;
  private double period = Double.NaN;

  /**
   * @param robot the robot file: its grip sets the gentlest ramp
   * @param moduleXMeters each module's position forward of the robot's centre, in the drivetrain's module order
   * @param moduleYMeters each module's position left of the robot's centre, in the same order
   */
  public WheelRamps(RobotConfig robot, double[] moduleXMeters, double[] moduleYMeters) {
    gentlest = GENTLEST_SHARE * robot.gripMetersPerSecondSquared();
    moduleX = moduleXMeters.clone();
    moduleY = moduleYMeters.clone();
    fromX = new double[moduleX.length];
    fromY = new double[moduleX.length];
    toX = new double[moduleX.length];
    toY = new double[moduleX.length];
  }

  /**
   * Each wheel's ramp to {@code velocity} (field frame, m/s and rad/s) with the robot facing {@code headingRadians},
   * sent at {@code seconds}.
   *
   * @return a new array, m/s², one value per module, never negative. All 0 for the first request, after a gap and after
   *     {@link #forget}: use the motor's own ramp (what Phoenix does with a 0)
   */
  public double[] forVelocity(FieldSpeeds velocity, double headingRadians, double seconds) {
    double cos = Math.cos(headingRadians);
    double sin = Math.sin(headingRadians);
    double forward = cos * velocity.vxMetersPerSecond() + sin * velocity.vyMetersPerSecond();
    double left = -sin * velocity.vxMetersPerSecond() + cos * velocity.vyMetersPerSecond();
    double elapsed = seconds - lastTime;
    boolean known = elapsed > 0.0 && elapsed <= GAP_SECONDS;
    double next = Math.max(elapsed, SHORTEST_SECONDS);
    double done = Double.isNaN(period) ? 1.0 : Math.min(1.0, elapsed / period);
    double[] ramps = new double[moduleX.length];
    for (int i = 0; i < ramps.length; i++) {
      double x = forward - velocity.omegaRadPerSec() * moduleY[i];
      double y = left + velocity.omegaRadPerSec() * moduleX[i];
      if (known) {
        fromX[i] += done * (toX[i] - fromX[i]);
        fromY[i] += done * (toY[i] - fromY[i]);
        boolean sameWay = x * fromX[i] + y * fromY[i] >= 0.0;
        double change = sameWay ? Math.abs(Math.hypot(x, y) - Math.hypot(fromX[i], fromY[i]))
            : Math.hypot(x - fromX[i], y - fromY[i]);
        ramps[i] = Math.max(gentlest, change / next);
      } else {
        fromX[i] = x;
        fromY[i] = y;
      }
      toX[i] = x;
      toY[i] = y;
    }
    period = known ? next : Double.NaN;
    lastTime = seconds;
    return ramps;
  }

  /** The wheels were sent something else: the next request starts afresh. */
  public void forget() {
    lastTime = Double.NaN;
  }
}
