package frc.team5712.myelin;

import java.io.File;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.Supplier;
import org.wpilib.command3.Command;
import org.wpilib.command3.Coroutine;
import org.wpilib.command3.Mechanism;
import org.wpilib.command3.Scheduler;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.kinematics.ChassisVelocities;

/**
 * The path library, wired to one drivetrain. Build it once, in the drivetrain's constructor:
 *
 * <pre>
 * Myelin myelin = Myelin.load(this, this::getPose, this::setPose, this::getFieldVelocity, this::driveFieldVelocity);
 * </pre>
 *
 * It loads everything in {@code deploy/paths} (the paths drawn in the editor, robot.json, field.json and the
 * named points) and builds it all there and then, so starting a command later does no path work. A bad file
 * fails here, at boot. Then there are five things to learn:
 *
 * <pre>
 * myelin.follow(Paths.TO_REEF)                        // a drawn path
 * myelin.driveTo(new Pose2d(2, 1, Rotation2d.ZERO))  // to a pose, round the field's obstacles
 * myelin.driveToThenFollow(Paths.TO_REEF)             // to a path's start, then the path
 * myelin.on(Events.INTAKE_DOWN, intake.lower())       // an event drawn in the editor runs a command
 * myelin.auto(Autos.TWO_CYCLES)                       // an auto built in the editor, paths and commands
 * </pre>
 *
 * The first three give a {@link PathCommand}. Poses, named points and paths are written for the red alliance
 * and turned for blue when the command starts; {@link #driveToMeasured} takes a pose as it is.
 *
 * <p>{@code Paths}, {@code Autos}, {@code Events} and {@code Points} are the editor's generated {@code PathEditorNames}: a
 * misspelt or renamed name is a compile error. Every method that takes one also takes the plain name.
 *
 * <p>Options, all set once after {@code load}: {@link #withWheelForces} (send the feed-forward), {@link
 * #withSettings} (the follower's few tuning numbers), {@link #withMirroredField} and
 * {@link #withFootprint}. {@link #driverAssist} gives teleop the same limits.
 *
 * <p>This is the class in the Commands v3 vendordep. The Commands v2 one has a {@code Myelin} with the same methods.
 */
public final class Myelin extends MyelinBase<Myelin, Command, PathCommand> {
  final Mechanism drive;

  Myelin(PathLibrary library, Mechanism drive, Supplier<Pose2d> pose, Consumer<Pose2d> resetPose,
      Supplier<ChassisVelocities> fieldVelocity, Consumer<ChassisVelocities> fieldOutput) {
    super(library, pose, resetPose, fieldVelocity, fieldOutput);
    this.drive = drive;
  }

  /**
   * Loads {@code deploy/paths} and wires the library to the drivetrain.
   *
   * @param drive the drivetrain mechanism every command will require
   * @param pose the measured field pose
   * @param resetPose sets the field pose: an {@link #auto} calls it with where it starts
   * @param fieldVelocity the measured field-relative velocity
   * @param fieldOutput takes the field-relative velocity to drive at
   */
  public static Myelin load(Mechanism drive, Supplier<Pose2d> pose, Consumer<Pose2d> resetPose,
      Supplier<ChassisVelocities> fieldVelocity, Consumer<ChassisVelocities> fieldOutput) {
    return load(PathLibrary.loadAll(), drive, pose, resetPose, fieldVelocity, fieldOutput);
  }

  /** {@link #load(Mechanism, Supplier, Consumer, Supplier, Consumer)} from any folder laid out like deploy/paths. */
  public static Myelin load(File dir, Mechanism drive, Supplier<Pose2d> pose, Consumer<Pose2d> resetPose,
      Supplier<ChassisVelocities> fieldVelocity, Consumer<ChassisVelocities> fieldOutput) {
    return load(PathLibrary.loadAll(dir), drive, pose, resetPose, fieldVelocity, fieldOutput);
  }

  private static Myelin load(PathLibrary library, Mechanism drive, Supplier<Pose2d> pose, Consumer<Pose2d> resetPose,
      Supplier<ChassisVelocities> fieldVelocity, Consumer<ChassisVelocities> fieldOutput) {
    Myelin myelin = new Myelin(warmedUp(library, drive), drive, pose, resetPose, fieldVelocity, fieldOutput);
    // (with no drivetrain, as a test may load it, there is no scheduler to check in)
    return drive == null ? myelin : myelin.checkEventsIn(drive.getRegisteredScheduler().getDefaultEventLoop());
  }

  private static PathLibrary warmedUp(PathLibrary library, Mechanism drive) {
    return WarmUp.run(library, (l, pose, velocity, output) -> {
      forkAFew();
      return new Myelin(l, drive, pose, p -> {}, velocity, output);
    });
  }

  /** The first command an event forks is slow too, and that is the scheduler's: forks a few on one of our own. */
  private static void forkAFew() {
    Scheduler scheduler = Scheduler.createIndependentScheduler();
    for (int i = 0; i < 10; i++) {
      scheduler.schedule(Command.noRequirements(co -> {
        co.fork(Command.noRequirements(event -> event.yield()).named("Myelin warm-up event"));
        co.await(Command.noRequirements(step -> step.yield()).named("Myelin warm-up step"));
      }).named("Myelin warm-up"));
      for (int loop = 0; loop < 4; loop++) {
        scheduler.run();
      }
    }
  }

  @Override
  Myelin self() {
    return this;
  }

  @Override
  PathCommand command(PathRun run) {
    return new PathCommand(this, run);
  }

  @Override
  void schedule(Command command) {
    drive.getRegisteredScheduler().schedule(command);
  }

  @Override
  void unschedule(Command command) {
    drive.getRegisteredScheduler().cancel(command);
  }

  @Override
  Command sequence(String name, Runnable first, List<Command> steps, AutoTelemetry log) {
    // what Command.sequence does, with the log told between the steps
    Set<Mechanism> requirements = new HashSet<>();
    steps.forEach(c -> requirements.addAll(c.requirements()));
    int priority = steps.stream().mapToInt(Command::priority).max().orElse(Command.DEFAULT_PRIORITY);
    return new Command() {
      @Override
      public void run(Coroutine coroutine) {
        first.run();
        for (int i = 0; i < steps.size(); i++) {
          log.started(i);
          coroutine.await(steps.get(i));
          log.ended(i);
        }
      }

      @Override
      public void onCancel() {
        log.stopped();
      }

      @Override
      public String name() {
        return name;
      }

      @Override
      public Set<Mechanism> requirements() {
        return requirements;
      }

      @Override
      public int priority() {
        return priority;
      }
    };
  }
}
