package frc.team5712.path.plan;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.Footprint;
import frc.team5712.path.core.HeadingProfile;
import frc.team5712.path.core.Path;
import frc.team5712.path.core.PathGeometry;
import frc.team5712.path.core.PathSample;
import frc.team5712.path.core.Pose;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.core.VelocityProfile;
import java.io.File;
import java.util.List;
import java.util.Random;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

/** Needs the Rust library: {@code cargo build --release} in rust/ first. Skipped without it. */
class PosePlannerTest {
  private static PosePlanner planner;

  @BeforeAll
  static void load() {
    String file = System.getProperty(PosePlanner.LIBRARY_PROPERTY, "");
    Assumptions.assumeTrue(new File(file).isFile(), "no " + file + ": run cargo build --release in rust/");
    planner = new PosePlanner(OnTheFlyTest.field2026(), RobotConfig.DEFAULT, PlannerConfig.DEFAULT);
  }

  @AfterAll
  static void free() {
    if (planner != null) {
      planner.close();
    }
  }

  /** Java's own maths on the same curve gives the same path, so nothing was lost or misread on the way. */
  @Test
  void aPathArrivesWhole() {
    Random r = new Random(5712);
    int sameSpeeds = 0;
    for (int i = 0; i < 300; i++) {
      FieldSpeeds v = i % 2 == 0 ? new FieldSpeeds(0, 0, 0) : new FieldSpeeds(r.nextDouble() * 4 - 2, r.nextDouble() * 4 - 2, 0);
      PlanResult p = planner.plan(pose(r), v, pose(r), i % 3 == 0 ? 1.0 : 0.0, Double.NaN);
      assertTrue(p.ok(), p.failure());
      Path path = p.path();
      PathGeometry geometry = PathGeometry.build(path.geometry().spline());
      HeadingProfile heading = HeadingProfile.build(geometry, path.spec().rotationTargets(), List.of(), path.spec().headingMode());
      VelocityProfile speeds = VelocityProfile.build(geometry, heading, path.spec(), RobotConfig.DEFAULT);
      assertEquals(geometry.lengthMeters(), path.lengthMeters(), 1e-9);
      // slower only where the planner marked a hairpin as a stop or capped a corner the grid can miss
      boolean same = Math.abs(speeds.totalTimeSeconds() - path.totalTimeSeconds()) < 1e-6;
      sameSpeeds += same ? 1 : 0;
      for (int k = 0; k <= 200; k++) {
        double s = path.lengthMeters() * k / 200;
        PathSample a = path.sample(s);
        assertEquals(geometry.sample(s).xMeters(), a.xMeters(), 1e-9);
        assertEquals(geometry.sample(s).yMeters(), a.yMeters(), 1e-9);
        assertEquals(geometry.sample(s).curvature(), a.curvature(), 1e-6);
        assertEquals(0.0, frc.team5712.path.core.Angles.wrap(heading.sample(s).radians() - a.headingRadians()), 1e-9);
        if (same) {
          assertEquals(speeds.velocityAt(s), a.metersPerSecond(), 1e-6);
        }
      }
    }
    assertTrue(sameSpeeds > 200, "only " + sameSpeeds + " of 300");
  }

  @Test
  void startsAndEndsWhereAsked() {
    Pose start = new Pose(-6.5, 2.0, 0.3);
    Pose goal = new Pose(1.0, -2.5, -2.0);
    PlanResult p = planner.plan(start, new FieldSpeeds(0, 0, 0), goal, 0.0, Double.NaN);
    assertTrue(p.clear());
    PathSample a = p.path().sample(0.0);
    PathSample b = p.path().sample(p.path().lengthMeters());
    assertEquals(0.0, Math.hypot(a.xMeters() - start.xMeters(), a.yMeters() - start.yMeters()), 1e-9);
    assertEquals(0.0, Math.hypot(b.xMeters() - goal.xMeters(), b.yMeters() - goal.yMeters()), 1e-9);
    assertEquals(start.headingRadians(), a.headingRadians(), 1e-9);
    assertEquals(goal.headingRadians(), b.headingRadians(), 1e-9);
  }

