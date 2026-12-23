package frc.team5712.myelin;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.Path;
import frc.team5712.path.core.PathEvent;
import frc.team5712.path.core.PathFile;
import frc.team5712.path.core.PathSpec;
import frc.team5712.path.core.Pose;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.core.Waypoint;
import frc.team5712.path.follow.PathFollower;
import frc.team5712.path.plan.PosePlanner;
import frc.team5712.path.tools.FixturePaths;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.wpilib.command3.Command;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.math.geometry.Translation2d;
import org.wpilib.math.kinematics.ChassisVelocities;

class AdaptersTest {
  private static final Pose2d S_CURVE_START = new Pose2d(-4.0, -1.0, new Rotation2d(0.0));
  private static final Translation2d[] MODULES = {
    new Translation2d(0.29, 0.29), new Translation2d(0.29, -0.29),
    new Translation2d(-0.29, 0.29), new Translation2d(-0.29, -0.29)
  };

  @Test
  void conversionsRoundTrip() {
    Pose2d p = new Pose2d(1.5, -2.25, new Rotation2d(0.7));
    Pose core = Conversions.toPose(p);
    assertEquals(new Pose(1.5, -2.25, 0.7).xMeters(), core.xMeters(), 0.0);
    assertEquals(0.7, core.headingRadians(), 1e-15);
    Pose2d back = Conversions.toPose2d(core);
    assertEquals(p.getX(), back.getX(), 0.0);
    assertEquals(p.getRotation().getRadians(), back.getRotation().getRadians(), 1e-15);
    ChassisVelocities v = new ChassisVelocities(1.0, -0.5, 2.0);
    FieldSpeeds s = Conversions.toFieldSpeeds(v);
    assertEquals(new FieldSpeeds(1.0, -0.5, 2.0), s);
    ChassisVelocities w = Conversions.toChassisVelocities(s);
    assertEquals(v.vx, w.vx, 0.0);
    assertEquals(v.omega, w.omega, 0.0);
  }

  @Test
  void libraryBuildsEveryPathFileAtOnce(@TempDir File dir) throws IOException {
    PathFile.write(FixturePaths.sCurve(), dir.toPath().resolve("SCurve.path.json"));
    PathFile.write(FixturePaths.autoRoute(), dir.toPath().resolve("Auto.path.json"));
    Files.writeString(dir.toPath().resolve("notes.txt"), "not a path");
    PathLibrary lib = PathLibrary.loadAll(dir, RobotConfig.DEFAULT);
    assertEquals(List.of("Auto", "SCurve"), List.copyOf(lib.all().keySet()));
    assertEquals(Path.build(FixturePaths.sCurve(), RobotConfig.DEFAULT).totalTimeSeconds(),
        lib.get("SCurve").totalTimeSeconds(), 1e-12);
    assertTrue(lib.buildMillis() >= 0);
    assertThrows(java.util.NoSuchElementException.class, () -> lib.get("Nope"));

    Bot bot = new Bot(S_CURVE_START);
    Myelin myelin = bot.myelin(dir);
    assertEquals(Set.of("Auto", "SCurve"), myelin.pathNames());
    assertSame(myelin.path("SCurve"), myelin.follow("SCurve").follower().path(), "the path built at load is the one followed");
    assertThrows(java.util.NoSuchElementException.class, () -> myelin.follow("Nope"));

    Files.writeString(dir.toPath().resolve("Bad.path.json"), "{ \"schema\": 9 }");
    assertThrows(IllegalStateException.class, () -> PathLibrary.loadAll(dir, RobotConfig.DEFAULT));
  }

  @Test
  void libraryBuildsAPlannerPerFootprintAndChecksTheNames(@TempDir File dir) throws IOException {
    Files.writeString(dir.toPath().resolve("robot.json"),
        "{ \"footprints\": [ { \"name\": \"intakeOut\", \"frontMeters\": 0.3 } ] }");
    PathFile.write(FixturePaths.sCurve().withEvents(List.of(
        PathEvent.atWaypoint("deploy", 0.5).withFootprint("intakeOut"),
        PathEvent.atWaypoint("stow", 1.5).withFootprint("bumpers"))), dir.toPath().resolve("Pick.path.json"));
    PathLibrary lib = PathLibrary.loadAll(dir);
    assertEquals(List.of("bumpers", "intakeOut"), List.copyOf(lib.footprintNames()));
    assertSame(lib.planner(), lib.planner("bumpers"));
    assertEquals(PosePlanner.missing() == null, lib.planner() instanceof PosePlanner);
    assertEquals(0.425 + 0.3, lib.planner("intakeOut").config().footprint().frontMeters(), 1e-12);
    assertEquals(PosePlanner.missing() != null, lib.widePathfinder("intakeOut") != null);
    assertThrows(java.util.NoSuchElementException.class, () -> lib.planner("armUp"));

    PathFile.write(FixturePaths.sCurve().withStartFootprint("armUp"), dir.toPath().resolve("Bad.path.json"));
    IllegalStateException e = assertThrows(IllegalStateException.class, () -> PathLibrary.loadAll(dir));
    assertTrue(e.getMessage().contains("Bad starts with \"armUp\""), e.getMessage());
  }

