package frc.team5712.myelin;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.follow.OutputLimiter;
import org.wpilib.math.kinematics.ChassisVelocities;

/**
 * Driving by hand, at the limits the paths are planned to. The driver's sticks go in as a field-relative
 * velocity; this decides how fast the robot may get there, so a full-stick slam doesn't spin the wheels, and
 * sends it to the drivetrain with each wheel's push (the feed-forward, if the drivetrain takes it). One call
 * each loop:
 *
 * <pre>
 * DriverAssist assist = myelin.driverAssist();     // one per command, in its constructor
 *
 * assist.reset();                                  // when the command starts
 *
 * assist.drive(fromTheSticks);                     // every loop
 * </pre>
 *
 * It reads the robot's velocity and the clock from what {@link Myelin#load} was given. The sticks' velocity is
 * in the frame the robot's pose is in.
 *
 * <p>This is the limiter and nothing else: {@code frc.team5712.path.follow.OutputLimiter}, the one the paths go
 * through. Help that changes what the driver asked for (holding a line, steering onto a game piece) is a matter
 * of feel that a team tunes over a season, so it belongs in the robot's own code, built on the same limiter:
 * {@code OutputLimiter}, {@code StoppingLaw} and {@code WheelForces} are public for it.
 */
public final class DriverAssist {
  /** A loop is taken to be at least this long and at most this long, so a skipped loop can't ask for a leap. */
  static final double MIN_LOOP_SECONDS = 0.001;
  static final double MAX_LOOP_SECONDS = 0.1;

  private final MyelinBase<?, ?, ?> myelin;
  private OutputLimiter limiter;
  /** The robot the limiter was built for: it is rebuilt at a reset if the settings have changed since. */
  private RobotConfig builtFor;
  private double lastTime = Double.NaN;
  private ChassisVelocities lastCommand = new ChassisVelocities();

  DriverAssist(MyelinBase<?, ?, ?> myelin) {
    this.myelin = myelin;
    this.builtFor = myelin.settings.robot();
    this.limiter = new OutputLimiter(builtFor);
  }

  /**
   * Call when the command starts. It starts from the robot's measured velocity, so a robot already moving isn't
   * asked to stop in one loop.
   */
  public void reset() {
    if (builtFor != myelin.settings.robot()) { // withSettings was called since this was made
      builtFor = myelin.settings.robot();
      limiter = new OutputLimiter(builtFor);
    }
    limiter.reset(Conversions.toFieldSpeeds(myelin.fieldVelocity.get()));
    lastTime = myelin.clock.getAsDouble();
  }

  /** The time since the last loop, guarded; resets first if {@link #reset} was never called. */
  private double loopSeconds() {
    if (Double.isNaN(lastTime)) {
      reset();
    }
    double now = myelin.clock.getAsDouble();
    double dt = Math.clamp(now - lastTime, MIN_LOOP_SECONDS, MAX_LOOP_SECONDS);
    lastTime = now;
    return dt;
  }

  /**
   * One loop of teleop: the closest velocity to {@code sticks} the robot can reach this loop without spinning
   * its wheels or tipping, sent to the drivetrain.
   *
   * @return the velocity it sent, e.g. to log
   */
  public ChassisVelocities drive(ChassisVelocities sticks) {
    double dt = loopSeconds();
    FieldSpeeds command = limiter.limit(Conversions.toFieldSpeeds(sticks), dt);
    lastCommand = myelin.output.send(command, limiter.acceleration(), myelin.pose.get().getRotation().getRadians());
    return lastCommand;
  }

  /** The velocity sent on the last loop. */
  public ChassisVelocities lastCommand() {
    return lastCommand;
  }
}
