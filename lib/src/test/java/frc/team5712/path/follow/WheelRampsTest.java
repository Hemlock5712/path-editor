package frc.team5712.path.follow;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.RobotConfig;
import java.util.Random;
import org.junit.jupiter.api.Test;

class WheelRampsTest {
  private static final double[] X = {0.30, 0.30, -0.30, -0.30};
  private static final double[] Y = {0.22, -0.22, 0.22, -0.22};
  private static final double GENTLEST = WheelRamps.GENTLEST_SHARE * RobotConfig.DEFAULT.gripMetersPerSecondSquared();
  private static final double[] OWN = new double[4];
  private static final double[] LEAST = {GENTLEST, GENTLEST, GENTLEST, GENTLEST};

  private static WheelRamps ramps() {
    return new WheelRamps(RobotConfig.DEFAULT, X, Y);
  }

  private static FieldSpeeds forward(double v) {
    return new FieldSpeeds(v, 0.0, 0.0);
  }

  /** 0.2 m/s more in 20 ms is 10 m/s², speeding up or slowing down; the first request has nothing to go from. */
  @Test
  void theRampIsTheChangeOverTheLoop() {
    WheelRamps w = ramps();
    assertArrayEquals(OWN, w.forVelocity(forward(1.0), 0.0, 5.00), 0.0);
    assertArrayEquals(new double[] {10, 10, 10, 10}, w.forVelocity(forward(1.2), 0.0, 5.02), 1e-9);
    assertArrayEquals(new double[] {10, 10, 10, 10}, w.forVelocity(forward(1.0), 0.0, 5.04), 1e-9);
    assertArrayEquals(LEAST, w.forVelocity(forward(1.0), 0.0, 5.06), 1e-9);
  }

  /** Spinning up at 40 rad/s², each wheel's own speed changes by that times its arm. */
  @Test
  void aSpinIsEachWheelsOwnChange() {
    WheelRamps w = ramps();
    w.forVelocity(new FieldSpeeds(0.0, 0.0, 1.0), 0.0, 0.00);
    double arm = Math.hypot(X[0], Y[0]);
    for (double a : w.forVelocity(new FieldSpeeds(0.0, 0.0, 1.8), 0.0, 0.02)) {
      assertEquals(40.0 * arm, a, 1e-9);
    }
  }

  /** A wheel asked to go back the way it came runs backward: it has its whole speed to lose and gain. */
  @Test
  void turningBackIsTheWholeChange() {
    WheelRamps w = ramps();
    w.forVelocity(forward(0.3), 0.0, 0.00);
    assertArrayEquals(new double[] {30, 30, 30, 30}, w.forVelocity(forward(-0.3), 0.0, 0.02), 1e-9);
  }

  /** Turning the field, the velocity and the robot together changes nothing. */
  @Test
  void theFieldFrameDoesNotMatter() {
    WheelRamps a = ramps();
    WheelRamps b = ramps();
    double turn = 2.1;
    Random random = new Random(5712);
    for (int i = 0; i < 50; i++) {
      double vx = 4 * random.nextDouble() - 2;
      double vy = 4 * random.nextDouble() - 2;
      double omega = 6 * random.nextDouble() - 3;
      double heading = 6 * random.nextDouble();
      FieldSpeeds turned = new FieldSpeeds(vx * Math.cos(turn) - vy * Math.sin(turn),
          vx * Math.sin(turn) + vy * Math.cos(turn), omega);
      assertArrayEquals(a.forVelocity(new FieldSpeeds(vx, vy, omega), heading, 0.02 * i),
          b.forVelocity(turned, heading + turn, 0.02 * i), 1e-6);
    }
  }

  /**
   * A motor that does what it is told, on loops of 14 to 30 ms: at the next request it is at the last speed asked for,
   * or short only by what a loop shorter than the one before cut off, and that is gone two loops later.
   */
  @Test
  void theMotorGetsThereByTheNextRequest() {
    WheelRamps w = ramps();
    Random random = new Random(5712);
    double t = 0.0;
    double motor = 1.0;
    double wanted = 1.0;
    double ramp = 0.0;
    double worst = 0.0;
    double most = 0.0;
    for (int i = 0; i < 2000; i++) {
      double loop = 0.014 + 0.016 * random.nextDouble();
      double step = ramp * loop;
      motor += Math.clamp(wanted - motor, -step, step);
      worst = Math.max(worst, Math.abs(wanted - motor));
      t += loop;
      double change = 0.6 * random.nextDouble() - 0.3;
      wanted = Math.clamp(wanted + change, 0.5, 3.5);
      ramp = w.forVelocity(forward(wanted), 0.0, t)[0];
      most = Math.max(most, ramp);
    }
    assertTrue(worst < 0.25, "never a whole step behind: " + worst);
    assertTrue(most < 40.0, "and never a leap to catch up: " + most);
    for (int i = 0; i < 2; i++) { // steady: what was left is made up
      motor += Math.clamp(wanted - motor, -ramp * 0.02, ramp * 0.02);
      t += 0.02;
      ramp = w.forVelocity(forward(wanted), 0.0, t)[0];
    }
    motor += Math.clamp(wanted - motor, -ramp * 0.02, ramp * 0.02);
    assertEquals(wanted, motor, 1e-9);
  }

  /** After a gap, a clock that went back or stood still, or a {@code forget}, the motors use their own ramps once. */
  @Test
  void afterAGapTheMotorsUseTheirOwn() {
    WheelRamps w = ramps();
    w.forVelocity(forward(1.0), 0.0, 1.0);
    assertArrayEquals(OWN, w.forVelocity(forward(3.0), 0.0, 1.0 + 2 * WheelRamps.GAP_SECONDS), 0.0);
    assertArrayEquals(LEAST, w.forVelocity(forward(3.0), 0.0, 1.22), 1e-9);
    assertArrayEquals(OWN, w.forVelocity(forward(3.1), 0.0, 1.22), 0.0);
    assertArrayEquals(OWN, w.forVelocity(forward(3.2), 0.0, 0.50), 0.0);
    w.forget();
    assertArrayEquals(OWN, w.forVelocity(forward(3.3), 0.0, 0.52), 0.0);
  }
}
