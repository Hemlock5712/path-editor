package frc.team5712.path.plan;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.Footprint;
import frc.team5712.path.core.Json;
import frc.team5712.path.core.Path;
import frc.team5712.path.core.PathFile;
import frc.team5712.path.core.PathSample;
import frc.team5712.path.core.Pose;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.tools.ClearanceJudge;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

class PosePlannerTest {
  private static final FieldSpeeds STOPPED = new FieldSpeeds(0, 0, 0);
  private static PosePlanner planner;

  static FieldMap fieldV1() {
    try (InputStream in = PosePlannerTest.class.getResourceAsStream("/field_v1.json")) {
      return FieldMap.fromJson(PathFile.asMap(Json.parse(new String(in.readAllBytes(), StandardCharsets.UTF_8)), "f"));
    } catch (IOException e) {
      throw new IllegalStateException(e);
    }
  }

  static FieldMap field(double[][]... polys) {
    List<String> names = new ArrayList<>();
    List<ConvexPolygon> ps = new ArrayList<>();
    for (double[][] p : polys) {
      names.add("o" + names.size());
      ps.add(ConvexPolygon.of(p));
    }
    return new FieldMap(16.54, 8.02, names, ps);
  }

  static double[][] square(double cx, double cy, double half) {
    return new double[][] {{cx - half, cy - half}, {cx + half, cy - half}, {cx + half, cy + half}, {cx - half, cy + half}};
  }

  static PosePlanner planner(FieldMap f) {
    return new PosePlanner(f, RobotConfig.DEFAULT, PlannerConfig.DEFAULT);
  }

  @BeforeAll
  static void load() {
    planner = new PosePlanner(OnTheFlyTest.field2026(), RobotConfig.DEFAULT, PlannerConfig.DEFAULT);
  }

  @AfterAll
  static void free() {
    planner.close();
  }