  /** A footprint named on the library or on one command is the outline it plans with; the command's wins. */
  @Test
  void aCommandPlansWithItsFootprint(@TempDir File dir) throws IOException {
    Files.writeString(dir.toPath().resolve("robot.json"),
        "{ \"footprints\": [ { \"name\": \"intakeOut\", \"frontMeters\": 0.3 } ] }");
    Pose2d goal = new Pose2d(2.0, 1.0, new Rotation2d(0.0));
    Bot bot = new Bot(new Pose2d(0.0, 0.0, new Rotation2d(0.0)));
    Myelin myelin = bot.myelinWithField(dir).withFootprint(() -> "intakeOut");
    PathCommand wide = myelin.driveTo(goal);
    bot.run(wide, 6.0);
    assertEquals(0.425 + 0.3, wide.onTheFly().planner().config().footprint().frontMeters(), 1e-12);
    PathCommand stowed = myelin.driveTo(new Pose2d(0.0, 0.0, new Rotation2d(0.0))).withFootprint(() -> "bumpers");
    bot.run(stowed, 6.0);
    assertEquals(0.425, stowed.onTheFly().planner().config().footprint().frontMeters(), 1e-12);
  }

  /** A drawn path under an independent scheduler: runs, forks its event's command, finishes on the goal. */
  @Test
  void aDrawnPathDrivesAndForksItsEvents(@TempDir File dir) throws IOException {
    PathFile.write(FixturePaths.sCurve().withEvents(List.of(
        PathEvent.atMeters("shoot", 5.0), PathEvent.atWaypoint("intakeDown", 0.5), PathEvent.atMeters("typo", 6.0))),
        dir.toPath().resolve("SCurve.path.json"));
    Bot bot = new Bot(S_CURVE_START);
    Myelin myelin = bot.myelin(dir);
    assertEquals(Set.of("intakeDown", "shoot", "typo"), myelin.eventNames());
    List<String> ran = new ArrayList<>();
    myelin.on("intakeDown", Command.noRequirements(co -> ran.add("intakeDown")).named("i"))
        .on("shoot", Command.noRequirements(co -> ran.add("shoot")).named("s"));
    assertEquals(Set.of("typo"), myelin.unboundEventNames(), "names with no command show up");
    assertThrows(IllegalStateException.class, myelin::requireAllEventsBound);

    PathCommand cmd = myelin.follow("SCurve");
    assertEquals("SCurve", cmd.name());
    assertEquals(Set.of(bot.drive), cmd.requirements());
    double seconds = bot.run(cmd, 10.0);
    assertTrue(cmd.follower().isFinished(), "finished after " + seconds + " s");
    assertEquals(List.of("intakeDown", "shoot"), ran, "the events' commands ran, in path order");
    assertEquals(4.0, bot.pose.getX(), 0.02);
    assertEquals(1.0, bot.pose.getY(), 0.02);
    assertEquals(0.0, Math.hypot(bot.command.vx, bot.command.vy), 0.0, "and told to stop");
  }

