package frc.team5712.myelin;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.PathFile;
import frc.team5712.path.core.PathSpec;
import frc.team5712.path.core.Waypoint;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.wpilib.backend.NetworkTablesTelemetryBackend;
import org.wpilib.driverstation.RobotState;
import org.wpilib.hardware.hal.HAL;
import org.wpilib.hardware.hal.RobotMode;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.networktables.NetworkTableInstance;
import org.wpilib.opmode.OpMode;
import org.wpilib.simulation.DriverStationSim;
import org.wpilib.telemetry.TelemetryRegistry;

/** Where paths and autos start, the autos' own OpModes, and the warm-up. On Commands v3 and v2. */
class StartsTest {
  private static final Pose2d ELSEWHERE = new Pose2d(1.0, 1.0, Rotation2d.ZERO);

  @TempDir File dir;
  private final Bot bot = new Bot(ELSEWHERE);

  @BeforeEach
  void files() throws IOException {
    PathFile.write(PathSpec.of(List.of(Waypoint.at(-2, 0.5, 0), Waypoint.at(0, 0.5, 0))).withLimits(3, 5),
        dir.toPath().resolve("Out.path.json"));
    auto("Drive", "{\"command\": \"shoot\"}, {\"path\": \"Out\"}");
    auto("Stay", "{\"command\": \"shoot\"}");
  }

  private void auto(String name, String steps) throws IOException {
    Files.writeString(dir.toPath().resolve(name + ".auto.json"), "{\"schema\": 1, \"steps\": [" + steps + "]}");
  }

  private static void near(double x, double y, double degrees, Pose2d pose) {
    assertEquals(x, pose.getX(), 1e-9);
    assertEquals(y, pose.getY(), 1e-9);
    assertEquals(0.0, pose.getRotation().minus(Rotation2d.fromDegrees(degrees)).getRadians(), 1e-9);
  }

  @Test
  void theStartPoseIsTheFirstPathsOnTheAllianceNow() {
    Myelin myelin = bot.myelinWithField(dir);
    near(-2, 0.5, 0, myelin.pathStartPose("Out"));
    near(-2, 0.5, 0, myelin.autoStartPose("Drive"));
    near(-2, 0.5, 0, myelin.startPose((AutoId) () -> "Drive"));
    near(-2, 0.5, 0, myelin.startPose((PathId) () -> "Out"));
    bot.red = false;
    near(2, -0.5, 180, myelin.autoStartPose("Drive"));
    assertThrows(IllegalStateException.class, () -> myelin.autoStartPose("Stay"), "it has no path");
  }

  @Test
  void everyAutoIsAnOpMode() {
    Map<String, Supplier<OpMode>> list = new LinkedHashMap<>();
    Myelin myelin = bot.myelinWithField(dir).on("shoot", Bot.takes("shoot", 3));
    myelin.addAutos(list::put);
    assertEquals(List.of("Drive", "Stay"), List.copyOf(list.keySet()));
    assertEquals(List.of(), bot.resets, "nothing happens until one starts");

    OpMode drive = list.get("Drive").get();
    bot.red = false; // the alliance is only known by the time it starts
    drive.start();
    bot.run(Bot.takes("wait", 200), 10.0);
    near(2, -0.5, 180, bot.resets.getFirst());
    near(0, -0.5, 180, new Pose2d(Math.round(bot.pose.getX() * 20) / 20.0, Math.round(bot.pose.getY() * 20) / 20.0,
        Rotation2d.fromDegrees(Math.round(bot.pose.getRotation().getDegrees()))));
    drive.end();

    // run again, and ended part way: the robot is told to stop
    drive.start();
    bot.run(Bot.takes("wait", 30), 10.0);
    assertTrue(Math.abs(bot.command.vx) > 0.5, "driving");
    drive.end();
    bot.run(Bot.takes("wait", 3), 10.0);
    assertEquals(0.0, bot.command.vx);

    bot.resets.clear();
    list.get("Stay").get().start();
    bot.run(Bot.takes("wait", 10), 10.0);
    assertEquals(List.of(), bot.resets, "an auto with no path leaves the pose alone");
  }

  /** As in a robot's constructor: WPILib sent its list before the autos were added. */
  @Test
  void theDriverStationGetsTheAutos() {
    HAL.initialize();
    RobotState.clearOpModes();
    try {
      Myelin myelin = bot.myelinWithField(dir).on("shoot", Bot.takes("shoot", 3));
      myelin.addAutos((name, auto) -> RobotState.addOpMode(RobotMode.AUTONOMOUS, name));
      assertEquals(Set.of("Drive", "Stay"),
          Arrays.stream(DriverStationSim.getOpModeOptions()).map(o -> o.name).collect(Collectors.toSet()));
    } finally {
      RobotState.clearOpModes();
    }
  }

