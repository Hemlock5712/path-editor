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
 * {@link PathCommand} for Commands v2: the same path, options and behaviour, from {@link MyelinV2}'s methods.
 *
 * <p>The commands bound to a path's events run inside this one, as they do under Commands v3, and end with it unless
 * they finish first. So this command requires what they require as well as the drivetrain: an intake that a path's
 * event uses doesn't run its default command during that path, and another command for the intake ends the path. If they
 * were scheduled on their own, an event for a subsystem used anywhere in an autonomous group would end the group.
 */
public final class PathCommandV2 extends Command {
  /** A loop is taken to be longer than this, so an execute() sooner after initialize() is in the same one. */
  private static final double SAME_LOOP_SECONDS = 0.002;

  private final MyelinV2 myelin;
  private final PathRun run;
  private final List<Command> running = new ArrayList<>();
  private boolean finished;
  private boolean firstExecute;
  private double startedAt;

  PathCommandV2(MyelinV2 myelin, PathRun run) {
    this.myelin = myelin;
    this.run = run;
    setName(run.name);
  }

  // ------------------------------------------------------------------------------ options

  /** {@link PathCommand#withMovingGoal}. */
  public PathCommandV2 withMovingGoal(Supplier<Optional<Pose2d>> goal) {
    run.setMovingGoal(goal);
    return this;
  }

  /** {@link PathCommand#finishWhen}. */
  public PathCommandV2 finishWhen(BooleanSupplier ready) {
    run.setFinishGate(ready);
    return this;
  }

  /** {@link PathCommand#withTolerance}. */
  public PathCommandV2 withTolerance(double meters, Rotation2d heading) {
    run.setTolerance(meters, heading);
    return this;
  }

  /** {@link PathCommand#withFootprint}. */
  public PathCommandV2 withFootprint(Supplier<String> footprintName) {
    run.setFootprint(footprintName);
    return this;
  }

  // ------------------------------------------------------------------------------ for logging and tests

  /** {@link PathCommand#follower}. */
  public PathFollower follower() {
    return run.follower();
  }

  /** {@link PathCommand#onTheFly}. */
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
