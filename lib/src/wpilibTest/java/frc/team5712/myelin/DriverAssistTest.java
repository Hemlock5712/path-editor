package frc.team5712.myelin;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.follow.OutputLimiter;
import frc.team5712.path.follow.WheelForces;
import java.io.File;
import java.util.Random;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.math.geometry.Translation2d;
import org.wpilib.math.kinematics.ChassisVelocities;

/**
 * The driver assist is wiring, not a law: it must send exactly what {@code OutputLimiter} gives when called by
 * hand, bit for bit, with the wheel forces that go with it.
 */
class DriverAssistTest {
  private static final RobotConfig ROBOT = RobotConfig.DEFAULT;
  private static final Translation2d[] MODULES = {
    new Translation2d(0.29, 0.29), new Translation2d(0.29, -0.29),
    new Translation2d(-0.29, 0.29), new Translation2d(-0.29, -0.29)
  };
  private static final double[] MODULE_X = {0.29, 0.29, -0.29, -0.29};
  private static final double[] MODULE_Y = {0.29, -0.29, 0.29, -0.29};

  /** A robot with the three-argument drive: keeps the last forces, and moves as commanded each loop. */
  private static final class Rig {
    final Bot bot;
    final Myelin myelin;
    double[] forcesX = {};
    double[] forcesY = {};
    double dt; // the last loop's length, as the assist's clock saw it

    Rig(File dir, Pose2d start) {
      bot = new Bot(start);
      myelin = bot.myelin(dir).withWheelForces(MODULES, (v, fx, fy) -> {
        bot.command = v;
        forcesX = fx;
        forcesY = fy;
      });
    }

    /** One loop of time, the robot moving at its last command. */
    void tick() {
      double before = bot.t;
      bot.t += Bot.LOOP;
      dt = bot.t - before;
      bot.velocity = bot.command;
      bot.pose = new Pose2d(bot.pose.getX() + bot.velocity.vx * Bot.LOOP, bot.pose.getY() + bot.velocity.vy * Bot.LOOP,
          new Rotation2d(bot.pose.getRotation().getRadians() + bot.velocity.omega * Bot.LOOP));
    }
  }

  private static void assertSame(FieldSpeeds want, ChassisVelocities got, String what) {
    assertEquals(want.vxMetersPerSecond(), got.vx, 0.0, what + " vx");
    assertEquals(want.vyMetersPerSecond(), got.vy, 0.0, what + " vy");
    assertEquals(want.omegaRadPerSec(), got.omega, 0.0, what + " omega");
  }

  /** Plain teleop is the paths' limiter and nothing else: what {@code OutputLimiter} gives, and its push. */
  @Test
  void plainDrivingIsTheLimiterBitForBit(@TempDir File dir) {
    Rig rig = new Rig(dir, new Pose2d(1.0, 2.0, new Rotation2d(0.4)));
    DriverAssist assist = rig.myelin.driverAssist();
    OutputLimiter limiter = new OutputLimiter(ROBOT);
    WheelForces forces = new WheelForces(ROBOT, MODULE_X, MODULE_Y);
    rig.bot.velocity = new ChassisVelocities(0.5, -0.2, 0.1);
    rig.bot.command = rig.bot.velocity;
    assist.reset();
    limiter.reset(new FieldSpeeds(0.5, -0.2, 0.1));
    Random sticks = new Random(5712);
    ChassisVelocities wanted = new ChassisVelocities();
    double largestStep = 0.0;
    for (int i = 0; i < 400; i++) {
      if (i % 25 == 0) { // a new full-stick slam every half second
        wanted = new ChassisVelocities(8 * sticks.nextDouble() - 4, 8 * sticks.nextDouble() - 4, 12 * sticks.nextDouble() - 6);
      }
      double heading = rig.bot.pose.getRotation().getRadians();
      ChassisVelocities before = rig.bot.command;
      rig.tick();
      ChassisVelocities sent = assist.drive(wanted);
      FieldSpeeds want = limiter.limit(new FieldSpeeds(wanted.vx, wanted.vy, wanted.omega), rig.dt);
      assertSame(want, sent, "loop " + i);
      assertSame(want, rig.bot.command, "sent to the drivetrain, loop " + i);
      // the heading the forces were worked out with is the pose's when it was sent: after this loop's move
      double[][] push = forces.forAcceleration(limiter.acceleration(), rig.bot.pose.getRotation().getRadians());
      assertArrayEquals(push[0], rig.forcesX, 0.0, "forces x, loop " + i + " (heading before " + heading + ")");
      assertArrayEquals(push[1], rig.forcesY, 0.0, "forces y, loop " + i);
      largestStep = Math.max(largestStep, Math.hypot(sent.vx - before.vx, sent.vy - before.vy));
    }
    assertTrue(largestStep > 0.05 && largestStep <= ROBOT.tractionMetersPerSecondSquared() * Bot.LOOP + 1e-9,
        "the slams were spread over many loops, each within the traction limit: " + largestStep);
    assertSame(new FieldSpeeds(rig.bot.command.vx, rig.bot.command.vy, rig.bot.command.omega), assist.lastCommand(), "last");
  }

  /** The sticks get no ramps: the drive motors use their own, as they did before paths had any. */
  @Test
  void theSticksLeaveTheMotorsTheirOwnRamps(@TempDir File dir) {
    Bot bot = new Bot(new Pose2d(1.0, 2.0, new Rotation2d(0.4)));
    int[] sends = {0};
    Myelin myelin = bot.myelin(dir).withFeedforwards(MODULES, (v, ff) -> {
      assertArrayEquals(new double[4], ff.rampsMPSSq(), 0.0);
      sends[0]++;
    });
    DriverAssist assist = myelin.driverAssist();
    for (int i = 0; i < 10; i++) {
      bot.t += Bot.LOOP;
      assist.drive(new ChassisVelocities(3.0, 1.0, 2.0));
    }
    assertEquals(10, sends[0]);
  }

  /** A skipped loop can't ask for a leap, and an assist never reset starts from the measured velocity. */
  @Test
  void theLoopTimeIsGuarded(@TempDir File dir) {
    Rig rig = new Rig(dir, new Pose2d(0.0, 0.0, new Rotation2d(0.0)));
    rig.bot.velocity = new ChassisVelocities(2.0, 0.0, 0.0);
    DriverAssist assist = rig.myelin.driverAssist();
    OutputLimiter limiter = new OutputLimiter(ROBOT);
    limiter.reset(new FieldSpeeds(2.0, 0.0, 0.0));
    rig.bot.t += Bot.LOOP;
    FieldSpeeds stop = new FieldSpeeds(0.0, 0.0, 0.0);
    // never reset: the first call resets, then takes the shortest loop
    assertSame(limiter.limit(stop, DriverAssist.MIN_LOOP_SECONDS), assist.drive(new ChassisVelocities()), "first");
    rig.bot.t += 3.0; // the robot was disabled for a while
    assertSame(limiter.limit(stop, DriverAssist.MAX_LOOP_SECONDS), assist.drive(new ChassisVelocities()), "after a gap");
  }
}