  /**
   * With wheel forces on, every loop's output goes to the three-argument drive: the velocity, and forces that add
   * up to mass x the acceleration the follower asked for. The velocity-only output is never called, and the stop
   * at the end carries no push.
   */
  @Test
  void commandSendsTheWheelForcesWithTheVelocity(@TempDir File dir) throws IOException {
    PathFile.write(FixturePaths.sCurve(), dir.toPath().resolve("SCurve.path.json"));
    RobotConfig robot = RobotConfig.DEFAULT;
    Bot bot = new Bot(S_CURVE_START);
    Myelin myelin = bot.myelin(dir);
    PathCommand cmd = myelin.follow("SCurve");
    PathFollower follower = cmd.follower();
    double[] lastPush = {Double.NaN, Double.NaN};
    double[] worst = {0.0, 0.0}; // the largest gap from mass x acceleration, and the largest push seen
    int[] sends = {0};
    assertSame(myelin, myelin.withWheelForces(MODULES, (v, fx, fy) -> {
      assertEquals(4, fx.length);
      assertEquals(4, fy.length);
      bot.command = v;
      sends[0]++;
      lastPush[0] = fx[0] + fx[1] + fx[2] + fx[3];
      lastPush[1] = fy[0] + fy[1] + fy[2] + fy[3];
      if (!follower.isFinished()) {
        FieldSpeeds acc = follower.commandedAcceleration();
        worst[0] = Math.max(worst[0], Math.abs(lastPush[0] - robot.massKg() * acc.vxMetersPerSecond()));
        worst[0] = Math.max(worst[0], Math.abs(lastPush[1] - robot.massKg() * acc.vyMetersPerSecond()));
        worst[1] = Math.max(worst[1], Math.hypot(lastPush[0], lastPush[1]));
      }
    }), "set after the command was built, and it still applies");
    bot.run(cmd, 10.0);
    assertTrue(follower.isFinished(), "finished at t = " + bot.t);
    assertTrue(bot.sent.isEmpty(), "the velocity-only output is replaced");
    assertTrue(sends[0] > 50, "sent every loop: " + sends[0]);
    assertEquals(0.0, worst[0], 1e-6, "the wheels together push with mass x the commanded acceleration");
    assertTrue(worst[1] > robot.massKg(), "and the robot was pushed: " + worst[1] + " N");
    assertEquals(0.0, bot.command.vx, 0.0, "the last send is the stop");
    assertEquals(0.0, lastPush[0], 0.0, "with no push");
    assertEquals(0.0, lastPush[1], 0.0);
  }

  /** On red a path written for blue is turned half a turn about the middle, or mirrored on a mirrored field. */
  @Test
  void pathsAreTurnedForRed(@TempDir File dir) throws IOException {
    PathFile.write(FixturePaths.sCurve(), dir.toPath().resolve("SCurve.path.json"));
    Bot turned = new Bot(new Pose2d(4.0, 1.0, Rotation2d.k180deg));
    turned.red = true;
    turned.run(turned.myelin(dir).follow("SCurve"), 10.0);
    assertEquals(-4.0, turned.pose.getX(), 0.02);
    assertEquals(-1.0, turned.pose.getY(), 0.02);

    Bot mirrored = new Bot(new Pose2d(4.0, -1.0, Rotation2d.k180deg));
    mirrored.red = true;
    mirrored.run(mirrored.myelin(dir).withMirroredField().follow("SCurve"), 10.0);
    assertEquals(-4.0, mirrored.pose.getX(), 0.02);
    assertEquals(1.0, mirrored.pose.getY(), 0.02);
  }

  /**
   * A robot whose poses are written from the blue corner drives exactly what one written from the middle does:
   * the same path, loop for loop, with every pose, velocity and force turned half a turn about the middle.
   */
  @Test
  void aCornerOriginRobotDrivesTheSamePath(@TempDir File dir) throws IOException {
    PathFile.write(FixturePaths.sCurve(), dir.toPath().resolve("SCurve.path.json"));
    double length = 16.54;
    double width = 8.07;
    Bot centre = new Bot(S_CURVE_START);
    List<double[]> centreForces = new ArrayList<>();
    PathCommand a = centre.myelin(dir).withWheelForces(MODULES, (v, fx, fy) -> {
      centre.command = v;
      centre.sent.add(v);
      centreForces.add(new double[] {fx[0], fy[0], fx[3], fy[3]});
    }).follow("SCurve");
    Bot corner = new Bot(new Pose2d(length / 2 + 4.0, width / 2 + 1.0, Rotation2d.k180deg));
    List<double[]> cornerForces = new ArrayList<>();
    PathCommand b = corner.myelin(dir).withCornerOrigin(length, width).withWheelForces(MODULES, (v, fx, fy) -> {
      corner.command = v;
      corner.sent.add(v);
      cornerForces.add(new double[] {fx[0], fy[0], fx[3], fy[3]});
    }).follow("SCurve");
    centre.run(a, 10.0);
    corner.run(b, 10.0);
    assertTrue(a.follower().isFinished());
    assertEquals(centre.sent.size(), corner.sent.size(), "the same number of loops");
    for (int i = 0; i < centre.sent.size(); i++) {
      assertEquals(-centre.sent.get(i).vx, corner.sent.get(i).vx, 1e-9, "vx, loop " + i);
      assertEquals(-centre.sent.get(i).vy, corner.sent.get(i).vy, 1e-9, "vy, loop " + i);
      assertEquals(centre.sent.get(i).omega, corner.sent.get(i).omega, 1e-9, "omega, loop " + i);
      for (int k = 0; k < 4; k++) {
        assertEquals(-centreForces.get(i)[k], cornerForces.get(i)[k], 1e-6, "force, loop " + i);
      }
    }
    assertEquals(length / 2 - 4.0, corner.pose.getX(), 0.02, "it ends where the path does, from the corner");
    assertEquals(width / 2 - 1.0, corner.pose.getY(), 0.02);

    // goals too: a pose written from the corner for blue, and a measured one
    Pose2d cornerGoal = new Pose2d(length / 2 - 2.0, width / 2 - 1.0, Rotation2d.k180deg); // the middle's (2, 1, 0°)
    Bot driver = new Bot(new Pose2d(length / 2, width / 2, Rotation2d.k180deg));
    Myelin myelin = driver.myelin(dir).withCornerOrigin(length, width);
    driver.run(myelin.driveTo(cornerGoal), 8.0);
    assertEquals(0.0, driver.distanceTo(cornerGoal), 0.02);
    assertEquals(180.0, Math.abs(driver.pose.getRotation().getDegrees()), 1.0);
    Pose2d back = new Pose2d(length / 2, width / 2, Rotation2d.k180deg);
    driver.run(myelin.driveToMeasured(() -> back), 8.0);
    assertEquals(0.0, driver.distanceTo(back), 0.02);
  }

