package frc.team5712.myelin;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.File;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.math.geometry.Transform2d;
import org.wpilib.math.geometry.Translation2d;

/**
 * Driving to a pose with the library's commands, as robot code that used Precision-Drive's DriveToPose and
 * DriveToTag would: a library with no paths and no field file (an empty field), {@code driveTo} and
 * {@code driveToMeasured}, a tolerance, a finish gate and a tag goal.
 */
class DriveToPoseTest {
  /** From across the field, from a few centimetres off, and from on the goal already: it arrives and finishes. */
  @Test
  void drivesToAPoseFromAnywhere(@TempDir File dir) {
    Pose2d goal = new Pose2d(2.0, 1.0, new Rotation2d(Math.PI / 2));
    Pose2d[] starts = {
      new Pose2d(-1.0, -0.5, new Rotation2d(0.0)),
      new Pose2d(2.04, 1.03, new Rotation2d(Math.toRadians(84))),
      new Pose2d(1.7, 1.0, new Rotation2d(Math.PI / 2)),
      goal,
    };
    for (Pose2d start : starts) {
      Bot bot = new Bot(start);
      PathCommand cmd = bot.myelin(dir).driveTo(goal);
      double seconds = bot.run(cmd, 8.0);
      assertFalse(bot.running(cmd), "finished from " + start + " (" + seconds + " s)");
      assertEquals(0.0, bot.distanceTo(goal), 0.02, "on the goal from " + start);
      assertEquals(90.0, bot.pose.getRotation().getDegrees(), 1.0, "facing the goal's way from " + start);
      assertEquals(0.0, Math.hypot(bot.command.vx, bot.command.vy), 0.0, "and told to stop");
    }
  }

  /** A pose written for red is turned for blue; a measured one is used as it is. */
  @Test
  void aWrittenGoalIsTurnedForBlueAndAMeasuredOneIsNot(@TempDir File dir) {
    Pose2d goal = new Pose2d(2.0, 1.0, new Rotation2d(0.0));
    Bot written = new Bot(new Pose2d(0.0, 0.0, new Rotation2d(0.0)));
    written.red = false;
    written.run(written.myelin(dir).driveTo(goal), 8.0);
    assertEquals(0.0, written.distanceTo(new Pose2d(-2.0, -1.0, Rotation2d.k180deg)), 0.02);
    assertEquals(180.0, Math.abs(written.pose.getRotation().getDegrees()), 1.0);

    Bot measured = new Bot(new Pose2d(0.0, 0.0, new Rotation2d(0.0)));
    measured.red = false;
    measured.run(measured.myelin(dir).driveToMeasured(() -> goal), 8.0);
    assertEquals(0.0, measured.distanceTo(goal), 0.02);
  }

  /**
   * A robot that sticks: creeping in at less than half a metre a second it doesn't move, so it stops a few
   * centimetres short. The usual 2 cm tolerance never finishes on it; a tolerance it can meet does.
   */
  @Test
  void theToleranceIsWhatFinishedMeans(@TempDir File dir) {
    Pose2d start = new Pose2d(0.0, 0.0, new Rotation2d(0.0));
    Pose2d goal = new Pose2d(2.0, 0.5, new Rotation2d(0.0));
    Bot exact = new Bot(start);
    exact.sticksNear = goal;
    PathCommand tight = exact.myelin(dir).driveTo(goal);
    exact.run(tight, 6.0);
    assertTrue(exact.running(tight), "2 cm is never reached: " + exact.distanceTo(goal));
    Bot rough = new Bot(start);
    rough.sticksNear = goal;
    PathCommand loose = rough.myelin(dir).driveTo(goal).withTolerance(0.10, Rotation2d.fromDegrees(5));
    double seconds = rough.run(loose, 6.0);
    assertFalse(rough.running(loose), "10 cm is: finished in " + seconds + " s, " + rough.distanceTo(goal) + " m off");
    assertEquals(0.0, rough.distanceTo(goal), 0.10);
  }

  /** The follower's settings are set once, on the library, and every command built after uses them. */
  @Test
  void settingsApplyToTheCommandsBuiltAfter(@TempDir File dir) {
    Pose2d start = new Pose2d(0.0, 0.0, new Rotation2d(0.0));
    Pose2d goal = new Pose2d(2.0, 0.5, new Rotation2d(0.0));
    Bot rough = new Bot(start);
    rough.sticksNear = goal;
    Myelin myelin = rough.myelin(dir).withSettings(s -> s.positionToleranceMeters(0.10).easeInPerSecond(8.0));
    assertEquals(8.0, myelin.settings().easeInPerSecond(), 0.0);
    PathCommand loose = myelin.driveTo(goal);
    rough.run(loose, 6.0);
    assertFalse(rough.running(loose), "finished on the library's 10 cm");
  }

