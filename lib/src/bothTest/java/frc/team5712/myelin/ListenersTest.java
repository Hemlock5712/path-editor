package frc.team5712.myelin;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.PathEvent;
import frc.team5712.path.core.PathFile;
import frc.team5712.path.core.PathSpec;
import frc.team5712.path.core.Waypoint;
import frc.team5712.path.follow.PathFollower;
import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;

/** What robot code that logs its own way is told of a run. On Commands v3 and v2. */
class ListenersTest {
  private static final Pose2d START = new Pose2d(-2.0, 0.0, Rotation2d.ZERO);

  @TempDir File dir;
  private final List<PathStatus> loops = new ArrayList<>();
  private final List<PathPlan> plans = new ArrayList<>();
  private final List<AutoStatus> steps = new ArrayList<>();

  private void path(String name, double from, double to) throws IOException {
    double way = to > from ? 0.0 : Math.PI;
    PathFile.write(PathSpec.of(List.of(Waypoint.at(from, 0, way), Waypoint.at(to, 0, way))).withLimits(3, 5)
        .withEvents(List.of(PathEvent.atMeters("intake", 1.0), PathEvent.atMeters("intake", 2.0))),
        dir.toPath().resolve(name + ".path.json"));
  }

  private Myelin listening(Bot bot) {
    return bot.myelinWithField(dir).withStatusListener(loops::add).withPlanListener(plans::add).withAutoListener(steps::add);
  }

  @Test
  void aWholeAuto() throws IOException {
    path("Out", -2, 0);
    path("Back", 0, -2);
    Files.writeString(dir.toPath().resolve("robot.json"), "{ \"massKg\": 55 }");
    Files.writeString(dir.toPath().resolve("Cycle.auto.json"),
        "{\"schema\": 1, \"steps\": [{\"path\": \"Out\"}, {\"path\": \"Back\"}, {\"command\": \"shoot\"}]}");
    Bot bot = new Bot(START);
    Myelin myelin = listening(bot).on("shoot", Bot.takes("shoot", 5)).on("intake", Bot.takes("intake", 3));
    bot.run(myelin.auto("Cycle"), 20.0);

    assertEquals(List.of("Out", "", "Back", ""), plans.stream().map(PathPlan::name).toList());
    PathPlan out = plans.getFirst();
    assertEquals(41, out.samples().length);
    assertEquals(new PlanSample(0.0, START, 0.0, 0.0), out.samples()[0]);
    assertEquals(out.samples()[20].pose(), out.poses()[20]);
    assertArrayEquals(new String[] {"intake", "intake"}, out.events());
    assertArrayEquals(new double[] {1.0, 2.0}, out.eventMeters(), 1e-9);
    assertArrayEquals(new String[] {"Out.path.json " + FileHash.of(Files.readString(dir.toPath().resolve("Out.path.json"))),
        "robot.json " + FileHash.of("{ \"massKg\": 55 }")}, out.files());
    assertEquals("", out.failure());
    assertEquals(0, plans.get(1).samples().length, "nothing is left on the field when it ends");

    // the loops: two runs, each to its end, with its events counted by the loop they fire in
    assertEquals(2, loops.stream().map(PathStatus::run).distinct().count());
    int first = loops.getFirst().run();
    List<PathStatus> run = loops.stream().filter(s -> s.run() == first).toList();
    assertEquals(0, run.getFirst().eventsFired());
    assertEquals(2, run.getLast().eventsFired());
    assertEquals(PathFollower.Phase.FINISHED, run.getLast().phase());
    assertEquals(1, loops.stream().filter(s -> s.run() == first + 1).findFirst().orElseThrow().run() - first);

    assertEquals(List.of("path: Out", "", "path: Back", "", "command: shoot", ""), steps.stream().map(AutoStatus::step).toList());
    assertEquals(List.of(0, 1, 1, 2, 2, 3), steps.stream().map(AutoStatus::ended).toList());
    assertEquals(List.of(1, 1, 2, 2, 3, 3), steps.stream().map(AutoStatus::started).toList());
    assertEquals("Cycle", steps.get(4).name());
    assertEquals("", steps.getLast().name());
    assertArrayEquals(new String[] {"path: Out", "path: Back", "command: shoot"}, steps.getLast().steps());
  }

  /** The step that was running never ends, and nothing is left running. */
  @Test
  void anAutoCutShort() throws IOException {
    path("Out", -2, 0);
    Files.writeString(dir.toPath().resolve("Go.auto.json"), "{\"schema\": 1, \"steps\": [{\"path\": \"Out\"}]}");
    Bot bot = new Bot(START);
    var auto = listening(bot).on("intake", Bot.takes("intake", 3)).auto("Go");
    bot.run(auto, 20.0, () -> {
      if (bot.pose.getX() > -0.5) {
        bot.cancel(auto);
      }
    });
    AutoStatus last = steps.getLast();
    assertEquals("", last.name());
    assertEquals(1, last.started());
    assertEquals(0, last.ended());
    assertEquals("", plans.getLast().name());
  }

  @Test
  void aPathPlannedOnTheFly() throws IOException {
    String field = "{ \"schema\": 2, \"field\": { \"length_m\": 16.54, \"width_m\": 8.07 }, \"obstacles\": [] }";
    Files.writeString(dir.toPath().resolve("field.json"), field);
    Bot bot = new Bot(START);
    Myelin myelin = listening(bot);
    bot.run(myelin.driveTo(new Pose2d(0.0, 1.0, Rotation2d.ZERO)), 10.0);
    assertEquals(List.of("Pathfind", ""), plans.stream().map(PathPlan::name).toList());
    assertArrayEquals(new String[] {"field.json " + FileHash.of(field)}, plans.getFirst().files());
    assertTrue(plans.getFirst().minClearanceMeters() > 0.5);

    // a goal that is no place at all: the reason is still there when the command has ended
    plans.clear();
    bot.run(myelin.driveTo(new Pose2d(Double.NaN, 1.0, Rotation2d.ZERO)), 1.0);
    assertEquals(0, plans.getLast().samples().length);
    assertTrue(!plans.getLast().failure().isEmpty(), "why it didn't go");
  }

  @Test
  void theStatusPacksToWhatItsSchemaSays() throws IOException {
    path("Out", -2, 0);
    Bot bot = new Bot(START);
    bot.run(listening(bot).on("intake", Bot.takes("intake", 3)).follow("Out"), 20.0);
    ByteBuffer bytes = ByteBuffer.allocate(PathStatus.struct.getSize());
    PathStatus status = loops.get(loops.size() / 2);
    PathStatus.struct.pack(bytes, status);
    assertEquals(0, bytes.remaining());
    assertEquals(status, PathStatus.struct.unpack(bytes.flip()));
  }
}
