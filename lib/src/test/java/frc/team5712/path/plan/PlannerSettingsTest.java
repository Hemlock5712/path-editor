package frc.team5712.path.plan;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.Footprint;
import frc.team5712.path.core.Json;
import frc.team5712.path.core.PathFile;
import frc.team5712.path.core.Pose;
import frc.team5712.path.core.RobotConfig;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** What the planner is set up from: field.json and robot.json. */
class PlannerSettingsTest {
  @Test
  void aFieldFileWithoutTheSchemaIsTurnedIntoThe2027Frame() {
    String body = "\"field\": {\"length_m\": 16.54, \"width_m\": 8.07},"
        + " \"obstacles\": [{\"name\": \"blue hub\", \"polygon\": [[-4, -1], [-3, -1], [-3, 1], [-4, 1]]}] }";
    // no schema: written when +X pointed towards red, so the blue hub goes half a turn, to x > 0
    FieldMap old = FieldMap.fromJson(PathFile.asMap(Json.parse("{ " + body), "f"));
    assertEquals(3.0, old.obstacles().get(0).x(0), 1e-12); // its lowest x
    assertEquals("blue hub", old.names().get(0));
    // schema 2 is already in the 2027 frame
    FieldMap now = FieldMap.fromJson(PathFile.asMap(Json.parse("{ \"schema\": 2, " + body), "f"));
    assertEquals(-4.0, now.obstacles().get(0).x(0), 1e-12);
  }

  @Test
  void fieldFileErrorsAreClear() {
    Map<String, Object> bad = PathFile.asMap(Json.parse("{\"field\": {\"length_m\": 16}}"), "f");
    try {
      FieldMap.fromJson(bad);
      throw new AssertionError("expected a failure");
    } catch (IllegalArgumentException e) {
      assertTrue(e.getMessage().contains("width_m"));
    }
  }

  @Test
  void bumpersComeFromTheRobotFile() {
    PlannerConfig c = PlannerConfig.fromRobotFile(
        PathFile.asMap(Json.parse("{\"massKg\": 55, \"bumperLengthMeters\": 0.9, \"bumperWidthMeters\": 0.8}"), "r"));
    assertEquals(Footprint.bumpers(0.9, 0.8), c.footprint());
    assertEquals(PlannerConfig.DEFAULT.marginMeters(), c.marginMeters(), 0.0);
    assertEquals(PlannerConfig.DEFAULT, PlannerConfig.fromRobotFile(Map.of()));
    // how hard on-the-fly paths drive is the robot file's to set: one limit for speeding up and slowing down
    PlannerConfig brisk = PlannerConfig.fromRobotFile(PathFile.asMap(Json.parse(
        "{\"onTheFlyMaxMetersPerSecond\": 4.5, \"onTheFlyMaxMetersPerSecondSquared\": 9.0}"), "r"));
    assertEquals(4.5, brisk.maxMetersPerSecond());
    assertEquals(9.0, brisk.maxMetersPerSecondSquared());
    PosePlanner gentle = new PosePlanner(new FieldMap(100, 100, List.of(), List.of()), RobotConfig.DEFAULT, PlannerConfig.DEFAULT);
    PosePlanner hard = new PosePlanner(new FieldMap(100, 100, List.of(), List.of()), RobotConfig.DEFAULT, brisk);
    Pose from = new Pose(0, 0, 0);
    Pose to = new Pose(3, 0, 0);
    FieldSpeeds still = new FieldSpeeds(0, 0, 0);
    double slow = gentle.plan(from, still, to).path().totalTimeSeconds();
    double fast = hard.plan(from, still, to).path().totalTimeSeconds();
    assertTrue(fast < 0.9 * slow, "3 m at 9 m/s² takes " + fast + " s, at 6 m/s² " + slow + " s");
  }

  @Test
  void footprintsComeFromTheRobotFile() {
    List<Footprint> fs = Footprint.fromRobotFile(PathFile.asMap(Json.parse(
        "{\"bumperLengthMeters\": 0.9, \"bumperWidthMeters\": 0.8, \"footprints\": ["
            + "{\"name\": \"intakeOut\", \"frontMeters\": 0.3, \"retractSeconds\": 0.4},"
            + "{\"name\": \"armUp\", \"backMeters\": 0.1, \"leftMeters\": 0.05}]}"), "r"));
    assertEquals(List.of(Footprint.bumpers(0.9, 0.8), new Footprint("intakeOut", 0.75, 0.45, 0.4, 0.4, 0.4),
        new Footprint("armUp", 0.45, 0.55, 0.45, 0.4, 0.0)), fs);
    assertEquals(List.of(Footprint.bumpers(0.85, 0.85)), Footprint.fromRobotFile(Map.of()));
    for (String bad : List.of("[{\"name\": \"bumpers\"}]", "[{\"name\": \"a\"}, {\"name\": \"a\"}]",
        "[{\"name\": \"a\", \"frontMeters\": -0.1}]", "[{\"frontMeters\": 0.1}]")) {
      assertThrows(IllegalArgumentException.class,
          () -> Footprint.fromRobotFile(PathFile.asMap(Json.parse("{\"footprints\": " + bad + "}"), "r")), bad);
    }
  }
}