  /** The gate holds the finish: the robot arrives, holds the goal, and the command ends once the gate opens. */
  @Test
  void theFinishWaitsForItsGate(@TempDir File dir) {
    Pose2d goal = new Pose2d(1.5, 0.0, new Rotation2d(0.0));
    Bot bot = new Bot(new Pose2d(0.0, 0.0, new Rotation2d(0.0)));
    boolean[] ready = {false};
    PathCommand cmd = bot.myelin(dir).driveTo(goal).finishWhen(() -> ready[0]);
    bot.run(cmd, 4.0);
    assertTrue(bot.running(cmd), "still running after 4 s: the gate is shut");
    assertEquals(0.0, bot.distanceTo(goal), 0.02, "but holding the goal");
    ready[0] = true;
    bot.carryOn(cmd, 0.2, () -> {});
    assertFalse(bot.running(cmd), "finished once the gate opened");
  }

  /**
   * DriveToTag with the library: set off for the field map's spot, then finish on the spot measured from the
   * tag, which is not where the map says. The command can't finish before the tag has been seen.
   */
  @Test
  void drivesToTheSpotMeasuredFromTheTag(@TempDir File dir) {
    Pose2d mapTag = new Pose2d(3.0, 0.0, Rotation2d.k180deg);
    Pose2d realTag = new Pose2d(3.06, 0.09, new Rotation2d(Math.toRadians(177))); // the element was put down off
    Transform2d tagToGoal = new Transform2d(new Translation2d(0.5, 0.0), Rotation2d.k180deg);
    Pose2d mapGoal = mapTag.transformBy(tagToGoal);
    Pose2d realGoal = realTag.transformBy(tagToGoal);
    Bot bot = new Bot(new Pose2d(0.0, 0.4, new Rotation2d(0.0)));
    // The robot's own tag filter, stood in for here: the average of the sightings, locked after three.
    double[] sum = new double[2];
    int[] sightings = {0};
    PathCommand cmd = bot.myelin(dir).driveToMeasured(() -> mapGoal)
        .withMovingGoal(() -> sightings[0] < 3 ? Optional.empty() : Optional.of(new Pose2d(
            sum[0] / sightings[0], sum[1] / sightings[0], realTag.getRotation()).transformBy(tagToGoal)))
        .finishWhen(() -> sightings[0] >= 3);
    java.util.Random noise = new java.util.Random(12);
    double seconds = bot.run(cmd, 8.0, () -> {
      Pose2d seen = realTag.relativeTo(bot.pose);
      double distance = seen.getTranslation().getNorm();
      if (distance < 2.0) { // the camera sees the tag from 2 m in, a few millimetres off each frame
        double sigma = 0.005 + 0.01 * distance * distance;
        Pose2d onField = bot.pose.transformBy(new Transform2d(new Translation2d(
            seen.getX() + sigma * noise.nextGaussian(), seen.getY() + sigma * noise.nextGaussian()),
            seen.getRotation()));
        sum[0] += onField.getX();
        sum[1] += onField.getY();
        sightings[0]++;
      }
    });
    assertFalse(bot.running(cmd), "finished (" + seconds + " s)");
    assertTrue(sightings[0] >= 3);
    assertEquals(0.0, bot.distanceTo(realGoal), 0.03, "on the spot measured from the tag");
    assertTrue(bot.distanceTo(mapGoal) > 0.05, "which is not the field map's");
  }

  /** Robot code can take every loop of a running path, to log it its own way. */
  @Test
  void theStatusListenerSeesEveryLoopOfTheDrive(@TempDir File dir) {
    Pose2d goal = new Pose2d(2.0, 1.0, new Rotation2d(0.0));
    Bot bot = new Bot(new Pose2d(0.0, 0.0, new Rotation2d(0.0)));
    java.util.List<PathStatus> seen = new java.util.ArrayList<>();
    PathCommand cmd = bot.myelin(dir).withStatusListener(seen::add).driveTo(goal);
    bot.run(cmd, 8.0);
    assertFalse(bot.running(cmd));
    assertTrue(seen.size() > 20, "a status each loop: " + seen.size());
    PathStatus last = seen.get(seen.size() - 1);
    assertEquals(0.0, last.remainingMeters(), 0.03);
    assertEquals(goal.getX(), last.goal().getX(), 1e-9);
    assertEquals(goal.getY(), last.goal().getY(), 1e-9);
    assertTrue(seen.get(0).remainingMeters() > 2.0, "and the first is from the start");
    assertTrue(seen.stream().anyMatch(s -> s.phase() == frc.team5712.path.follow.PathFollower.Phase.TRACKING));
  }

  /** robot.json's "follower" section is where the settings start; the editor reads the same section. */
  @Test
  void theRobotFilesFollowerSectionSetsTheSettings(@TempDir File dir) throws java.io.IOException {
    java.nio.file.Files.writeString(new File(dir, "robot.json").toPath(),
        "{\"massKg\": 60, \"follower\": {\"easeInPerSecond\": 8.0, \"settleSeconds\": 0.25}}");
    Myelin myelin = new Bot(new Pose2d()).myelinWithField(dir);
    assertEquals(8.0, myelin.settings().easeInPerSecond());
    assertEquals(0.25, myelin.settings().settleSeconds());
    assertEquals(0.05, myelin.settings().latencySeconds(), "the rest are the defaults");
    assertEquals(6.0, myelin.withSettings(s -> s.easeInPerSecond(6.0)).settings().easeInPerSecond(), "and code can still override");
  }
}