  /** What Java reads out of a plan hangs together: distance, direction, heading, speed and time all agree. */
  @Test
  void aPathArrivesWhole() {
    Random r = new Random(5712);
    for (int i = 0; i < 300; i++) {
      FieldSpeeds v = i % 2 == 0 ? STOPPED : new FieldSpeeds(r.nextDouble() * 4 - 2, r.nextDouble() * 4 - 2, 0);
      Pose start = pose(r);
      Pose goal = pose(r);
      double endSpeed = i % 3 == 0 ? 1.0 : 0.0;
      PlanResult p = planner.plan(start, v, goal, endSpeed, Double.NaN);
      assertTrue(p.ok(), p.failure());
      Path path = p.path();
      assertEquals(endSpeed, path.spec().endMetersPerSecond());
      PathSample a = path.sample(0.0);
      double step = path.lengthMeters() / 2000;
      for (int k = 1; k <= 2000; k++) {
        PathSample b = path.sample(k * step);
        double moved = Math.hypot(b.xMeters() - a.xMeters(), b.yMeters() - a.yMeters());
        assertTrue(moved <= step + 1e-4, "a jump of " + moved + " m");
        assertTrue(b.seconds() >= a.seconds());
        double before = a.metersPerSecond();
        double after = b.metersPerSecond();
        // the most it can reach between the two, speeding up at more than the robot's grip allows
        double fastest = Math.sqrt(Math.max(before * before, after * after) + 2 * 15.0 * step);
        assertTrue(fastest * (b.seconds() - a.seconds()) >= step * (1 - 1e-3), "covers ground faster than its speeds");
        a = b;
      }
      assertEquals(path.totalTimeSeconds(), a.seconds(), 1e-6);
    }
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

  /** With a mechanism out one end the outline isn't square: plans called clear are, by {@link ClearanceJudge}. */
  @Test
  void keepsAMechanismClear() {
    PlannerConfig config = PlannerConfig.DEFAULT.withFootprint(new Footprint("intakeOut", 0.725, 0.425, 0.425, 0.425, 0.0));
    ClearanceJudge judge = new ClearanceJudge(OnTheFlyTest.field2026(), config.footprint());
    Random r = new Random(41);
    int clear = 0;
    int tried = 0;
    try (PosePlanner out = new PosePlanner(OnTheFlyTest.field2026(), RobotConfig.DEFAULT, config)) {
      while (tried < 200) {
        Pose start = pose(r);
        Pose goal = pose(r);
        double ends = Math.min(judge.clearance(start), judge.clearance(goal));
        if (ends < 0.02) {
          continue;
        }
        tried++;
        PlanResult p = out.plan(start, new FieldSpeeds(0, 0, 0), goal);
        if (!p.ok() || !p.clear()) {
          continue;
        }
        clear++;
        double room = judge.clearance(p.path());
        assertTrue(room > Math.min(ends, 0.05) - 0.005, room + " m from " + start + " to " + goal);
      }
    }
    assertTrue(clear > 190, clear + " of 200 clear");
  }

  @Test
  void blockedGoalFailsCleanly() {
    // a wall right across the field: nothing gets through
    PosePlanner pf = planner(field(new double[][] {{-0.2, -4.01}, {0.2, -4.01}, {0.2, 4.01}, {-0.2, 4.01}}));
    PlanResult r = pf.plan(new Pose(-3, 0, 0), STOPPED, new Pose(3, 0, 0));
    assertFalse(r.ok());
    assertTrue(r.failure().contains("no route"));
  }

  @Test
  void shortHopsAndTurnsOnTheSpotPlan() {
    PosePlanner pf = planner(fieldV1());
    // 0.2 m with an 80 deg turn (this used to stall the profile)
    PlanResult hop = pf.plan(new Pose(-0.94, -1.33, -2.84), STOPPED, new Pose(-1.0, -1.53, 2.05));
    assertTrue(hop.ok() && hop.path().totalTimeSeconds() < 3.0);
    // a 90 deg turn without moving
    PlanResult spin = pf.plan(new Pose(-5, 0, 0), STOPPED, new Pose(-5, 0, Math.PI / 2));
    assertTrue(spin.ok());
    assertEquals(Path.PURE_ROTATION_METERS, spin.path().lengthMeters(), 1e-6);
    assertEquals(Math.PI / 2, spin.path().sample(spin.path().lengthMeters()).headingRadians(), 1e-9);
  }

  @Test
  void deterministic() {
    FieldMap f = fieldV1();
    Pose s = new Pose(-4, -1.5, 0.3);
    Pose g = new Pose(3.8, 1.4, 1.2);
    FieldSpeeds v = new FieldSpeeds(0.5, 1.5, 0);
    PlanResult a = planner(f).plan(s, v, g);
    PosePlanner pf = planner(f);
    pf.plan(new Pose(0, -3, 0), STOPPED, new Pose(-5, 3, 0)); // an unrelated query in between
    PlanResult b = pf.plan(s, v, g);
    assertEquals(a.waypoints().size(), b.waypoints().size());
    for (int i = 0; i < a.waypoints().size(); i++) {
      assertArrayEquals(a.waypoints().get(i), b.waypoints().get(i), 0.0);
    }
    for (double d = 0; d < a.path().lengthMeters(); d += 0.1) {
      assertEquals(a.path().sample(d), b.path().sample(d));
    }
    assertEquals(a.path().totalTimeSeconds(), b.path().totalTimeSeconds(), 0.0);
  }

  @Test
  void movingStartLeavesAlongTheVelocityAtThatSpeed() {
    PosePlanner pf = planner(fieldV1());
    PlanResult r = pf.plan(new Pose(-5, 0, 0), new FieldSpeeds(0, 2, 0), new Pose(2.5, 3, 0));
    PathSample p0 = r.path().sample(0);
    assertEquals(0.0, p0.tangentX(), 1e-6);
    assertEquals(1.0, p0.tangentY(), 1e-6);
    assertEquals(2.0, p0.metersPerSecond(), 1e-9);
    PathSample end = r.path().sample(r.path().lengthMeters());
    assertEquals(0.0, end.metersPerSecond(), 1e-6);
  }

  @Test
  void aDeployedIntakeIsPlannedClearOfObstacles() {
    // a pillar just above a straight line: the bumpers pass under it, an intake out the left side wouldn't
    FieldMap f = field(square(0, 1.2, 0.3));
    Footprint intake = Footprint.extended(Footprint.bumpers(0.85, 0.85), "intakeOut", 0, 0, 0.6, 0, 0);
    PosePlanner bumpers = planner(f);
    ClearanceJudge judge = new ClearanceJudge(f, intake);
    PosePlanner withIntake = new PosePlanner(f, RobotConfig.DEFAULT, PlannerConfig.DEFAULT.withFootprint(intake));
    PlanResult plain = bumpers.plan(new Pose(-3, 0, 0), STOPPED, new Pose(3, 0, 0));
    PlanResult out = withIntake.plan(new Pose(-3, 0, 0), STOPPED, new Pose(3, 0, 0));
    assertTrue(plain.clear() && out.clear());
    assertEquals(0.0, judge.clearance(plain.path()), 0.0, "the bumpers' plan should run the intake into the pillar");
    assertTrue(judge.clearance(out.path()) >= PlannerConfig.DEFAULT.marginMeters() - 1e-9);
    assertEquals(out.minClearanceMeters(), judge.clearance(out.path()), 0.02);
  }

  @Test
  void aLongFootprintTurnsNarrowSideFirstThroughAGapItCantCrossSideways() {
    // a 1.40 m gap in a wall across the field; facing +y with a 0.45 m intake the robot is 1.325 m along y, too
    // long for the gap with the margin each side, but 0.85 m wide: it fits turned nose or tail first
    FieldMap f = field(new double[][] {{-0.5, 0.7}, {0.5, 0.7}, {0.5, 4.1}, {-0.5, 4.1}},
        new double[][] {{-0.5, -4.1}, {0.5, -4.1}, {0.5, -0.7}, {-0.5, -0.7}});
    Footprint intake = Footprint.extended(Footprint.bumpers(0.85, 0.85), "intakeOut", 0.45, 0, 0, 0, 0);
    PosePlanner pf = new PosePlanner(f, RobotConfig.DEFAULT, PlannerConfig.DEFAULT.withFootprint(intake));
    PlanResult r = pf.plan(new Pose(-4, 0, Math.PI / 2), STOPPED, new Pose(4, 0, Math.PI / 2));
    assertTrue(r.ok() && r.clear(), "not clear: " + r.minClearanceMeters());
    assertTrue(new ClearanceJudge(f, intake).clearance(r.path()) >= PlannerConfig.DEFAULT.marginMeters() - 0.01);
    // in the gap it faces along x or within 15 degrees of it, and it ends facing +y as asked
    PathSample mid = r.path().sample(r.path().lengthMeters() / 2);
    assertEquals(0.0, Math.abs(Math.sin(mid.headingRadians())), 0.27);
    assertEquals(Math.PI / 2, r.path().sample(r.path().lengthMeters()).headingRadians(), 1e-9);
    // a square robot the same width needs no turn: the bumpers alone go straight through, facing +y
    PlanResult square = planner(f).plan(new Pose(-4, 0, Math.PI / 2), STOPPED, new Pose(4, 0, Math.PI / 2));
    assertTrue(square.clear());
    assertEquals(Math.PI / 2, square.path().sample(square.path().lengthMeters() / 2).headingRadians(), 1e-9);
  }

  /** The start that made the planner before this one loop for 149 m: moving at 2.4 m/s, 1.7 cm inside the margin. */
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
