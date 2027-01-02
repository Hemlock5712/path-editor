package frc.team5712.myelin;

import java.io.File;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.Supplier;
import org.wpilib.command2.Command;
import org.wpilib.command2.CommandScheduler;
import org.wpilib.command2.Commands;
import org.wpilib.command2.FunctionalCommand;
import org.wpilib.command2.Subsystem;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.kinematics.ChassisVelocities;
import org.wpilib.tunable.Selectable;

/**
 * The path library, wired to one drivetrain, for a robot on Commands v2. The Commands v3 vendordep has a {@code Myelin}
 * with the same paths, follower, options and methods. Build it once, in the drivetrain subsystem's constructor:
 *
 * <pre>
 * Myelin myelin = Myelin.load(this, this::getPose, this::setPose, this::getFieldVelocity, this::driveFieldVelocity);
 *
 * myelin.on(Events.INTAKE_DOWN, intake.lower())       // an event drawn in the editor runs a command
 * myelin.follow(Paths.TO_REEF)                        // a drawn path
 * myelin.driveTo(new Pose2d(2, 1, Rotation2d.ZERO))  // to a pose, round the field's obstacles
 * myelin.driveToThenFollow(Paths.TO_REEF)             // to a path's start, then the path
 * myelin.auto(Autos.TWO_CYCLES)                       // an auto built in the editor, paths and commands
 * </pre>
 *
 * It loads everything in {@code deploy/paths} and builds it all there and then, so starting a command later does no path
 * work. A bad file fails here, at boot. The three that drive give a {@link PathCommand}. Poses, named points and paths
 * are written for the red alliance and turned for blue when the command starts; {@link #driveToMeasured} takes a pose as
 * it is.
 *
 * <p>{@code Paths}, {@code Autos}, {@code Events} and {@code Points} are the editor's generated {@code PathEditorNames}: a
 * misspelt or renamed name is a compile error. Every method that takes one also takes the plain name.
 *
 * <p>Options, all set once after {@code load}: {@link #withWheelForces} (send the feed-forward), {@link
 * #withSettings} (the follower's few tuning numbers), {@link #withMirroredField} and
 * {@link #withFootprint}. {@link #driverAssist} gives teleop the same limits.
 *
 * <p>Bind the events ({@link #on}) before building commands: a path command also requires what its events' commands
 * require, and a command group reads that when it is built.
 */
public final class Myelin extends MyelinBase<Myelin, Command, PathCommand> {
  final Subsystem drive;

  Myelin(PathLibrary library, Subsystem drive, Supplier<Pose2d> pose, Consumer<Pose2d> resetPose,
      Supplier<ChassisVelocities> fieldVelocity, Consumer<ChassisVelocities> fieldOutput) {
    super(library, pose, resetPose, fieldVelocity, fieldOutput);
    this.drive = drive;
  }

  /**
   * Loads {@code deploy/paths} and wires the library to the drivetrain.
   *
   * @param drive the drivetrain subsystem every command will require
   * @param pose the measured field pose
   * @param resetPose sets the field pose: an {@link #auto} calls it with where it starts
   * @param fieldVelocity the measured field-relative velocity
   * @param fieldOutput takes the field-relative velocity to drive at
   */
  public static Myelin load(Subsystem drive, Supplier<Pose2d> pose, Consumer<Pose2d> resetPose,
      Supplier<ChassisVelocities> fieldVelocity, Consumer<ChassisVelocities> fieldOutput) {
    return load(PathLibrary.loadAll(), drive, pose, resetPose, fieldVelocity, fieldOutput);
  }

  /** {@link #load(Subsystem, Supplier, Consumer, Supplier, Consumer)} from any folder laid out like deploy/paths. */
  public static Myelin load(File dir, Subsystem drive, Supplier<Pose2d> pose, Consumer<Pose2d> resetPose,
      Supplier<ChassisVelocities> fieldVelocity, Consumer<ChassisVelocities> fieldOutput) {
    return load(PathLibrary.loadAll(dir), drive, pose, resetPose, fieldVelocity, fieldOutput);
  }

  private static Myelin load(PathLibrary library, Subsystem drive, Supplier<Pose2d> pose, Consumer<Pose2d> resetPose,
      Supplier<ChassisVelocities> fieldVelocity, Consumer<ChassisVelocities> fieldOutput) {
    Myelin myelin = new Myelin(warmedUp(library, drive), drive, pose, resetPose, fieldVelocity, fieldOutput);
    // (with no drivetrain, as a test may load it, there is no robot to check)
    return drive == null ? myelin : myelin.checkEventsIn(CommandScheduler.getInstance().getDefaultButtonLoop());
  }

  private static PathLibrary warmedUp(PathLibrary library, Subsystem drive) {
    return WarmUp.run(library, (l, pose, velocity, output) -> new Myelin(l, drive, pose, p -> {}, velocity, output));
  }

  /**
   * A dashboard chooser with every auto made in the editor, by its name, and "None", which does nothing and is picked to
   * start with. Call it after {@link #on}: an auto with a command that isn't bound fails here.
   *
   * <pre>{@code
   * autoChooser = myelin.buildAutoChooser();
   * Tunables.publish("Auto Chooser", autoChooser);
   *
   * autoChooser.getSelected()   // the command to schedule when autonomous starts
   * }</pre>
   *
   * <p>On an {@code OpModeRobot}, {@link #addAutos} puts them on the Driver Station's own list instead.
   */
  public Selectable<Command> buildAutoChooser() {
    Selectable<Command> chooser = new Selectable<>();
    chooser.addDefault("None", Commands.none().withName("None"));
    for (String name : autoNames()) {
      chooser.add(name, auto(name));
    }
    return chooser;
  }

  /** {@link #buildAutoChooser()} with this auto picked to start with. */
  public Selectable<Command> buildAutoChooser(AutoId defaultAuto) {
    return buildAutoChooser(defaultAuto.autoName());
  }

  /** {@link #buildAutoChooser(AutoId)} by the auto file's name. An unknown name throws. */
  public Selectable<Command> buildAutoChooser(String defaultAuto) {
    Selectable<Command> chooser = buildAutoChooser();
    chooser.addDefault(defaultAuto, auto(defaultAuto));
    return chooser;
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
    CommandScheduler.getInstance().schedule(command);
  }

  @Override
  void unschedule(Command command) {
    CommandScheduler.getInstance().cancel(command);
  }

  /**
   * Each step is run through a stand-in, which tells the log. It also lets a bound command be in more than one auto, or in
   * one twice: a v2 group takes a command once, and only if no other group has it.
   */
  @Override
  Command sequence(String name, Runnable first, List<Command> steps, AutoTelemetry log) {
    Command[] standIns = new Command[steps.size()];
    for (int i = 0; i < standIns.length; i++) {
      int step = i;
      Command c = steps.get(i);
      standIns[i] = new FunctionalCommand(() -> {
        if (step == 0) {
          first.run();
        }
        log.started(step);
        c.initialize();
      }, c::execute, interrupted -> {
        c.end(interrupted);
        if (interrupted) {
          log.stopped();
        } else {
          log.ended(step);
        }
      }, c::isFinished, c.getRequirements().toArray(Subsystem[]::new));
    }
    return Commands.sequence(standIns).withName(name);
  }
}