  /** A path that ends still moving hands its last command to the path that starts next: no drop in between. */
  @Test
  void aRollingEndCarriesOnIntoTheNextPath(@TempDir File dir) throws IOException {
    PathFile.write(PathSpec.of(List.of(Waypoint.at(-2, 0, 0), Waypoint.at(0, 0, 0)))
        .withLimits(4, 6).withEndSpeeds(0, 1.5), dir.toPath().resolve("First.path.json"));
    PathFile.write(PathSpec.of(List.of(Waypoint.at(0, 0, 0), Waypoint.at(2, 1, 0)))
        .withLimits(4, 6).withEndSpeeds(1.5, 0), dir.toPath().resolve("Second.path.json"));
    Bot bot = new Bot(new Pose2d(-2.0, 0.0, new Rotation2d(0.0)));
    Myelin myelin = bot.myelin(dir);
    PathCommand first = myelin.follow("First");
    PathCommand second = myelin.follow("Second");
    bot.run(first, 10.0);
    assertTrue(first.follower().isFinished());
    ChassisVelocities handed = bot.command;
    assertEquals(1.5, handed.vx, 0.15, "the first path ends still moving, and isn't told to stop");
    int before = bot.sent.size();
    bot.run(second, 10.0);
    ChassisVelocities next = bot.sent.get(before);
    assertEquals(0.0, Math.hypot(next.vx - handed.vx, next.vy - handed.vy), 6.0 * 1.5 * Bot.LOOP,
        "no drop at the hand-over: the second path starts from the first's last command");
    assertTrue(second.follower().isFinished());
    assertEquals(2.0, bot.pose.getX(), 0.02);
    assertEquals(1.0, bot.pose.getY(), 0.02);
    assertFalse(bot.running(second));
  }

  /** To a drawn path's start from somewhere else, then the path: one command, and the path's options are its end's. */
  @Test
  void driveToThenFollowArrivesAtThePathsStartAndFollowsIt(@TempDir File dir) throws IOException {
    PathFile.write(FixturePaths.sCurve(), dir.toPath().resolve("SCurve.path.json"));
    Bot bot = new Bot(new Pose2d(-5.5, 0.5, new Rotation2d(1.0)));
    Myelin myelin = bot.myelin(dir);
    boolean[] ready = {false};
    PathCommand cmd = myelin.driveToThenFollow("SCurve").finishWhen(() -> ready[0]);
    boolean[] reachedStart = {false};
    bot.run(cmd, 12.0, () -> reachedStart[0] |= bot.distanceTo(S_CURVE_START) < 0.05);
    assertTrue(reachedStart[0], "it went to the path's start first");
    assertTrue(bot.running(cmd), "and holds the path's end until its gate opens");
    assertEquals(4.0, bot.pose.getX(), 0.02);
    assertEquals(1.0, bot.pose.getY(), 0.02);
    assertSame(myelin.path("SCurve"), cmd.follower().path(), "the follower is the drawn path's by then");
    ready[0] = true;
    bot.carryOn(cmd, 0.2, () -> {});
    assertFalse(bot.running(cmd));
  }
}
