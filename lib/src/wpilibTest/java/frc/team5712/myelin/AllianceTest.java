package frc.team5712.myelin;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.File;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;

/**
 * The alliance helpers robot code uses in place of its own field maths: {@code isRed}, {@code forAlliance} and
 * {@code driverForward}, on blue and red, turned and mirrored.
 */
class AllianceTest {
  static final Pose2d BLUE = new Pose2d(2.0, 1.0, Rotation2d.fromDegrees(30));

  Myelin myelin(File dir, boolean red) {
    Bot bot = new Bot(new Pose2d());
    bot.red = red;
    return bot.myelin(dir);
  }

  @Test
  void isRedFollowsTheAlliance(@TempDir File dir) {
    assertFalse(myelin(dir, false).isRed());
    assertTrue(myelin(dir, true).isRed());
    assertTrue(myelin(dir, true).withMirroredField().isRed());
  }

  /** Red is blue turned about the centre, or reflected across x = 0. */
  @Test
  void forAllianceTurnsOrMirrors(@TempDir File dir) {
    assertPose(BLUE, myelin(dir, false).forAlliance(BLUE));
    assertPose(new Pose2d(-2.0, -1.0, Rotation2d.fromDegrees(210)), myelin(dir, true).forAlliance(BLUE));
    assertPose(new Pose2d(-2.0, 1.0, Rotation2d.fromDegrees(150)),
        myelin(dir, true).withMirroredField().forAlliance(BLUE));
    assertPose(BLUE, myelin(dir, false).withMirroredField().forAlliance(BLUE));
  }

  /** +X points at blue's wall: blue's driver faces π and red's 0. */
  @Test
  void driverForwardIsAwayFromTheirWall(@TempDir File dir) {
    assertHeading(Math.PI, myelin(dir, false).driverForward());
    assertHeading(0.0, myelin(dir, true).driverForward());
    assertHeading(0.0, myelin(dir, true).withMirroredField().driverForward());
  }

  static void assertPose(Pose2d expected, Pose2d actual) {
    assertEquals(expected.getX(), actual.getX(), 1e-9, "x of " + actual);
    assertEquals(expected.getY(), actual.getY(), 1e-9, "y of " + actual);
    assertHeading(expected.getRotation().getRadians(), actual.getRotation());
  }

  /** Headings compared on the circle, so π and −π are the same. */
  static void assertHeading(double expectedRadians, Rotation2d actual) {
    assertEquals(0.0, actual.minus(new Rotation2d(expectedRadians)).getRadians(), 1e-9, "heading " + actual);
  }
}
