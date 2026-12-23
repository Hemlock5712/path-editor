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
  private final String name;
  private final PathTelemetry telemetry;
  private FollowerConfig config;
  private Supplier<Optional<Pose2d>> movingGoal;
  private BooleanSupplier finishGate;

  // a drawn path: its follower is built here, in robot init
  private final Path path;
  private PathFollower follower;
  private final List<String> fired = new ArrayList<>();

  // a planned path: where to, and the drawn path it hands over to (or null)
  private final Myelin.Goal goal;
  private final PathCommand then;
  private Supplier<String> footprint;
  private OnTheFly run;
  private boolean handedOver;

  private PathCommand(Myelin myelin, String name, Path path, Myelin.Goal goal, PathCommand then) {
    this.myelin = myelin;
    this.name = name;
    this.path = path;
    this.goal = goal;
    this.then = then;
    this.config = myelin.settings;
    this.telemetry = new PathTelemetry(name);
    if (path != null) {
      buildFollower();
    }
  }

  static PathCommand following(Myelin myelin, String pathName, Path path) {
    return new PathCommand(myelin, pathName, path, null, null);
  }

  static PathCommand planning(Myelin myelin, String name, Myelin.Goal goal, PathCommand then) {
    return new PathCommand(myelin, name, null, goal, then);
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
    return movingGoal.get().map(myelin::poseIn);
  }

  // ------------------------------------------------------------------------------ options

  /**
   * Lets the end of the path follow a moving goal, e.g. a tag or a game piece seen by vision: a pose as the
   * robot's own pose is written (it is not turned for red), or empty to keep the last one. When the goal moves
   * more than 2 cm or 2°, the rest of the path is planned again from the robot's progress to the goal, joining
   * smoothly, and in the last 0.3 m the robot drives straight to it. A planned path also plans again round the
   * obstacles once the goal has moved more than 10 cm; a drawn one doesn't know them. Give it a goal that is
   * already filtered (the robot's own filter of its camera): a raw camera estimate has the robot chasing its noise.
   *
   * <p>On {@link Myelin#driveToThenFollow} this, {@link #finishWhen} and {@link #withTolerance} are about the
   * drawn path's end.
   */
  public PathCommand withMovingGoal(Supplier<Optional<Pose2d>> goal) {
    if (then != null) {
      then.setMovingGoal(goal);
    } else {
      setMovingGoal(goal);
    }
    return this;
  }

  /**
   * Holds the finish until {@code ready} is true: the robot drives to the end and holds it, but the command
   * doesn't finish before then. For an end bound to a goal that starts as a guess, e.g. the field map's spot
   * until the cameras have locked on to the tag ({@code tagGoal::hasLock}). Add a timeout in case it never
   * comes true.
   */
  public PathCommand finishWhen(BooleanSupplier ready) {
    if (then != null) {
      then.setFinishGate(ready);
    } else {
      setFinishGate(ready);
    }
    return this;
  }

  /**
   * Finished only once the robot is this close to the goal and this well turned (and stopped): 2 cm and 1°
   * unless set. Loosen it for a spot that needn't be exact, or for a robot that can't hold 2 cm.
   */
  public PathCommand withTolerance(double meters, Rotation2d heading) {
    if (then != null) {
      then.setTolerance(meters, heading);
    } else {
      setTolerance(meters, heading);
    }
    return this;
  }

  /**
   * Plans with this footprint's outline (robot.json's, or {@code "bumpers"}, the default), read once, when the
   * command starts: e.g. {@code () -> intake.isOut() ? "intakeOut" : "bumpers"}. Re-plans during that run keep
   * the same outline. It is about planning round obstacles, so it changes nothing on a drawn path.
   */
  public PathCommand withFootprint(Supplier<String> footprintName) {
    this.footprint = footprintName;
    return this;
  }

  // The with... methods return the command, and WPILib's compiler check refuses a returned command that is
  // thrown away. The library's own wiring calls these instead.
  private void setMovingGoal(Supplier<Optional<Pose2d>> goal) {
    this.movingGoal = goal;
    if (follower != null) {
      follower.bindGoal(this::movingGoalInLibraryFrame);
    }
  }

  private void setFinishGate(BooleanSupplier ready) {
    this.finishGate = ready;
    if (follower != null) {
      follower.finishWhen(ready);
    }
  }

  private void setTolerance(double meters, Rotation2d heading) {
    this.config = config.toBuilder().positionToleranceMeters(meters)
        .headingToleranceRadians(heading.getRadians()).build();
    if (path != null) {
      buildFollower();
    }
  }

  // ------------------------------------------------------------------------------ for logging and tests

  /**
   * The follower driving the robot now, in the library's own types (progress, cross-track error, phase...): a
   * drawn path's from the moment the command is built; a planned path's once it has started, and a new one
   * after each re-plan (null before the first start, or when no route was found).
   */
  public PathFollower follower() {
    if (path != null) {
      return follower;
    }
    if (handedOver) {
      return then.follower;
    }
    return run == null ? null : run.follower();
  }

  /** A planned path's current run: its plan, how often it re-planned, why it failed (null on a drawn path, or before the first start). */
  public OnTheFly onTheFly() {
    return run;
  }

  // ------------------------------------------------------------------------------ the command

  @Override
  public String name() {
    return name;
  }

  @Override
  public Set<Mechanism> requirements() {
    // a library loaded without a drivetrain (a test's) requires nothing
    return myelin.drive == null ? Set.of() : Set.of(myelin.drive);
  }

  @Override
  public void run(Coroutine coroutine) {
    if (path != null) {
      follow(coroutine, null);
    } else {
      plan(coroutine);
    }
  }

  /** Follows the drawn path. {@code handed} is the command to carry on from, or null for the usual start. */
  private void follow(Coroutine coroutine, FieldSpeeds handed) {
    double now = myelin.clock.getAsDouble();
    FieldSpeeds measured = myelin.measuredVelocity();
    FieldSpeeds from = handed != null ? handed : myelin.takeHandOver(now);
    follower.start(now, myelin.measuredPose(), measured, myelin.frame(), from == null ? measured : from);
    telemetry.begin(follower);
    while (true) {
      Pose measuredPose = myelin.measuredPose();
      FieldSpeeds out = follower.step(myelin.clock.getAsDouble(), measuredPose, myelin.measuredVelocity());
      myelin.send(out, follower.commandedAcceleration(), measuredPose.headingRadians());
      telemetry.log(follower, myelin);
      for (String event : fired) {
        telemetry.event(event);
        Command c = myelin.library.eventCommand(event).orElse(null);
        if (c != null) {
          coroutine.fork(c);
        }
      }
      fired.clear();
      if (follower.isFinished()) {
        break;
      }
      coroutine.yield();
    }
    if (follower.rollingEnd()) {
      myelin.leaveHandOver(follower.endCommand(), myelin.clock.getAsDouble());
    } else {
      myelin.output.stop();
    }
    telemetry.end();
  }

  /** Plans to the goal and follows the plan, then the drawn path if there is one. */
  private void plan(Coroutine coroutine) {
    FieldFrame frame = myelin.frame();
    handedOver = false;
    Supplier<String> outlineSource = footprint != null ? footprint : myelin.footprint;
    String outline = outlineSource == null ? Footprint.BUMPERS : outlineSource.get();
    run = new OnTheFly(myelin.library.planner(outline), config, () -> goal.apply(frame))
        .preferring(myelin.library.widePathfinder(outline))
        .onPlan(r -> {
          telemetry.plan(r.lastPlan(), r.replans());
          if (r.follower() != null) {
            telemetry.begin(r.follower());
          }
        });
    if (then != null) {
      run.arriving(then.path.spec().startMetersPerSecond(), Myelin.startTangent(then.path, frame));
    } else {
      if (movingGoal != null) {
        run.withMovingGoal(this::movingGoalInLibraryFrame);
      }
      if (finishGate != null) {
        run.finishWhen(finishGate);
      }
    }
    if (run.start(myelin.clock.getAsDouble(), myelin.measuredPose(), myelin.measuredVelocity())) {
      while (true) {
        Pose measuredPose = myelin.measuredPose();
        FieldSpeeds out = run.step(myelin.clock.getAsDouble(), measuredPose, myelin.measuredVelocity());
        myelin.send(out, run.commandedAcceleration(), measuredPose.headingRadians());
        if (run.follower() != null) {
          telemetry.log(run.follower(), myelin);
        }
        if (run.isFinished()) {
          break;
        }
        coroutine.yield();
      }
    }
    if (then == null || run.failure() != null) {
      if (!run.rollingEnd()) {
        myelin.output.stop();
      }
      telemetry.end();
      return;
    }
    telemetry.end();
    handedOver = true;
    FieldSpeeds handed = run.endCommand();
    coroutine.yield(); // the path's command starts on the next loop, as the next command in a sequence would
    then.follow(coroutine, handed);
  }

  @Override
  public void onCancel() {
    if (path != null) {
      follower.cancel();
      myelin.output.stop();
      telemetry.end();
      return;
    }
    if (handedOver) {
      then.onCancel();
      return;
    }
    if (run != null) {
      run.cancel();
    }
    myelin.output.stop();
    telemetry.end();
  }
}
