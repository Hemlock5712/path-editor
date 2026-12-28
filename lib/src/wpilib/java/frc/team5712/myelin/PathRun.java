package frc.team5712.myelin;

import frc.team5712.path.core.FieldFrame;
import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.Footprint;
import frc.team5712.path.core.Path;
import frc.team5712.path.core.Pose;
import frc.team5712.path.follow.FollowerConfig;
import frc.team5712.path.follow.PathFollower;
import frc.team5712.path.plan.OnTheFly;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Supplier;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;

/**
 * What a path command does, with no command framework in it: the Commands v3 {@code PathCommand} and the Commands v2 one
 * each run one of these, so a path drives the same under both. {@link #start} takes the first step at once, then {@link #step} is called each loop until one of them returns true.
 */
final class PathRun {
  private final MyelinBase<?, ?, ?> myelin;
  final String name;
  private final PathTelemetry telemetry;
  private FollowerConfig config;
  private Supplier<Optional<Pose2d>> movingGoal;
  private BooleanSupplier finishGate;
  private boolean stopAtEnd;
  /** Told each event as it fires, for the run in progress. */
  private Consumer<String> onEvent;

  // a drawn path: its follower is built here, in robot init
  private final Path path;
  private PathFollower follower;
  private final List<String> fired = new ArrayList<>();

  // a planned path: where to, and the drawn path it hands over to (or null)
  private final MyelinBase.Goal goal;
  private final PathRun then;
  private Supplier<String> footprint;
  private OnTheFly onTheFly;
  private boolean handedOver;
  private boolean thenStarted;

  private PathRun(MyelinBase<?, ?, ?> myelin, String name, Path path, MyelinBase.Goal goal, PathRun then) {
    this.myelin = myelin;
    this.name = name;
    this.path = path;
    this.goal = goal;
    this.then = then;
    this.config = myelin.settings;
    this.telemetry = new PathTelemetry(name, myelin.library, path != null);
    if (path != null) {
      buildFollower();
    }
  }

  static PathRun following(MyelinBase<?, ?, ?> myelin, String pathName, Path path) {
    return new PathRun(myelin, pathName, path, null, null);
  }

  static PathRun planning(MyelinBase<?, ?, ?> myelin, String name, MyelinBase.Goal goal, PathRun then) {
    return new PathRun(myelin, name, null, goal, then);
  }

  private void buildFollower() {
    follower = new PathFollower(path, config);
    follower.onEvent(fired::add);
    if (movingGoal != null) {
      follower.bindGoal(this::movingGoalInLibraryFrame);
    }
    if (finishGate != null) {
      follower.finishWhen(finishGate);
    }
  }

  private Optional<Pose> movingGoalInLibraryFrame() {
    return movingGoal.get().map(Conversions::toPose);
  }

  // ------------------------------------------------------------------------------ options

  // with a drawn path to go on to, the first three are about that path's end

  void setMovingGoal(Supplier<Optional<Pose2d>> goal) {
    if (then != null) {
      then.setMovingGoal(goal);
      return;
    }
    this.movingGoal = goal;
    if (follower != null) {
      follower.bindGoal(this::movingGoalInLibraryFrame);
    }
  }

  void setFinishGate(BooleanSupplier ready) {
    if (then != null) {
      then.setFinishGate(ready);
      return;
    }
    this.finishGate = ready;
    if (follower != null) {
      follower.finishWhen(ready);
    }
  }

  void setTolerance(double meters, Rotation2d heading) {
    if (then != null) {
      then.setTolerance(meters, heading);
      return;
    }
    this.config = config.toBuilder().positionToleranceMeters(meters)
        .headingToleranceRadians(heading.getRadians()).build();
    if (path != null) {
      buildFollower();
    }
  }

  /** No path comes next to take the speed of one that ends moving: it is told to stop there. */
  void setStopAtEnd() {
    this.stopAtEnd = true;
  }

  void setFootprint(Supplier<String> footprintName) {
    this.footprint = footprintName;
  }

  // ------------------------------------------------------------------------------ for logging and tests

  /** {@link PathCommand#follower()}. */
  PathFollower follower() {
    if (path != null) {
      return follower;
    }
    if (handedOver) {
      return then.follower;
    }
    return onTheFly == null ? null : onTheFly.follower();
  }

  /** {@link PathCommand#onTheFly()}. */
  OnTheFly onTheFly() {
    return onTheFly;
  }

  /** The events the drawn path can fire (none on a path that is only planned). */
  Set<String> eventNames() {
    Path drawn = then != null ? then.path : path;
    Set<String> names = new TreeSet<>();
    if (drawn != null) {
      drawn.spec().events().forEach(e -> names.add(e.name()));
    }
    return names;
  }