  /** With no field.json the floor is 1 km across and robots may be anywhere on it. */
  @Test
  void drivesStraightOnAnOpenFloor() {
    try (PosePlanner open = new PosePlanner(new FieldMap(1000, 1000, List.of(), List.of()), RobotConfig.DEFAULT, PlannerConfig.DEFAULT)) {
      for (double x : new double[] {0.0, 8.0, 14.5, 40.0, 400.0}) {
        Pose start = new Pose(x, x / 2, 1.0);
        Pose goal = new Pose(x + 5.0, x / 2 - 2.0, -1.0);
        PlanResult p = open.plan(start, new FieldSpeeds(0, 0, 0), goal);
        assertTrue(p.ok() && p.clear(), "from x " + x);
        assertEquals(Math.hypot(5.0, 2.0), p.path().lengthMeters(), 0.02);
      }
    }
  }

  /** With a mechanism out one end the outline isn't square: plans called clear are, by Java's own measure. */
  @Test
  void keepsAMechanismClear() {
    PlannerConfig config = PlannerConfig.DEFAULT.withFootprint(new Footprint("intakeOut", 0.725, 0.425, 0.425, 0.425, 0.0));
    Pathfinder judge = new Pathfinder(OnTheFlyTest.field2026(), RobotConfig.DEFAULT, config);
    Random r = new Random(41);
    int clear = 0;
    int tried = 0;
    try (PosePlanner out = new PosePlanner(OnTheFlyTest.field2026(), RobotConfig.DEFAULT, config)) {
      while (tried < 200) {
        Pose start = pose(r);
        Pose goal = pose(r);
        double ends = Math.min(judge.clearanceMeters(start), judge.clearanceMeters(goal));
        if (ends < 0.02) {
          continue;
        }
        tried++;
        PlanResult p = out.plan(start, new FieldSpeeds(0, 0, 0), goal);
        if (!p.ok() || !p.clear()) {
          continue;
        }
        clear++;
        for (double s = 0; s <= p.path().lengthMeters(); s += 0.01) {
          PathSample a = p.path().sample(s);
          double room = judge.clearance(a.xMeters(), a.yMeters(), a.headingRadians());
          assertTrue(room > Math.min(ends, 0.05) - 0.005, room + " m at " + s + " from " + start + " to " + goal);
        }
      }
    }
    assertTrue(clear > 190, clear + " of 200 clear");
  }

  /** The start that made {@link Pathfinder} loop for 149 m: moving at 2.4 m/s, 1.7 cm inside the margin. */
  @Test
  void aMovingStartNextToAnObstacleDoesNotLoop() {
    PlanResult p = planner.plan(new Pose(-2.628883252101728, -1.0757545760176748, -2.574452337296137),
        new FieldSpeeds(-0.0067, 2.3567, 0), new Pose(1.857181587894983, 2.98494998500765, -0.6558684005202368));
    assertTrue(p.ok() && p.path().lengthMeters() < 1.5 * p.routeLengthMeters() + 1.0);
  }

  @Test
  void badInputIsAFailedPlanOrAnException() {
    PlanResult p = planner.plan(new Pose(Double.NaN, 0, 0), new FieldSpeeds(0, 0, 0), new Pose(1, 1, 0), 0.0, Double.NaN);
    assertFalse(p.ok());
    assertTrue(p.failure().contains("finite"), p.failure());
    PosePlanner closed = new PosePlanner(OnTheFlyTest.field2026(), RobotConfig.DEFAULT, PlannerConfig.DEFAULT);
    closed.close();
    closed.close();
    assertThrows(IllegalStateException.class, () -> closed.clearanceMeters(new Pose(0, 0, 0)));
  }

  private static Pose pose(Random r) {
    return new Pose(r.nextDouble() * 15 - 7.5, r.nextDouble() * 7 - 3.5, (r.nextDouble() * 2 - 1) * Math.PI);
  }
}
