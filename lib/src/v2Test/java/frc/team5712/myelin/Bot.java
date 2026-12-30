package frc.team5712.myelin;

import frc.team5712.path.core.RobotConfig;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import org.wpilib.command2.Command;
import org.wpilib.command2.CommandScheduler;
import org.wpilib.command2.FunctionalCommand;
import org.wpilib.command2.Subsystem;
import org.wpilib.hardware.hal.HAL;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.math.kinematics.ChassisVelocities;
import org.wpilib.simulation.DriverStationSim;

/** A robot for the Commands v2 tests: its velocity is the last command (one loop late), with its own clock. */
final class Bot {
  static final double LOOP = 0.02;

  static {
    HAL.initialize();
    setEnabled(true);
  }

  final CommandScheduler scheduler = CommandScheduler.getInstance();
  final Subsystem drive = new Subsystem() {};
  double t;
  Pose2d pose;
  ChassisVelocities velocity = new ChassisVelocities();
  ChassisVelocities command = new ChassisVelocities();
  boolean red = true;
  /** Every pose the robot was told it is at. */
  final List<Pose2d> resets = new ArrayList<>();
  /** Every command sent. */
  final List<ChassisVelocities> sent = new ArrayList<>();

  /** Enables or disables the robot, as the driver station does. */
  static void setEnabled(boolean enabled) {
    DriverStationSim.setDsAttached(true);
    DriverStationSim.setEnabled(enabled);
    DriverStationSim.notifyNewData();
  }

  Bot(Pose2d start) {
    pose = start;
    scheduler.cancelAll(); // the scheduler is shared with the test before
    scheduler.unregisterAllSubsystems();
  }

  private void resetPose(Pose2d to) {
    resets.add(to);
    pose = to;
  }

  /** The library on {@code dir}'s paths alone (no field file: an empty field), wired to this robot. */
  Myelin myelin(File dir) {
    return new Myelin(PathLibrary.loadAll(dir, RobotConfig.DEFAULT), drive, () -> pose, this::resetPose,
        () -> velocity, v -> {
      command = v;
      sent.add(v);
    }).withClock(() -> t).withAlliance(() -> red);
  }

  /** The next loop: the robot moves at the last command. */
  void move() {
    t += LOOP;
    velocity = command;
    pose = new Pose2d(pose.getX() + velocity.vx * LOOP, pose.getY() + velocity.vy * LOOP,
        new Rotation2d(pose.getRotation().getRadians() + velocity.omega * LOOP));
  }

  /** Runs {@code c} until it ends or {@code maxSeconds} pass; returns the seconds it took. */
  double run(Command c, double maxSeconds) {
    scheduler.schedule(c);
    return carryOn(c, maxSeconds);
  }

  /** {@link #run(Command, double)}, with {@code everyLoop} between the robot moving and its commands. */
  double run(Command c, double maxSeconds, Runnable everyLoop) {
    scheduler.schedule(c);
    return carryOn(c, maxSeconds, everyLoop);
  }

  /** Carries on with {@code c}, already running, until it ends or {@code maxSeconds} pass. */
  double carryOn(Command c, double maxSeconds) {
    return carryOn(c, maxSeconds, () -> {});
  }

  private double carryOn(Command c, double maxSeconds, Runnable everyLoop) {
    double t0 = t;
    do {
      move();
      everyLoop.run();
      scheduler.run();
    } while (t - t0 < maxSeconds && scheduler.isScheduled(c));
    return t - t0;
  }

  /** A command that takes {@code loops} loops and needs nothing. */
  static Command takes(String name, int loops) {
    int[] left = {0};
    return new FunctionalCommand(() -> left[0] = loops, () -> left[0]--, interrupted -> {}, () -> left[0] <= 0)
        .withName(name);
  }

  void cancel(Command c) {
    scheduler.cancel(c);
  }

  /** The library on everything in {@code dir}, as a robot loads deploy/paths, wired to this robot. */
  Myelin myelinWithField(File dir) {
    return new Myelin(PathLibrary.loadAll(dir), drive, () -> pose, this::resetPose, () -> velocity, v -> {
      command = v;
      sent.add(v);
    }).withClock(() -> t).withAlliance(() -> red);
  }

  double distanceTo(Pose2d goal) {
    return pose.getTranslation().getDistance(goal.getTranslation());
  }
}
