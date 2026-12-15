package frc.team5712.path.follow;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.RobotConfig;

/**
 * Each module's feed-forward, ready for its drive motor, as PathPlanner gives them: the push {@link WheelForces}
 * gives, taken along the way the module is told to roll, as an acceleration, as newtons and as the motor's torque
 * current, and the whole push in the robot's frame. A drivetrain hands one number to each drive motor's velocity
 * loop and does no geometry of its own.
 *
 * <p>The module's direction comes from the velocity commanded with the push: the robot's velocity plus the spin
 * at that module. A module told not to move has no direction and gets no push.
 *
 * <p>The acceleration is the push over the module's share of the mass (the mass over the module count), as
 * PathPlanner's is. The current is only what makes the push: the velocity loop's kS covers friction.
 *
 * <p>Robot-relative numbers are the same whichever way the field frame is turned, so nothing here depends on the
 * alliance or the field's origin.
 */
public final class WheelFeedforwards {
  private final WheelForces forces;
  private final double[] moduleX;
  private final double[] moduleY;
  private final double ampsPerNewton; // the push at the floor, as the current in one of the wheel's motors
  private final double kgPerModule;

  /**
   * @param robot the robot file: its mass and inertia for the push, its wheel, gearing and motor for the current
   * @param moduleXMeters each module's position forward of the centre of mass, in the drivetrain's module order
   * @param moduleYMeters each module's position left of the centre of mass, in the same order
   */
  public WheelFeedforwards(RobotConfig robot, double[] moduleXMeters, double[] moduleYMeters) {
    this.forces = new WheelForces(robot, moduleXMeters, moduleYMeters);
    this.moduleX = moduleXMeters.clone();
    this.moduleY = moduleYMeters.clone();
    double motorsPerWheel = (double) robot.driveMotorCount() / moduleXMeters.length;
    this.ampsPerNewton = robot.wheelRadiusMeters() / robot.driveGearRatio() / motorsPerWheel
        / robot.driveMotor().torquePerAmp();
    this.kgPerModule = robot.massKg() / moduleXMeters.length;
  }

  /**
   * The feed-forwards for {@code acceleration} while commanded to {@code velocity} (both field frame, m/s and
   * rad/s, m/s² and rad/s²) with the robot facing {@code headingRadians}.
   *
   * @return five new arrays, one value per module in the order given to the constructor, in PathPlanner's order:
   *     {@code [0]} the acceleration along the module's direction in m/s², {@code [1]} the push along it in
   *     newtons, {@code [2]} the torque current in amps, {@code [3]} and {@code [4]} the whole push forward and
   *     left in newtons
   */
  public double[][] forMotion(FieldSpeeds velocity, FieldSpeeds acceleration, double headingRadians) {
    int n = moduleX.length;
    double cos = Math.cos(headingRadians);
    double sin = Math.sin(headingRadians);
    double[][] f = forces.forAcceleration(acceleration, headingRadians);
    // the velocity in the robot's own frame
    double forward = cos * velocity.vxMetersPerSecond() + sin * velocity.vyMetersPerSecond();
    double left = -sin * velocity.vxMetersPerSecond() + cos * velocity.vyMetersPerSecond();
    double spin = velocity.omegaRadPerSec();
    double[] accelerations = new double[n];
    double[] newtons = new double[n];
    double[] amps = new double[n];
    double[] pushesForward = new double[n];
    double[] pushesLeft = new double[n];
    for (int i = 0; i < n; i++) {
      double pushForward = cos * f[0][i] + sin * f[1][i]; // the push, in the robot's frame
      double pushLeft = -sin * f[0][i] + cos * f[1][i];
      pushesForward[i] = pushForward;
      pushesLeft[i] = pushLeft;
      double rollForward = forward - spin * moduleY[i];
      double rollLeft = left + spin * moduleX[i];
      double speed = Math.hypot(rollForward, rollLeft);
      if (!(speed > 1e-9)) {
        continue; // no direction to push along
      }
      newtons[i] = (pushForward * rollForward + pushLeft * rollLeft) / speed;
      accelerations[i] = newtons[i] / kgPerModule;
      amps[i] = newtons[i] * ampsPerNewton;
    }
    return new double[][] {accelerations, newtons, amps, pushesForward, pushesLeft};
  }

  public int moduleCount() {
    return moduleX.length;
  }
}
