package frc.team5712.myelin;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.PathEvent;
import frc.team5712.path.core.PathFile;
import frc.team5712.path.tools.FixturePaths;
import java.io.File;
import java.io.IOException;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.kinematics.ChassisVelocities;

/** A loaded library checks in the scheduler's first loop that every event has a command. On Commands v3 and v2. */
class EventCheckTest {
  @TempDir File dir;
  private final Bot bot = new Bot(new Pose2d());

  @BeforeEach
  void aPathWithTwoEventsOnADisabledRobot() throws IOException {
    PathFile.write(FixturePaths.sCurve().withEvents(List.of(
        PathEvent.atMeters("intakeDown", 2.0), PathEvent.atMeters("shoot", 5.0))), dir.toPath().resolve("SCurve.path.json"));
    Bot.setEnabled(false); // as it is when its code starts
  }

  @AfterEach
  void enable() {
    Bot.setEnabled(true);
  }

  private Myelin load() {
    return Myelin.load(dir, bot.drive, () -> new Pose2d(), p -> {}, () -> new ChassisVelocities(), v -> {});
  }

  @Test
  void aForgottenEventStopsTheFirstLoop() {
    load().on("shoot", Bot.takes("shoot", 1));
    IllegalStateException e = assertThrows(IllegalStateException.class, bot.scheduler::run);
    assertTrue(e.getMessage().contains("no command bound: intakeDown (") && e.getMessage().contains("allowUnboundEvents"),
        e.getMessage());
    assertDoesNotThrow(bot.scheduler::run, "only the first loop checks");
  }

  @Test
  void eventsMayBeBoundAnyTimeBeforeTheFirstLoop() {
    Myelin myelin = load();
    myelin.follow("SCurve");
    myelin.on("shoot", Bot.takes("shoot", 1)).on("intakeDown", Bot.takes("intakeDown", 1));
    assertDoesNotThrow(bot.scheduler::run);
  }

  @Test
  void theCheckCanBeTurnedOff() {
    load().allowUnboundEvents();
    assertDoesNotThrow(bot.scheduler::run);
  }
}
