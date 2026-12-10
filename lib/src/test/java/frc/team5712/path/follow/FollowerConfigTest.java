package frc.team5712.path.follow;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.Json;
import frc.team5712.path.core.PathFile;
import frc.team5712.path.core.RobotConfig;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** The follower's settings come from one place: robot.json's "follower" section, which the editor reads too. */
class FollowerConfigTest {
  private static Map<String, Object> file(String json) {
    return PathFile.asMap(Json.parse(json), "robot.json");
  }

  @Test
  void aRobotFileWithNoSectionGivesTheDefaults() {
    assertEquals(FollowerConfig.defaults(RobotConfig.DEFAULT),
        FollowerConfig.fromRobotFile(RobotConfig.DEFAULT, file("{\"massKg\": 60}")));
  }

  @Test
  void theSectionSetsOnlyWhatItNames() {
    FollowerConfig d = FollowerConfig.defaults(RobotConfig.DEFAULT);
    FollowerConfig c = FollowerConfig.fromRobotFile(RobotConfig.DEFAULT,
        file("{\"follower\": {\"easeInPerSecond\": 8, \"settleSeconds\": 0.2, \"replanMeters\": 0.3}}"));
    assertEquals(8.0, c.easeInPerSecond());
    assertEquals(0.2, c.settleSeconds());
    assertEquals(0.3, c.replanMeters());
    assertEquals(d.latencySeconds(), c.latencySeconds());
    assertEquals(d.finishRadiusMeters(), c.finishRadiusMeters());
    assertEquals(d, c.toBuilder().easeInPerSecond(d.easeInPerSecond()).settleSeconds(d.settleSeconds())
        .replanMeters(d.replanMeters()).build(), "and toBuilder carries every field");
  }

  /** The hold at the goal: 1.5 cm and 0.75° unless robot.json's follower section says otherwise (radians, as named). */
  @Test
  void theHoldIsReadFromTheRobotFile() {
    FollowerConfig d = FollowerConfig.defaults(RobotConfig.DEFAULT);
    assertEquals(0.015, d.holdMeters());
    assertEquals(Math.toRadians(0.75), d.holdRadians());
    assertEquals(0.015, d.holdWidthMeters(), 1e-15, "at the default 2 cm / 1° tolerance the setting is used as is");
    assertEquals(Math.toRadians(0.75), d.holdWidthRadians(), 1e-15);
    FollowerConfig c = FollowerConfig.fromRobotFile(RobotConfig.DEFAULT,
        file("{\"follower\": {\"holdMeters\": 0.008, \"holdRadians\": 0.01}}"));
    assertEquals(0.008, c.holdMeters());
    assertEquals(0.01, c.holdRadians());
    assertEquals(d, c.toBuilder().holdMeters(d.holdMeters()).holdRadians(d.holdRadians()).build());
  }

  /** The numbers that used to be constants in the follower and the on-the-fly planner keep their values. */
  @Test
  void theNewSettingsStartWhereTheConstantsWere() {
    FollowerConfig d = FollowerConfig.defaults(RobotConfig.DEFAULT);
    assertEquals(0.05, d.settledMetersPerSecond());
    assertEquals(0.1, d.settleSeconds());
    assertEquals(0.3, d.finishRadiusMeters());
    assertEquals(0.02, d.goalMoveMeters());
    assertEquals(Math.toRadians(2.0), d.goalMoveRadians());
    assertEquals(0.20, d.replanMeters());
    assertEquals(0.5, d.replanCooldownSeconds());
    assertEquals(0.10, d.goalReplanMeters());
    assertEquals(0.2, d.goalReplanCooldownSeconds());
  }

  @Test
  void aMistypedSettingIsAnErrorNotIgnored() {
    IllegalArgumentException e = assertThrows(IllegalArgumentException.class,
        () -> FollowerConfig.fromRobotFile(RobotConfig.DEFAULT, file("{\"follower\": {\"easeIn\": 8}}")));
    assertTrue(e.getMessage().contains("easeIn"), e.getMessage());
    assertThrows(IllegalArgumentException.class,
        () -> FollowerConfig.fromRobotFile(RobotConfig.DEFAULT, file("{\"follower\": {\"easeInPerSecond\": \"8\"}}")));
  }
}
