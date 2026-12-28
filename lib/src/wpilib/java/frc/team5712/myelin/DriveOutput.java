package frc.team5712.myelin;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.follow.WheelFeedforwards;
import frc.team5712.path.follow.WheelForces;
import frc.team5712.path.follow.WheelRamps;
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
  private WheelRamps ramps;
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
    this.ramps = new WheelRamps(robot, x, y);
    this.feedforwardDrive = drive;
    this.forceDrive = null;
  }

  /** A path's send, at {@code seconds}: also gives each drive motor its ramp, if the drivetrain takes them. */
  ChassisVelocities send(FieldSpeeds velocity, FieldSpeeds acceleration, double headingRadians, double seconds) {
    return send(velocity, acceleration, headingRadians,
        feedforwardDrive == null ? null : ramps.forVelocity(velocity, headingRadians, seconds));
  }

  /**
   * Sends {@code velocity}, with the wheel forces for {@code acceleration} if the drivetrain takes them. The drive
   * motors use their own ramps. {@code headingRadians} is the robot's heading on the field.
   */
  ChassisVelocities send(FieldSpeeds velocity, FieldSpeeds acceleration, double headingRadians) {
    if (ramps != null) {
      ramps.forget();
    }
    return send(velocity, acceleration, headingRadians, null);
  }

  private ChassisVelocities send(FieldSpeeds velocity, FieldSpeeds acceleration, double headingRadians,
      double[] wheelRamps) {
    ChassisVelocities v = Conversions.toChassisVelocities(velocity);
    if (feedforwardDrive != null) {
      double[][] m = feedforwards.forMotion(velocity, acceleration, headingRadians);
      feedforwardDrive.accept(v, wheelRamps == null ? new DriveFeedforwards(m[0], m[1], m[2], m[3], m[4])
          : new DriveFeedforwards(m[0], m[1], m[2], m[3], m[4], wheelRamps));
      return v;
    }
    if (forceDrive == null) {
      velocityOnly.accept(v);
      return v;
    }
    double[][] f = forces.forAcceleration(acceleration, headingRadians);
    forceDrive.drive(v, f[0], f[1]);
    return v;
  }

  /** Sends zero velocity (and no push). */
  void stop() {
    if (feedforwardDrive != null) {
      ramps.forget();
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
