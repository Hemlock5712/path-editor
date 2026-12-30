package frc.team5712.myelin;

import frc.team5712.path.core.RobotConfig;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import org.wpilib.command3.Command;
import org.wpilib.command3.Mechanism;
import org.wpilib.command3.Scheduler;
import org.wpilib.hardware.hal.HAL;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.math.kinematics.ChassisVelocities;
import org.wpilib.simulation.DriverStationSim;

/**
 * A robot for the adapter tests: its velocity is the last command (one loop late), on an independent
 * scheduler, with its own clock. Red, as paths are drawn, unless {@link #red} is cleared. Enabled: the scheduler runs nothing that needs the
 * drivetrain while the robot is disabled.
 */
final class Bot {
  static final double LOOP = 0.02;

  static {
    HAL.initialize();
    setEnabled(true);
  }

  final Scheduler scheduler = Scheduler.createIndependentScheduler();
  final Mechanism drive = new Mechanism() {
    @Override
    public Scheduler getRegisteredScheduler() {
      return scheduler;
    }
  };
  double t;
  Pose2d pose;
  ChassisVelocities velocity = new ChassisVelocities();
  ChassisVelocities command = new ChassisVelocities();
  boolean red = true;
  /** Every pose the robot was told it is at. */
  final List<Pose2d> resets = new ArrayList<>();
  /** Every command sent through the velocity-only output. */
  final List<ChassisVelocities> sent = new ArrayList<>();
  Pose2d sticksNear; // creeping in to this spot (under 0.5 m/s in its last 30 cm) the robot doesn't move

  /** Enables or disables the robot, as the driver station does. */
  static void setEnabled(boolean enabled) {
    DriverStationSim.setDsAttached(true);
    DriverStationSim.setEnabled(enabled);
    DriverStationSim.notifyNewData();
  }

  Bot(Pose2d start) {
    pose = start;
  }

  private void resetPose(Pose2d to) {
    resets.add(to);
    pose = to;
  }

  /** The library on {@code dir}'s paths alone (no field file: an empty field), wired to this robot. */
  Myelin myelin(File dir) {
    return wire(PathLibrary.loadAll(dir, RobotConfig.DEFAULT));
  }

  /** The library on everything in {@code dir}, as a robot loads deploy/paths, wired to this robot. */
  Myelin myelinWithField(File dir) {
    return wire(PathLibrary.loadAll(dir));
  }

  private Myelin wire(PathLibrary library) {
    return new Myelin(library, drive, () -> pose, this::resetPose, () -> velocity, v -> {
      command = v;
      sent.add(v);
    }).withClock(() -> t).withAlliance(() -> red);
  }

  /** Runs {@code c} until it ends or {@code maxSeconds} pass; returns the seconds it took. */
  double run(Command c, double maxSeconds, Runnable everyLoop) {
    scheduler.schedule(c);
    return carryOn(c, maxSeconds, everyLoop);
  }

  /** Carries on with {@code c}, already running, until it ends or {@code maxSeconds} pass. */
  double carryOn(Command c, double maxSeconds, Runnable everyLoop) {
    double t0 = t;
    do {
      t += LOOP;
      boolean stuck = sticksNear != null && distanceTo(sticksNear) < 0.3
          && Math.hypot(command.vx, command.vy) < 0.5;
      velocity = stuck ? new ChassisVelocities(0.0, 0.0, command.omega) : command;
      pose = new Pose2d(pose.getX() + velocity.vx * LOOP, pose.getY() + velocity.vy * LOOP,
          new Rotation2d(pose.getRotation().getRadians() + velocity.omega * LOOP));
      everyLoop.run();
      scheduler.run();
    } while (t - t0 < maxSeconds && scheduler.isScheduledOrRunning(c));
    return t - t0;
  }

  /** A command that takes {@code loops} loops and needs nothing. */
  static Command takes(String name, int loops) {
    return Command.noRequirements(co -> {
      for (int i = 0; i < loops; i++) {
        co.yield();
      }
    }).named(name);
  }

  void cancel(Command c) {
    scheduler.cancel(c);
  }

  double run(Command c, double maxSeconds) {
    return run(c, maxSeconds, () -> {});
  }

  boolean running(Command c) {
    return scheduler.isScheduledOrRunning(c);
  }

  double distanceTo(Pose2d goal) {
    return pose.getTranslation().getDistance(goal.getTranslation());
  }
}
