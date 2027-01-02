package frc.team5712.path.e2e;

import frc.team5712.myelin.Myelin;
import frc.team5712.myelin.PathCommand;
import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.PathEvent;
import frc.team5712.path.core.PathFile;
import frc.team5712.path.core.PathSample;
import frc.team5712.path.core.Pose;
import frc.team5712.path.follow.PathFollower;
import frc.team5712.path.tools.FixturePaths;
import java.io.File;
import java.nio.file.Files;
import java.util.List;
import org.wpilib.backend.NetworkTablesTelemetryBackend;
import org.wpilib.command3.Command;
import org.wpilib.command3.Mechanism;
import org.wpilib.command3.Scheduler;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.networktables.NetworkTableInstance;
import org.wpilib.networktables.NetworkTablesJNI;
import org.wpilib.telemetry.Telemetry;
import org.wpilib.telemetry.TelemetryRegistry;
import org.wpilib.telemetry.TelemetryTable;

/**
 * A real NetworkTables 4 server (WPILib's ntcore, from the 2027 beta's jars and desktop natives) with a
 * robot on it: the S-curve, with events, loaded through Myelin and followed by a real PathFollower
 * inside its follow command on {@link SimDrive}, in real time at 50 Hz, over and over. What it publishes:
 *
 * <ul>
 *   <li>the follower's telemetry, as robot code would (PathTelemetry under /Telemetry/Path/SCurve and
 *       /Telemetry/PathFollower);
 *   <li>the robot's true pose, /Telemetry/Robot/Pose (struct:Pose2d);
 *   <li>the server's own clock each loop, /Telemetry/Harness/ServerTimeNanos (ntcore's clock, in ns), so a client can check its
 *       time sync against it;
 *   <li>at the end of each run, the follower's own account of it, /Telemetry/Harness/RunSummary: [run, loops,
 *       cross-track RMS (m), cross-track max (m), final position error (m), final heading error (rad), seconds],
 *       from the follower's values each loop and the true pose at the finish, so a client's recording of the
 *       run can be checked against it.
 * </ul>
 *
 * Usage (lib/build.gradle): {@code lib/gradlew -p lib nt4Server -Pnt4Port=5810 -Pnt4Seconds=60}, and -Pnt4Path=file.path.json to
 * drive that path instead of the S-curve, once a client has connected. Prints
 * "NT4 READY port=..." once listening, and exits after the given time. The editor's live test
 * (editor/app/test/nt4/*.live.ts) starts it and connects the TypeScript client.
 */
public final class Nt4TelemetryServer {
  private Nt4TelemetryServer() {}