  /** The reset is the auto command's own, so it is there however the auto is started. */
  @Test
  void anAutoSetsThePoseUnlessItsFileSaysNot() throws IOException {
    String steps = "{\"schema\": 1, \"resetPose\": %s, \"steps\": [{\"path\": \"Out\"}]}";
    Files.writeString(dir.toPath().resolve("Resets.auto.json"), steps.formatted("true"));
    Files.writeString(dir.toPath().resolve("Keeps.auto.json"), steps.formatted("false"));
    Myelin myelin = bot.myelinWithField(dir).on("shoot", Bot.takes("shoot", 3));
    var resets = myelin.auto("Resets");
    bot.red = false; // the alliance is only known by the time it starts
    for (int again = 0; again < 2; again++) {
      bot.resets.clear();
      bot.pose = ELSEWHERE;
      bot.run(resets, 10.0);
      assertEquals(1, bot.resets.size());
      near(2, -0.5, 180, bot.resets.getFirst());
      assertEquals(0.0, bot.pose.getX(), 0.05, "it drove the path from there");
    }

    bot.resets.clear();
    bot.pose = new Pose2d(2.1, -0.5, Rotation2d.k180deg);
    bot.run(myelin.auto("Keeps"), 10.0);
    bot.run(myelin.auto("Stay"), 10.0); // no path in it
    assertEquals(List.of(), bot.resets);
    assertEquals(0.0, bot.pose.getX(), 0.05);

    Files.writeString(dir.toPath().resolve("Keeps.auto.json"), steps.formatted("\"no\""));
    assertThrows(IllegalStateException.class, () -> bot.myelinWithField(dir));
  }

  /** With the pose left alone, the auto drives from where the robot is: it doesn't creep to the path's start. */
  @Test
  void anAutoStartsFromWhereTheRobotIs() throws IOException {
    Files.writeString(dir.toPath().resolve("Keeps.auto.json"),
        "{\"schema\": 1, \"resetPose\": false, \"steps\": [{\"path\": \"Out\"}, {\"path\": \"On\"}]}");
    // the second path starts half a metre past the end of the first, so the robot is behind it too
    PathFile.write(PathSpec.of(List.of(Waypoint.at(0.5, 0.5, 0), Waypoint.at(2.5, 0.5, 0))).withLimits(3, 5),
        dir.toPath().resolve("On.path.json"));
    for (boolean red : new boolean[] {true, false}) {
      Bot robot = new Bot(red ? new Pose2d(-2.8, 0.3, Rotation2d.ZERO) : new Pose2d(2.8, -0.3, Rotation2d.k180deg));
      robot.red = red;
      double took = robot.run(robot.myelinWithField(dir).auto("Keeps"), 20.0);
      assertEquals(red ? 2.5 : -2.5, robot.pose.getX(), 0.03);
      assertTrue(took < 4.5, "took " + took + " s");
    }
  }

  @Test
  void anAutoWithAnUnboundCommandFailsWhenTheyAreAdded() {
    assertThrows(IllegalStateException.class, () -> bot.myelinWithField(dir).addAutos((n, a) -> {}));
  }

  /** The pretend drives work, and only the pretend robot hears of them. */
  @Test
  void theWarmUpTouchesNothing() {
    NetworkTableInstance tables = NetworkTableInstance.create();
    TelemetryRegistry.registerBackend("", new NetworkTablesTelemetryBackend(tables, "/Telemetry"));
    try {
      List<Object> sent = new ArrayList<>();
      Myelin.load(dir, bot.drive, () -> {
        throw new AssertionError("the real robot's pose was read");
      }, p -> {
        throw new AssertionError("the real robot's pose was set");
      }, () -> {
        throw new AssertionError("the real robot's velocity was read");
      }, sent::add).allowUnboundEvents(); // (v2's scheduler is shared with the next test)
      assertEquals(List.of(), sent);
      assertEquals(0, tables.getTopics().length, "nothing was logged");
    } finally {
      TelemetryRegistry.reset();
      tables.close();
    }
    // load() reports a failure and carries on: here it would be thrown
    new WarmUp().drive(PathLibrary.loadAll(dir),
        (library, pose, velocity, output) -> new Myelin(library, bot.drive, pose, p -> {}, velocity, output));
  }
}
