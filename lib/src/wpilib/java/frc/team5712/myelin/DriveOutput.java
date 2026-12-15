package frc.team5712.myelin;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.follow.WheelFeedforwards;
import frc.team5712.path.follow.WheelForces;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import org.wpilib.math.geometry.Translation2d;
import org.wpilib.math.kinematics.ChassisVelocities;

/**
 * Where every command sends each loop's command: a velocity alone, or, once {@link #withWheelForces} has been
 * called, the velocity and the wheel forces that go with it.
 */
final class DriveOutput {
  private final Consumer<ChassisVelocities> velocityOnly;
  private WheelForces forces;
  private WheelForceDrive forceDrive;
  private WheelFeedforwards feedforwards;
  private BiConsumer<ChassisVelocities, DriveFeedforwards> feedforwardDrive;

  DriveOutput(Consumer<ChassisVelocities> velocityOnly) {
    this.velocityOnly = velocityOnly;
  }

  void withWheelForces(RobotConfig robot, Translation2d[] moduleLocations, WheelForceDrive drive) {
    double[] x = new double[moduleLocations.length];
    double[] y = new double[moduleLocations.length];
    for (int i = 0; i < moduleLocations.length; i++) {
      x[i] = moduleLocations[i].getX();
      y[i] = moduleLocations[i].getY();
    }
    this.forces = new WheelForces(robot, x, y);
    this.forceDrive = drive;
    this.feedforwardDrive = null;
  }

  void withFeedforwards(RobotConfig robot, Translation2d[] moduleLocations,
      BiConsumer<ChassisVelocities, DriveFeedforwards> drive) {
    double[] x = new double[moduleLocations.length];
    double[] y = new double[moduleLocations.length];
    for (int i = 0; i < moduleLocations.length; i++) {
      x[i] = moduleLocations[i].getX();
      y[i] = moduleLocations[i].getY();
    }
    this.feedforwards = new WheelFeedforwards(robot, x, y);
    this.feedforwardDrive = drive;
    this.forceDrive = null;
  }

  /**
   * Sends {@code velocity}, with the wheel forces for {@code acceleration} if the drivetrain takes them.
   * {@code headingRadians} is the robot's heading in the frame the velocity is in. With {@code turned}, the
   * velocity and forces are in the library's frame and the robot's is that turned half a turn ({@link
   * Myelin#withCornerOrigin}): x and y point the other way, the spin is the same.
   */
  ChassisVelocities send(FieldSpeeds velocity, FieldSpeeds acceleration, double headingRadians, boolean turned) {
    double sign = turned ? -1.0 : 1.0;
    ChassisVelocities v = new ChassisVelocities(sign * velocity.vxMetersPerSecond(),
        sign * velocity.vyMetersPerSecond(), velocity.omegaRadPerSec());
    if (feedforwardDrive != null) {
      // robot-relative, so the same in the library's frame and the robot's: nothing to turn
      double[][] m = feedforwards.forMotion(velocity, acceleration, headingRadians);
      feedforwardDrive.accept(v, new DriveFeedforwards(m[0], m[1], m[2], m[3], m[4]));
      return v;
    }
    if (forceDrive == null) {
      velocityOnly.accept(v);
      return v;
    }
    double[][] f = forces.forAcceleration(acceleration, headingRadians);
    if (turned) {
      for (double[] axis : f) {
        for (int i = 0; i < axis.length; i++) {
          axis[i] = -axis[i];
        }
      }
    }
    forceDrive.drive(v, f[0], f[1]);
    return v;
  }

  /** Sends zero velocity (and no push). */
  void stop() {
    if (feedforwardDrive != null) {
      feedforwardDrive.accept(new ChassisVelocities(), DriveFeedforwards.zeros(feedforwards.moduleCount()));
      return;
    }
    if (forceDrive == null) {
      velocityOnly.accept(new ChassisVelocities());
      return;
    }
    double[][] f = forces.none();
    forceDrive.drive(new ChassisVelocities(), f[0], f[1]);
  }
}