  // ------------------------------------------------------------------------------ the run

  /**
   * Starts from the robot's measured pose and velocity and takes the first step.
   *
   * @param onEvent told each event as it fires, after that loop's velocity has been sent
   * @return true if it has already finished
   */
  boolean start(Consumer<String> onEvent) {
    this.onEvent = onEvent;
    return path != null ? startPath(null) : startPlan();
  }

  /** One loop. Returns true when it has finished: the robot has been told to stop, unless the path ends moving. */
  boolean step() {
    if (path != null) {
      return stepPath();
    }
    if (!handedOver) {
      return stepPlan();
    }
    if (!thenStarted) {
      thenStarted = true;
      then.onEvent = onEvent;
      return then.startPath(onTheFly.endCommand());
    }
    return then.stepPath();
  }

  /** Stops part way: sends zero. */
  void cancel() {
    if (handedOver) {
      then.cancel();
      return;
    }
    if (path != null) {
      follower.cancel();
    } else if (onTheFly != null) {
      onTheFly.cancel();
    }
    myelin.output.stop();
    telemetry.end();
  }

  /** Starts the drawn path. {@code handed} is the command to carry on from, or null for the usual start. */
  private boolean startPath(FieldSpeeds handed) {
    double now = myelin.clock.getAsDouble();
    FieldSpeeds measured = myelin.measuredVelocity();
    FieldSpeeds from = handed != null ? handed : myelin.takeHandOver(now);
    follower.start(now, myelin.measuredPose(), measured, myelin.frame(), from == null ? measured : from);
    telemetry.run();
    telemetry.begin(follower);
    return stepPath();
  }

  private boolean stepPath() {
    Pose measuredPose = myelin.measuredPose();
    FieldSpeeds out = follower.step(myelin.clock.getAsDouble(), measuredPose, myelin.measuredVelocity());
    myelin.send(out, follower.commandedAcceleration(), measuredPose.headingRadians());
    telemetry.log(follower, myelin);
    for (String event : fired) {
      telemetry.event(event);
      onEvent.accept(event);
    }
    fired.clear();
    if (!follower.isFinished()) {
      return false;
    }
    if (follower.rollingEnd() && !stopAtEnd) {
      myelin.leaveHandOver(follower.endCommand(), myelin.clock.getAsDouble());
    } else {
      myelin.output.stop();
    }
    telemetry.end();
    return true;
  }

  /** Plans to the goal. */
  private boolean startPlan() {
    FieldFrame frame = myelin.frame();
    handedOver = false;
    thenStarted = false;
    telemetry.run();
    Supplier<String> outlineSource = footprint != null ? footprint : myelin.footprint;
    String outline = outlineSource == null ? Footprint.BUMPERS : outlineSource.get();
    onTheFly = new OnTheFly(myelin.library.planner(outline), config, () -> goal.apply(frame))
        .onPlan(r -> {
          telemetry.plan(r.lastPlan(), r.replans());
          if (r.follower() != null) {
            telemetry.begin(r.follower());
          }
        });
    if (then != null) {
      onTheFly.arriving(then.path.spec().startMetersPerSecond(), MyelinBase.startTangent(then.path, frame));
    } else {
      if (movingGoal != null) {
        onTheFly.withMovingGoal(this::movingGoalInLibraryFrame);
      }
      if (finishGate != null) {
        onTheFly.finishWhen(finishGate);
      }
    }
    if (onTheFly.start(myelin.clock.getAsDouble(), myelin.measuredPose(), myelin.measuredVelocity())) {
      return stepPlan();
    }
    return endPlan();
  }

  private boolean stepPlan() {
    Pose measuredPose = myelin.measuredPose();
    FieldSpeeds out = onTheFly.step(myelin.clock.getAsDouble(), measuredPose, myelin.measuredVelocity());
    myelin.send(out, onTheFly.commandedAcceleration(), measuredPose.headingRadians());
    if (onTheFly.follower() != null) {
      telemetry.log(onTheFly.follower(), myelin);
    }
    return onTheFly.isFinished() && endPlan();
  }

  /** The planned part is over. False if the drawn path comes next: it starts on the next loop. */
  private boolean endPlan() {
    if (then != null && onTheFly.failure() == null) {
      telemetry.end();
      handedOver = true;
      return false;
    }
    if (!onTheFly.rollingEnd()) {
      myelin.output.stop();
    }
    telemetry.end();
    return true;
  }
}
