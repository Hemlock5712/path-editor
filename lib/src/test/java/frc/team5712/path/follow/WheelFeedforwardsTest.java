package frc.team5712.path.follow;

import static org.junit.jupiter.api.Assertions.assertEquals;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.RobotConfig;
import org.junit.jupiter.api.Test;

class WheelFeedforwardsTest {
  // a robot that doesn't lean, so every wheel takes a quarter of the push
  private static final RobotConfig FLAT = RobotConfig.DEFAULT.withCenterOfMassHeightMeters(0.0);
  private static final double[] X = {0.30, 0.30, -0.30, -0.30};
  private static final double[] Y = {0.22, -0.22, 0.22, -0.22};

  private static double ampsFor(double newtons) {
    double motorsPerWheel = FLAT.driveMotorCount() / 4.0;
    return newtons * FLAT.wheelRadiusMeters() / FLAT.driveGearRatio() / motorsPerWheel
        / FLAT.driveMotor().torquePerAmp();
  }

  /** Driving straight and speeding up: each wheel pushes a quarter of mass x acceleration, along itself. */
  @Test
  void speedingUpStraightEachWheelPushesAQuarter() {
    double[][] ff = new WheelFeedforwards(FLAT, X, Y)
        .forMotion(new FieldSpeeds(2.0, 0.0, 0.0), new FieldSpeeds(4.0, 0.0, 0.0), 0.0);
    double quarter = FLAT.massKg() * 4.0 / 4;
    for (int i = 0; i < 4; i++) {
      assertEquals(4.0, ff[0][i], 1e-9);
      assertEquals(quarter, ff[1][i], 1e-9);
      assertEquals(ampsFor(quarter), ff[2][i], 1e-9);
      assertEquals(quarter, ff[3][i], 1e-9);
      assertEquals(0.0, ff[4][i], 1e-9);
    }
  }

  /** The numbers are the robot's own: turning the whole motion and the heading together changes nothing. */
  @Test
  void theFieldFrameDoesNotMatter() {
    WheelFeedforwards w = new WheelFeedforwards(RobotConfig.DEFAULT, X, Y);
    double[][] a = w.forMotion(new FieldSpeeds(1.5, 0.5, 1.0), new FieldSpeeds(3.0, -1.0, 2.0), 0.0);
    double turn = 2.3;
    double c = Math.cos(turn);
    double s = Math.sin(turn);
    double[][] b = w.forMotion(new FieldSpeeds(c * 1.5 - s * 0.5, s * 1.5 + c * 0.5, 1.0),
        new FieldSpeeds(c * 3.0 + s * 1.0, s * 3.0 - c * 1.0, 2.0), turn);
    for (int k = 0; k < 5; k++) {
      for (int i = 0; i < 4; i++) {
        assertEquals(a[k][i], b[k][i], 1e-9);
      }
    }
  }

  /** Slowing down while rolling backward, the push is forward: against the way the wheels roll. */
  @Test
  void slowingDownThePushIsAgainstTheRoll() {
    double[][] ff = new WheelFeedforwards(FLAT, X, Y)
        .forMotion(new FieldSpeeds(-2.0, 0.0, 0.0), new FieldSpeeds(4.0, 0.0, 0.0), 0.0);
    for (int i = 0; i < 4; i++) {
      assertEquals(-FLAT.massKg() * 4.0 / 4, ff[1][i], 1e-9);
    }
  }

  /** Sliding sideways, the wheels point left and the push along them is the sideways push. */
  @Test
  void sidewaysThePushIsAlongTheWheels() {
    double[][] ff = new WheelFeedforwards(FLAT, X, Y)
        .forMotion(new FieldSpeeds(0.0, 1.0, 0.0), new FieldSpeeds(0.0, 2.0, 0.0), 0.0);
    for (int i = 0; i < 4; i++) {
      assertEquals(FLAT.massKg() * 2.0 / 4, ff[1][i], 1e-9);
    }
  }

  /**
   * Pushing sideways on wheels rolling forward gives nothing along them (they can't push across themselves), but
   * the whole push is still there, robot-relative.
   */
  @Test
  void aPushAcrossTheWheelsGivesNothingAlongThem() {
    double[][] ff = new WheelFeedforwards(FLAT, X, Y)
        .forMotion(new FieldSpeeds(2.0, 0.0, 0.0), new FieldSpeeds(0.0, 3.0, 0.0), 0.0);
    for (int i = 0; i < 4; i++) {
      assertEquals(0.0, ff[1][i], 1e-9);
      assertEquals(FLAT.massKg() * 3.0 / 4, ff[4][i], 1e-9);
    }
  }

  /** A module told not to move has no direction, so it gets no push along it. */
  @Test
  void standingStillGetsNoPushAlongTheWheel() {
    double[][] ff = new WheelFeedforwards(FLAT, X, Y)
        .forMotion(new FieldSpeeds(0.0, 0.0, 0.0), new FieldSpeeds(4.0, 0.0, 0.0), 0.0);
    for (int k = 0; k < 3; k++) {
      for (int i = 0; i < 4; i++) {
        assertEquals(0.0, ff[k][i], 1e-12);
      }
    }
  }
}