  public static void main(String[] args) throws Exception {
    int port = args.length > 0 ? Integer.parseInt(args[0]) : 5810;
    double seconds = args.length > 1 ? Double.parseDouble(args[1]) : 60.0;

    SimDrive.enableRobot();
    NetworkTableInstance inst = NetworkTableInstance.create();
    File persist = File.createTempFile("nt4-harness", ".json");
    persist.deleteOnExit();
    inst.startServer(persist.getAbsolutePath(), "", "", port);
    // what RobotBase does on a robot: Telemetry goes to NetworkTables under /Telemetry
    TelemetryRegistry.registerBackend("", new NetworkTablesTelemetryBackend(inst, "/Telemetry"));

    // the robot code's side: a path file with events, loaded and bound as on a robot
    File dir = Files.createTempDirectory("nt4-paths").toFile();
    dir.deleteOnExit();
    File given = args.length > 2 && !args[2].isEmpty() ? new File(args[2]) : null;
    String path = given == null ? "SCurve" : given.getName().replace(".path.json", "");
    File file = new File(dir, path + ".path.json");
    file.deleteOnExit();
    if (given != null) {
      Files.copy(given.toPath(), file.toPath());
    } else {
      PathFile.write(FixturePaths.sCurve().withEvents(List.of(
            PathEvent.atMeters("intakeDown", 0.0), PathEvent.atWaypoint("spinUp", 1.5), PathEvent.atWaypoint("shoot", 3.0))),
          file.toPath());
    }

    TelemetryTable robot = Telemetry.getTable("Robot");
    TelemetryTable harness = Telemetry.getTable("Harness");
    Scheduler scheduler = Scheduler.createIndependentScheduler();
    Mechanism drivetrain = new Mechanism() {
      @Override
      public Scheduler getRegisteredScheduler() {
        return scheduler;
      }
    };

    SimDrive[] sim = {null};
    double[] clock = {0.0};
    Myelin myelin = EndToEndRun.withSuiteSettings(Myelin.load(dir, drivetrain, () -> sim[0].measuredPose(), p -> {},
            () -> sim[0].measuredVelocity(), v -> sim[0].command(v)))
        .withClock(() -> clock[0])
        .withAlliance(() -> true); // as drawn: for blue the path is turned, and this one would end where the robot starts
    for (String name : myelin.eventNames()) {
      myelin.on(name, Command.noRequirements(co -> {}).named(name));
    }

    System.out.println("NT4 READY port=" + port);
    System.out.flush();
    if (given != null) {
      // so the first run is seen from its start: wait for someone to watch, and for them to subscribe
      long giveUp = System.nanoTime() + (long) (seconds * 1e9);
      while (inst.getConnections().length == 0 && System.nanoTime() < giveUp) {
        Thread.sleep(50);
      }
      Thread.sleep(1000);
    }
    long start = System.nanoTime();
    long loop = 0;
    int run = 0;
    while ((System.nanoTime() - start) / 1e9 < seconds) {
      // one run of the path, in real time
      PathSample s0 = myelin.path(path).sample(0);
      SimDrive drive = new SimDrive(new Pose(s0.xMeters(), s0.yMeters(), s0.headingRadians()), new FieldSpeeds(0, 0, 0), run++);
      double runStart = (System.nanoTime() - start) / 1e9;
      sim[0] = drive;
      clock[0] = 0.0;
      PathCommand command = myelin.follow(path);
      PathFollower follower = command.follower();
      scheduler.schedule(command);
      double finishedAt = Double.NaN;
      double sumSq = 0.0;
      double maxCt = 0.0;
      int loops = 0;
      while ((System.nanoTime() - start) / 1e9 < seconds) {
        loop++;
        double now = (System.nanoTime() - start) / 1e9;
        clock[0] = now - runStart;
        drive.advanceTo(clock[0]);
        scheduler.run();
        Pose truth = drive.truePose();
        robot.log("Pose", new Pose2d(truth.xMeters(), truth.yMeters(), new Rotation2d(truth.headingRadians())), Pose2d.struct);
        if (Double.isNaN(finishedAt)) {
          double ct = follower.crossTrackMeters();
          sumSq += ct * ct;
          maxCt = Math.max(maxCt, Math.abs(ct));
          loops++;
        }
        // NetworkTablesJNI.now() is in nanoseconds in 2027; NT4 stamps values in microseconds on the wire
        harness.log("ServerTimeNanos", NetworkTablesJNI.now());
        harness.log("Loop", loop);
        inst.flush(); // send this loop's values now, not on NT's 100 ms cycle (as low-latency robot code does)
        if (Double.isNaN(finishedAt) && !scheduler.isScheduledOrRunning(command)) {
          finishedAt = now;
          Pose end = drive.truePose();
          Pose goal = follower.goal();
          harness.log("RunSummary", new double[] {run, loops, Math.sqrt(sumSq / Math.max(1, loops)), maxCt,
              Math.hypot(end.xMeters() - goal.xMeters(), end.yMeters() - goal.yMeters()),
              frc.team5712.path.core.Angles.wrap(goal.headingRadians() - end.headingRadians()), now - runStart});
        }
        if (!Double.isNaN(finishedAt) && now - finishedAt > 0.5) {
          break; // rest a moment on the goal, then run it again
        }
        long next = start + (long) (loop * Tolerances.LOOP_SECONDS * 1e9);
        long wait = next - System.nanoTime();
        if (wait > 0) {
          Thread.sleep(wait / 1_000_000, (int) (wait % 1_000_000));
        }
      }
    }
    inst.stopServer();
    inst.close();
    System.out.println("NT4 DONE loops=" + loop);
    System.exit(0);
  }
}
