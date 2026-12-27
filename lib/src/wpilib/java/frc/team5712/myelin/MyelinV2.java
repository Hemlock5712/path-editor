package frc.team5712.myelin;

import java.io.File;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.Supplier;
import org.wpilib.command2.Command;
import org.wpilib.command2.Commands;
import org.wpilib.command2.FunctionalCommand;
import org.wpilib.command2.Subsystem;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.kinematics.ChassisVelocities;

/**
 * {@link Myelin} for a robot on Commands v2: the same paths, follower, options and methods, giving Commands v2
 * commands. Build it once, in the drivetrain subsystem's constructor:
 *
 * <pre>
 * MyelinV2 myelin = MyelinV2.load(this, this::getPose, this::getFieldVelocity, this::driveFieldVelocity);
 *
 * myelin.on(Events.INTAKE_DOWN, intake.lower())       // an event drawn in the editor runs a command
 * myelin.follow(Paths.TO_REEF)                        // a drawn path
 * myelin.driveTo(new Pose2d(2, 1, Rotation2d.ZERO))  // to a pose, round the field's obstacles
 * myelin.driveToThenFollow(Paths.TO_REEF)             // to a path's start, then the path
 * myelin.auto(Autos.TWO_CYCLES)                       // an auto built in the editor, paths and commands
 * </pre>
 *
 * The three that drive give a {@link PathCommandV2}. {@link Myelin} explains the rest.
 *
 * <p>Bind the events ({@link #on}) before building commands: a path command also requires what its events' commands
 * require, and a command group reads that when it is built.
 */
public final class MyelinV2 extends MyelinBase<MyelinV2, Command, PathCommandV2> {
  final Subsystem drive;

  MyelinV2(PathLibrary library, Subsystem drive, Supplier<Pose2d> pose, Supplier<ChassisVelocities> fieldVelocity,
      Consumer<ChassisVelocities> fieldOutput) {
    super(library, pose, fieldVelocity, fieldOutput);
    this.drive = drive;
  }

  /**
   * Loads {@code deploy/paths} and wires the library to the drivetrain.
   *
   * @param drive the drivetrain subsystem every command will require
   * @param pose the measured field pose
   * @param fieldVelocity the measured field-relative velocity
   * @param fieldOutput takes the field-relative velocity to drive at
   */
  public static MyelinV2 load(Subsystem drive, Supplier<Pose2d> pose, Supplier<ChassisVelocities> fieldVelocity,
      Consumer<ChassisVelocities> fieldOutput) {
    return new MyelinV2(PathLibrary.loadAll(), drive, pose, fieldVelocity, fieldOutput);
  }

  /** {@link #load(Subsystem, Supplier, Supplier, Consumer)} from any folder laid out like deploy/paths. */
  public static MyelinV2 load(File dir, Subsystem drive, Supplier<Pose2d> pose,
      Supplier<ChassisVelocities> fieldVelocity, Consumer<ChassisVelocities> fieldOutput) {
    return new MyelinV2(PathLibrary.loadAll(dir), drive, pose, fieldVelocity, fieldOutput);
  }

  @Override
  MyelinV2 self() {
    return this;
  }

  @Override
  PathCommandV2 command(PathRun run) {
    return new PathCommandV2(this, run);
  }

  /** A command can be in a v2 group only once and in no other, so each bound one is run through a stand-in. */
  @Override
  Command sequence(String name, List<Command> steps) {
    return Commands.sequence(steps.stream().map(c -> c instanceof PathCommandV2 ? c
        : new FunctionalCommand(c::initialize, c::execute, c::end, c::isFinished,
            c.getRequirements().toArray(Subsystem[]::new))).toArray(Command[]::new)).withName(name);
  }
}
