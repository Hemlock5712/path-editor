package frc.team5712.myelin;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.Path;
import frc.team5712.path.core.PathEvent;
import frc.team5712.path.core.PathFile;
import frc.team5712.path.core.PathSpec;
import frc.team5712.path.core.Waypoint;
import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInfo;
import org.junit.jupiter.api.io.TempDir;
import org.wpilib.backend.NetworkTablesTelemetryBackend;
import org.wpilib.datalog.DataLogReader;
import org.wpilib.datalog.DataLogRecord;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.networktables.NetworkTableInstance;
import org.wpilib.system.DataLogManager;
import org.wpilib.telemetry.TelemetryRegistry;
import org.wpilib.util.struct.Struct;

/** What a match log made by WPILib's DataLogManager, with nothing set, holds of a run. On Commands v3 and v2. */
class MatchLogTest {
  private static final Pose2d START = new Pose2d(-2.0, 0.0, Rotation2d.ZERO);
  private static final String OUT = "NT:/Telemetry/Path/Out/";
  private static final String SHARED = "NT:/Telemetry/PathFollower/";

  /** One value in the log, and when it was logged (the log's own clock). */
  private record Logged(long time, String type, DataLogRecord value) {
    <T> List<T> structs(Struct<T> struct) {
      ByteBuffer bytes = ByteBuffer.wrap(value.getRaw()).order(ByteOrder.LITTLE_ENDIAN);
      List<T> all = new ArrayList<>();
      while (bytes.hasRemaining()) {
        all.add(struct.unpack(bytes));
      }
      return all;
    }
  }

  @TempDir File dir;
  /** One for all the tests: DataLogManager keeps the first folder it is given. */
  @TempDir static File logs;
  private File file;
  private final Map<String, List<Logged>> log = new HashMap<>();

  @BeforeEach
  void startLog(TestInfo test) {
    // what RobotBase does on a robot
    TelemetryRegistry.registerBackend("", new NetworkTablesTelemetryBackend(NetworkTableInstance.getDefault(), "/Telemetry"));
    file = new File(logs, test.getTestMethod().orElseThrow().getName() + ".wpilog");
    DataLogManager.start(logs.getAbsolutePath(), file.getName());
  }

  @AfterEach
  void reset() {
    DataLogManager.stop();
    TelemetryRegistry.reset();
  }

  /** Ends the log and reads it back into {@link #log}. It is written in the background, so this waits for its last line. */
  private void readLog() throws IOException, InterruptedException {
    DataLogManager.log(file.getName());
    DataLogManager.getLog().flush();
    for (int tries = 0; tries < 100; tries++) {
      Thread.sleep(50);
      if (file.isFile() && read() && log.containsKey("messages") && last("messages").value.getString().equals(file.getName())) {
        return;
      }
    }
    throw new IllegalStateException("the log was never finished: " + log.keySet());
  }

  private boolean read() throws IOException {
    log.clear();
    DataLogReader reader = new DataLogReader(ByteBuffer.wrap(Files.readAllBytes(file.toPath())));
    Map<Integer, DataLogRecord.StartRecordData> entries = new HashMap<>();
    for (DataLogRecord r : reader) {
      if (r.isStart()) {
        entries.put(r.getStartData().entry, r.getStartData());
      } else if (!r.isControl()) {
        var entry = entries.get(r.getEntry());
        log.computeIfAbsent(entry.name, k -> new ArrayList<>()).add(new Logged(r.getTimestamp(), entry.type, r));
      }
    }
    return reader.isValid();
  }

  private Logged last(String name) {
    assertTrue(log.containsKey(name), () -> name + " isn't in the log, which has " + log.keySet());
    return log.get(name).getLast();
  }

  private List<String> strings(String name) {
    return log.get(name).stream().map(l -> l.value.getString()).toList();
  }

  private List<Long> integers(String name) {
    return log.get(name).stream().map(l -> l.value.getInteger()).toList();
  }

  private void path(String name, double from, double to) throws IOException {
    double way = to > from ? 0.0 : Math.PI;
    PathFile.write(PathSpec.of(List.of(Waypoint.at(from, 0, way), Waypoint.at(to, 0, way))).withLimits(3, 5)
        .withEvents(List.of(PathEvent.atMeters("intake", 1.0))), dir.toPath().resolve(name + ".path.json"));
  }

  private void auto(String name, String steps) throws IOException {
    Files.writeString(dir.toPath().resolve(name + ".auto.json"), "{\"schema\": 1, \"steps\": [" + steps + "]}");
  }

