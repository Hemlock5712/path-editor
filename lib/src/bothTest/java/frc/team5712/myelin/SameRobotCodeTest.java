package frc.team5712.myelin;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.PathFile;
import frc.team5712.path.tools.FixturePaths;
import java.io.File;
import java.io.IOException;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;

/**
 * One robot's code, built and run with Commands v3 (wpilibTest) and again with Commands v2 (v2Test). A method or option
 * that only one of the two {@code Myelin}s or {@code PathCommand}s has doesn't compile here once it is used, so use each
 * new one.
 */
class SameRobotCodeTest {
  private static final Pose2d START = new Pose2d(-4.0, -1.0, Rotation2d.ZERO);
  private static final Pose2d END = new Pose2d(4.0, 1.0, Rotation2d.ZERO);

  @Test
  void everyOptionOnADrawnPath(@TempDir File dir) throws IOException {
    PathFile.write(FixturePaths.sCurve(), dir.toPath().resolve("SCurve.path.json"));
    Bot bot = new Bot(START);
    Myelin myelin = bot.myelin(dir).withSettings(s -> s).withFootprint(() -> "bumpers").requireAllEventsBound()
        .allowUnboundEvents();
    PathCommand path = myelin.follow("SCurve")
        .withMovingGoal(Optional::empty)
        .finishWhen(() -> true)
        .withTolerance(0.03, Rotation2d.fromDegrees(2))
        .withFootprint(() -> "bumpers");
    bot.run(path, 10.0);
    assertTrue(path.follower().isFinished());
    assertEquals(0.0, bot.distanceTo(END), 0.03);
  }

  @Test
  void everyPlannedPath(@TempDir File dir) throws IOException {
    PathFile.write(FixturePaths.sCurve(), dir.toPath().resolve("SCurve.path.json"));
    Bot bot = new Bot(new Pose2d(-6.0, -2.0, Rotation2d.ZERO));
    Myelin myelin = bot.myelin(dir);
    PathCommand toPose = myelin.driveTo(START);
    bot.run(toPose, 10.0);
    assertNotNull(toPose.onTheFly());
    assertEquals(0.0, bot.distanceTo(START), 0.03);
    bot.run(myelin.driveToThenFollow("SCurve"), 15.0);
    assertEquals(0.0, bot.distanceTo(END), 0.03);
    bot.run(myelin.driveToMeasured(() -> START), 15.0);
    assertEquals(0.0, bot.distanceTo(START), 0.03);
  }
}
