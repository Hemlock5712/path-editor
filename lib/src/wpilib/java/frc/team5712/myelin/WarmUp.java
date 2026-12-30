package frc.team5712.myelin;

import frc.team5712.path.core.Path;
import frc.team5712.path.core.PathEvent;
import frc.team5712.path.core.PathSpec;
import frc.team5712.path.core.Pose;
import frc.team5712.path.core.Waypoint;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.Supplier;
import org.wpilib.backend.NetworkTablesTelemetryBackend;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.math.geometry.Translation2d;
import org.wpilib.math.kinematics.ChassisVelocities;
import org.wpilib.networktables.NetworkTableInstance;
import org.wpilib.telemetry.DiscardTelemetryBackend;
import org.wpilib.telemetry.TelemetryRegistry;

/**
 * Drives a pretend robot along pretend paths while the robot code loads. Java is slow the first time it runs any code, and
 * without this the first path of a match paid for all of it in the loop it started in. Nothing here reaches the
 * real drivetrain, the log or robot code's listeners.
 */
final class WarmUp {
  /** What the pretend paths' tables start with. */
  static final String TABLES = "MyelinWarmUp/";

  /** Starts of each kind of path: enough for Java to compile the code a start runs. */
  private static final int STARTS = 30;
  private static final double LOOP = 0.02;

  private Pose2d pose = new Pose2d();
  private ChassisVelocities velocity = new ChassisVelocities();
  private double time;

  WarmUp() {}

  /** Makes a {@code Myelin} for a robot that isn't there. */
  interface Maker {
    MyelinBase<?, ?, ?> make(PathLibrary library, Supplier<Pose2d> pose, Supplier<ChassisVelocities> velocity,
        Consumer<ChassisVelocities> output);
  }

  /** Runs it on {@code library}, and returns the library. A failure here is reported and never stops the robot code. */
  static PathLibrary run(PathLibrary library, Maker maker) {
    long t0 = System.nanoTime();
    // a NetworkTables of its own that never connects: WPILib's code for each type of value is slow the first time too
    try (NetworkTableInstance nowhere = NetworkTableInstance.create()) {
      TelemetryRegistry.registerBackend(TABLES, new NetworkTablesTelemetryBackend(nowhere, "/"));
      new WarmUp().drive(library, maker);
    } catch (RuntimeException e) {
      System.err.println("Myelin's warm-up failed, so the first path will start slowly: " + e);
    } finally {
      TelemetryRegistry.registerBackend(TABLES, new DiscardTelemetryBackend());
    }
    library.addWarmUpMillis((System.nanoTime() - t0) / 1e6);
    return library;
  }

  /** The drives themselves. */
  void drive(PathLibrary library, Maker maker) {
    MyelinBase<?, ?, ?> myelin = maker.make(library, () -> pose, () -> velocity, v -> velocity = v);
    myelin.tables = TABLES;
    myelin.withClock(() -> time).withAlliance(() -> true)
        .withStatusListener(s -> PathStatus.struct.pack(ByteBuffer.allocate(PathStatus.struct.getSize()), s))
        .withPlanListener(p -> {}).withAutoListener(a -> {});
    Path path = Path.build(PathSpec.of(List.of(Waypoint.at(-2, 0, 0), Waypoint.at(0, 1, 0), Waypoint.at(2, 0, 0)))
        .withLimits(3, 5).withEvents(List.of(PathEvent.atMeters("warm-up", 0.05))), library.robot());
    PathRun drawn = PathRun.following(myelin, "drawn", path);
    // the planner has had its own warm-up: this is for what is round it
    PathRun planned = PathRun.planning(myelin, "planned", frame -> new Pose(0, 0, 0), null);
    Translation2d[] modules = {new Translation2d(0.3, 0.3), new Translation2d(0.3, -0.3), new Translation2d(-0.3, 0.3),
        new Translation2d(-0.3, -0.3)};
    for (int i = 0; i < STARTS; i++) {
      if (i == STARTS / 2) {
        myelin.withFeedforwards(modules, (v, wheels) -> velocity = v); // half the starts each way of driving
      }
      // one whole drive of each, and otherwise a start and a few loops
      run(drawn, new Pose2d(-2, 0, Rotation2d.ZERO), i == 0 ? 500 : 5);
      run(planned, new Pose2d(-3 + 0.1 * i, 0.5, Rotation2d.ZERO), i == 0 ? 500 : 5);
    }
  }

  private void run(PathRun run, Pose2d start, int loops) {
    pose = start;
    velocity = new ChassisVelocities();
    boolean done = run.start(event -> {});
    for (int i = 0; i < loops && !done; i++) {
      time += LOOP;
      pose = new Pose2d(pose.getX() + velocity.vx * LOOP, pose.getY() + velocity.vy * LOOP,
          new Rotation2d(pose.getRotation().getRadians() + velocity.omega * LOOP));
      done = run.step();
    }
    if (!done) {
      run.cancel();
    }
  }
}
