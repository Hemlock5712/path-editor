package frc.team5712.path.follow;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.FieldFrame;
import frc.team5712.path.core.Path;
import frc.team5712.path.core.PathFile;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.sim.FollowerSim;
import org.junit.jupiter.api.Test;

/**
 * The plan and the follower hold the robot to the same spin limits, whether or not the robot file gives any.
 *
 * <p>Before 2026-11-28 a robot file with no spin limits planned as if the robot could stop a spin at once, while
 * the follower's limiter fell back to 720°/s². A turn that finished at the end of a path was then planned to
 * stop spinning faster than the limiter allowed: the heading swung about 28° past the end and came back, 0.8 s
 * late. Joe saw it on the documentation's animations, which drive the default robot.
 */
class SpinLimitsTest {
  /** A quarter turn squeezed into the last metre of a 3 m straight: it arrives still turning hard. */
  private static final String LATE_TURN = "{\"schema\":5,\"headingMode\":\"hold\",\"waypoints\":["
      + "{\"x\":0,\"y\":0,\"tangentDegrees\":0},{\"x\":2,\"y\":0},{\"x\":3,\"y\":0,\"tangentDegrees\":0}],"
      + "\"rotationTargets\":[{\"waypoint\":0,\"degrees\":0},{\"waypoint\":1,\"degrees\":0},"
      + "{\"waypoint\":2,\"degrees\":90}],\"maxMetersPerSecond\":4,\"maxMetersPerSecondSquared\":6}";

  private static double swingPastTheEndDegrees(RobotConfig robot) {
    Path path = Path.build(PathFile.read(LATE_TURN), robot);
    FollowerSim.Trace trace = FollowerSim.run(path, FollowerConfig.defaults(robot), FollowerSim.Drive.DEFAULT,
        FieldFrame.RED, null, 0.5, path.totalTimeSeconds() + 6.0);
    assertTrue(trace.finishLoop >= 0, "the path finishes");
    double goal = path.sample(path.lengthMeters()).headingRadians();
    double worst = 0.0;
    for (double heading : trace.heading) {
      worst = Math.max(worst, heading - goal); // it turns counter-clockwise, so past the end is more
    }
    return Math.toDegrees(worst);
  }

  @Test
  void aRobotFileWithNoSpinLimitsUsesTheFollowersForThePlanToo() {
    RobotConfig robot = RobotConfig.DEFAULT;
    assertTrue(Double.isInfinite(robot.maxAngularRadPerSec()), "the default robot gives no spin cap");
    assertTrue(Double.isInfinite(robot.maxAngularRadPerSecSquared()), "nor a spin acceleration cap");
    assertEquals(Math.toRadians(540.0), robot.spinCapRadPerSec(), 0.0);
    assertEquals(Math.toRadians(720.0), robot.spinAccelCapRadPerSecSquared(), 0.0);
    FollowerConfig config = FollowerConfig.defaults(robot);
    assertEquals(robot.spinCapRadPerSec(), config.maxOmegaRadPerSec(), 0.0, "one number for the plan and the follower");
    assertEquals(robot.spinAccelCapRadPerSecSquared(), config.maxAlphaRadPerSecSquared(), 0.0);
    assertEquals(robot.tractionShare() * robot.spinAccelCapRadPerSecSquared(), robot.plannedSpinAccelRadPerSecSquared(),
        0.0, "the plan keeps its margin under the cap");
  }

  @Test
  void aTurnThatFinishesAtTheEndOfAPathDoesNotSwingPast() {
    double swing = swingPastTheEndDegrees(RobotConfig.DEFAULT);
    assertTrue(swing < 5.0, "the heading swung " + swing + "° past the end (it was 27.6° before the fix)");
  }

  @Test
  void aRobotFilesOwnLimitsStillWin() {
    RobotConfig robot = RobotConfig.DEFAULT.withMaxAngularRadPerSec(6.0).withMaxAngularRadPerSecSquared(12.0);
    assertEquals(6.0, robot.spinCapRadPerSec(), 0.0);
    assertEquals(12.0, robot.spinAccelCapRadPerSecSquared(), 0.0);
    assertTrue(swingPastTheEndDegrees(robot) < 5.0);
  }
}
