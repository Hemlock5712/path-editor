package frc.team5712.myelin;

import frc.team5712.path.follow.PathFollower;
import frc.team5712.path.plan.OnTheFly;
import java.util.Optional;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;
import org.wpilib.command3.Command;
import org.wpilib.command3.Coroutine;
import org.wpilib.command3.Mechanism;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;

/**
 * A command that drives the robot along a path: one drawn in the editor ({@link Myelin#follow}), one planned
 * round the field's obstacles when it starts ({@link Myelin#driveTo}, {@link Myelin#driveToMeasured}), or the
 * second then the first ({@link Myelin#driveToThenFollow}). They all take the same options:
 *
 * <pre>
 * myelin.driveToMeasured(() -> mapGoal)
 *     .withMovingGoal(tag::fieldGoalIfLocked)             // the end follows a goal seen by a camera
 *     .finishWhen(tag::hasLock)                           // hold the goal until this is true
 *     .withTolerance(0.02, Rotation2d.fromDegrees(1));    // what finished means
 * </pre>
 *
 * A drawn path was built at boot, so starting it does no path work. A planned one plans when it starts, from
 * the robot's measured pose and velocity (a few milliseconds), and again if the robot is knocked more than
 * 20 cm off it or its goal moves round an obstacle. Each loop: one follower step, the output to the
 * drivetrain, telemetry, and any events that fired are forked (they run as children of this command, so they
 * end with it unless they finish first). Finishing sends zero, except where a drawn path ends still moving:
 * its last velocity is left for the path that starts next, which carries on from it. Cancelling sends zero.
 */
public final class PathCommand implements Command {
  private final Myelin myelin;
  private final PathRun run;

  PathCommand(Myelin myelin, PathRun run) {
    this.myelin = myelin;
    this.run = run;
  }

  // ------------------------------------------------------------------------------ options

  /**
   * Lets the end of the path follow a moving goal, e.g. a tag or a game piece seen by vision: a pose as the
   * robot's own pose is written (it is not turned for blue), or empty to keep the last one. When the goal moves
   * more than 2 cm or 2°, the rest of the path is planned again from the robot's progress to the goal, joining
   * smoothly, and in the last 0.3 m the robot drives straight to it. A planned path also plans again round the
   * obstacles once the goal has moved more than 10 cm; a drawn one doesn't know them. Give it a goal that is
   * already filtered (the robot's own filter of its camera): a raw camera estimate has the robot chasing its noise.
   *
   * <p>On {@link Myelin#driveToThenFollow} this, {@link #finishWhen} and {@link #withTolerance} are about the
   * drawn path's end.
   */
  public PathCommand withMovingGoal(Supplier<Optional<Pose2d>> goal) {
    run.setMovingGoal(goal);
    return this;
  }

  /**
   * Holds the finish until {@code ready} is true: the robot drives to the end and holds it, but the command
   * doesn't finish before then. For an end bound to a goal that starts as a guess, e.g. the field map's spot
   * until the cameras have locked on to the tag ({@code tagGoal::hasLock}). Add a timeout in case it never
   * comes true.
   */
  public PathCommand finishWhen(BooleanSupplier ready) {
    run.setFinishGate(ready);
    return this;
  }

  /**
   * Finished only once the robot is this close to the goal and this well turned (and stopped): 2 cm and 1°
   * unless set. Loosen it for a spot that needn't be exact, or for a robot that can't hold 2 cm.
   */
  public PathCommand withTolerance(double meters, Rotation2d heading) {
    run.setTolerance(meters, heading);
    return this;
  }

  /**
   * Plans with this footprint's outline (robot.json's, or {@code "bumpers"}, the default), read once, when the
   * command starts: e.g. {@code () -> intake.isOut() ? "intakeOut" : "bumpers"}. Re-plans during that run keep
   * the same outline. It is about planning round obstacles, so it changes nothing on a drawn path.
   */
  public PathCommand withFootprint(Supplier<String> footprintName) {
    run.setFootprint(footprintName);
    return this;
  }

  // ------------------------------------------------------------------------------ for logging and tests

  /**
   * The follower driving the robot now, in the library's own types (progress, cross-track error, phase...): a
   * drawn path's from the moment the command is built; a planned path's once it has started, and a new one
   * after each re-plan (null before the first start, or when no route was found).
   */
  public PathFollower follower() {
    return run.follower();
  }

  /** A planned path's current run: its plan, how often it re-planned, why it failed (null on a drawn path, or before the first start). */
  public OnTheFly onTheFly() {
    return run.onTheFly();
  }

  // ------------------------------------------------------------------------------ the command

  @Override
  public String name() {
    return run.name;
  }

  @Override
  public Set<Mechanism> requirements() {
    // a library loaded without a drivetrain (a test's) requires nothing
    return myelin.drive == null ? Set.of() : Set.of(myelin.drive);
  }

  @Override
  public void run(Coroutine coroutine) {
    boolean finished = run.start(event -> {
      Command c = myelin.eventCommand(event);
      if (c != null) {
        coroutine.fork(c);
      }
    });
    while (!finished) {
      coroutine.yield();
      finished = run.step();
    }
  }

  @Override
  public void onCancel() {
    run.cancel();
  }
}