  @Test
  void aWholeAuto() throws IOException, InterruptedException {
    path("Out", -2, 0);
    path("Back", 0, -2);
    Files.writeString(dir.toPath().resolve("robot.json"), "{ \"massKg\": 55 }");
    auto("Cycle", "{\"command\": \"shoot\"}, {\"path\": \"Out\"}, {\"path\": \"Back\"}, {\"command\": \"shoot\"}");
    Bot bot = new Bot(START);
    Myelin myelin = bot.myelinWithField(dir).on("shoot", Bot.takes("shoot", 25)).on("intake", Bot.takes("intake", 3));
    int[] loops = {0};
    bot.run(myelin.auto("Cycle"), 20.0, () -> loops[0]++);
    readLog();

    // the plan: every 5 cm and the end, for red, as the path was built
    Path out = myelin.path("Out");
    Logged planned = last(OUT + "Plan");
    assertEquals("struct:MyelinPlanSample[]", planned.type);
    List<PlanSample> plan = planned.structs(PlanSample.struct);
    assertEquals(41, plan.size());
    assertEquals(new PlanSample(0.0, START, 0.0, 0.0), plan.getFirst());
    assertEquals(out.totalTimeSeconds(), plan.getLast().time(), 1e-12);
    assertEquals(0.0, plan.getLast().pose().getX(), 1e-9);
    assertEquals(out.sample(1.0).metersPerSecond(), plan.get(20).speed(), 1e-12);
    assertEquals("struct:Pose2d[]", last(OUT + "PlanPoses").type);
    assertEquals(plan.stream().map(PlanSample::pose).toList(), last(OUT + "PlanPoses").structs(Pose2d.struct));
    assertEquals("double distance;Pose2d pose;double time;double speed",
        new String(last("NT:/.schema/struct:MyelinPlanSample").value.getRaw()), "any reader can take it apart");
    assertArrayEquals(new String[] {"intake"}, last(OUT + "PlanEvents").value.getStringArray());

    // which files drove
    assertEquals(FileHash.of(Files.readString(dir.toPath().resolve("Out.path.json"))), last(OUT + "PathHash").value.getString());
    assertEquals(FileHash.of("{ \"massKg\": 55 }"), last(OUT + "RobotHash").value.getString());
    assertNull(log.get(OUT + "FieldHash"));

    // every loop of the path, and only the start's things once
    int logged = log.get(OUT + "Elapsed").size() + log.get("NT:/Telemetry/Path/Back/Elapsed").size();
    assertTrue(logged > loops[0] - 60 && logged < loops[0], logged + " loops of paths, in " + loops[0]);
    assertEquals(0.0, last(OUT + "Reference").structs(Pose2d.struct).getFirst().getX(), 1e-9, "a value is logged when it changes");
    assertEquals(1, log.get(OUT + "Plan").size());
    assertEquals("FINISHED", last(OUT + "Phase").value.getString());

    assertEquals(2, log.get(SHARED + "Runs").size(), "one for each path");

    // the auto, step by step
    assertEquals(List.of("Cycle", ""), strings(SHARED + "Auto"));
    assertArrayEquals(new String[] {"command: shoot", "path: Out", "path: Back", "command: shoot"},
        last(SHARED + "AutoSteps").value.getStringArray());
    assertEquals(List.of("command: shoot", "", "path: Out", "", "path: Back", "", "command: shoot", ""), strings(SHARED + "AutoStep"));
    assertEquals(List.of(1L, 2L, 3L, 4L), integers(SHARED + "AutoStepsStarted"));
    assertEquals(List.of(0L, 1L, 2L, 3L, 4L), integers(SHARED + "AutoStepsEnded"));
    for (int i = 0; i < 4; i++) {
      long started = log.get(SHARED + "AutoStepsStarted").get(i).time;
      long ended = log.get(SHARED + "AutoStepsEnded").get(i + 1).time;
      assertTrue(ended > started, "step " + i);
    }
  }

  /** A step cut short is started and never ended, and the auto isn't left running in the log. */
  @Test
  void anAutoCutShort() throws IOException, InterruptedException {
    path("Out", -2, 0);
    auto("Go", "{\"command\": \"shoot\"}, {\"path\": \"Out\"}");
    Bot bot = new Bot(START);
    Myelin myelin = bot.myelin(dir).on("shoot", Bot.takes("shoot", 5));
    var auto = myelin.auto("Go");
    bot.run(auto, 20.0, () -> {
      if (bot.pose.getX() > -1.0) {
        bot.cancel(auto);
      }
    });
    readLog();
    assertEquals(List.of("Go", ""), strings(SHARED + "Auto"));
    assertEquals(2, last(SHARED + "AutoStepsStarted").value.getInteger());
    assertEquals(1, last(SHARED + "AutoStepsEnded").value.getInteger());
    assertEquals("", last(SHARED + "AutoStep").value.getString());
    assertEquals("", last(SHARED + "Active").value.getString());
  }

  /** A path planned on the fly has no file: the log has the field it planned round, and the route. */
  @Test
  void aPathPlannedOnTheFly() throws IOException, InterruptedException {
    String field = "{ \"schema\": 2, \"field\": { \"length_m\": 16.54, \"width_m\": 8.07 }, \"obstacles\": [] }";
    Files.writeString(dir.toPath().resolve("field.json"), field);
    Bot bot = new Bot(START);
    bot.run(bot.myelinWithField(dir).driveTo(new Pose2d(0.0, 1.0, Rotation2d.ZERO)), 10.0);
    readLog();
    String planned = "NT:/Telemetry/Path/Pathfind/";
    assertEquals(FileHash.of(field), last(planned + "FieldHash").value.getString());
    assertEquals("", last(planned + "RobotHash").value.getString(), "no robot.json: the defaults");
    assertNull(log.get(planned + "PathHash"));
    List<PlanSample> route = last(planned + "Plan").structs(PlanSample.struct);
    assertEquals(0.0, route.getLast().pose().getTranslation().getDistance(new Pose2d(0.0, 1.0, Rotation2d.ZERO).getTranslation()), 1e-6);
  }
}
