package frc.team5712.myelin;

import frc.team5712.path.follow.PathFollower;
import frc.team5712.path.plan.OnTheFly;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;
import org.wpilib.command2.Command;
import org.wpilib.command2.Subsystem;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;

/**
 * A command that drives the robot along a path: one drawn in the editor ({@link Myelin#follow}), one planned
 * round the field's obstacles when it starts ({@link Myelin#driveTo}, {@link Myelin#driveToMeasured}), or the
 * second then the first ({@link Myelin#driveToThenFollow}). They all take the same options, and drive as the Commands v3
 * {@code PathCommand} does.
 *
 * <p>The commands bound to a path's events run inside this one, as they do under Commands v3, and end with it unless
 * they finish first. So this command requires what they require as well as the drivetrain: an intake that a path's
 * event uses doesn't run its default command during that path, and another command for the intake ends the path. If they
 * were scheduled on their own, an event for a subsystem used anywhere in an autonomous group would end the group.
 */
public final class PathCommand extends Command {
  /** A loop is taken to be longer than this, so an execute() sooner after initialize() is in the same one. */
  private static final double SAME_LOOP_SECONDS = 0.002;

  private final Myelin myelin;
  private final PathRun run;
  private final List<Command> running = new ArrayList<>();
  private boolean finished;
  private boolean firstExecute;
  private double startedAt;

  PathCommand(Myelin myelin, PathRun run) {
    this.myelin = myelin;
    this.run = run;
    setName(run.name);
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

  /** The drivetrain, and what the commands bound to the path's events need. */
  @Override
  public Set<Subsystem> getRequirements() {
    Set<Subsystem> all = new HashSet<>(super.getRequirements());
    if (myelin.drive != null) { // a library loaded without a drivetrain (a test's) doesn't require one
      all.add(myelin.drive);
    }
    for (String event : run.eventNames()) {
      Command c = myelin.eventCommand(event);
      if (c != null) {
        all.addAll(c.getRequirements());
      }
    }
    return all;
  }

  /**
   * Takes the first step at once. In a group, Commands v2 calls {@code execute()} only on the next loop, and a path
   * after one that ends moving would coast for a loop.
   */
  @Override
  public void initialize() {
    running.clear();
    finished = run.start(this::startEvent);
    firstExecute = true;
    startedAt = myelin.clock.getAsDouble();
  }

  @Override
  public void execute() {
    boolean sameLoop = firstExecute && myelin.clock.getAsDouble() - startedAt < SAME_LOOP_SECONDS;
    firstExecute = false;
    if (!finished && !sameLoop) {
      finished = run.step();
    }
    runEvents();
  }

  @Override
  public boolean isFinished() {
    return finished;
  }

  @Override
  public void end(boolean interrupted) {
    if (!finished) {
      run.cancel();
    }
    running.forEach(c -> c.end(true));
    running.clear();
  }

  // ------------------------------------------------------------------------------ the events' commands

  /** Starts the event's command, ending any other event's that uses the same subsystem. */
  private void startEvent(String event) {
    Command c = myelin.eventCommand(event);
    if (c == null || running.contains(c) || c.isScheduled()) { // already doing it
      return;
    }
    running.removeIf(other -> {
      boolean inTheWay = !Collections.disjoint(other.getRequirements(), c.getRequirements());
      if (inTheWay) {
        other.end(true);
      }
      return inTheWay;
    });
    c.initialize();
    running.add(c);
  }

  /** One loop of each: one that starts and finishes on the path's last loop still runs. */
  private void runEvents() {
    running.removeIf(c -> {
      c.execute();
      boolean done = c.isFinished();
      if (done) {
        c.end(false);
      }
      return done;
    });
  }
}
