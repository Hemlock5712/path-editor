package frc.team5712.myelin;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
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
import frc.team5712.path.follow.WheelRamps;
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
    assertEquals(0.425 + 0.3, lib.planner("intakeOut").config().footprint().frontMeters(), 1e-12);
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
   * With each module's feed-forward on, a path gives every drive motor a ramp that reaches this loop's speed by the
   * next: the motors' own on the first loop and the stop, and what {@code WheelRamps} says in between.
   */
  @Test
  void commandSendsEachWheelsRamp(@TempDir File dir) throws IOException {
    PathFile.write(FixturePaths.sCurve(), dir.toPath().resolve("SCurve.path.json"));
    Bot bot = new Bot(S_CURVE_START);
    Myelin myelin = bot.myelin(dir);
    double[] x = {0.29, 0.29, -0.29, -0.29};
    double[] y = {0.29, -0.29, 0.29, -0.29};
    WheelRamps byHand = new WheelRamps(RobotConfig.DEFAULT, x, y);
    List<double[]> sent = new ArrayList<>();
    PathCommand cmd = myelin.follow("SCurve");
    myelin.withFeedforwards(MODULES, (v, ff) -> {
      bot.command = v;
      if (!cmd.follower().isFinished()) {
        assertArrayEquals(byHand.forVelocity(Conversions.toFieldSpeeds(v), bot.pose.getRotation().getRadians(), bot.t),
            ff.rampsMPSSq(), 1e-9, "loop " + sent.size());
      }
      sent.add(ff.rampsMPSSq());
    });
    bot.run(cmd, 10.0);
    assertTrue(cmd.follower().isFinished(), "finished at t = " + bot.t);
    assertTrue(sent.size() > 50, "sent every loop: " + sent.size());
    assertArrayEquals(new double[4], sent.get(0), 0.0, "nothing to go from on the first");
    assertTrue(sent.get(1)[0] > 0.0, "a ramp from the second");
    assertArrayEquals(new double[4], sent.get(sent.size() - 1), 0.0, "the stop uses the motors' own");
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

  /** On blue a path drawn for red is turned half a turn about the middle, or mirrored on a mirrored field. */
  @Test
  void pathsAreTurnedForBlue(@TempDir File dir) throws IOException {
    PathFile.write(FixturePaths.sCurve(), dir.toPath().resolve("SCurve.path.json"));
    Bot turned = new Bot(new Pose2d(4.0, 1.0, Rotation2d.k180deg));
    turned.red = false;
    turned.run(turned.myelin(dir).follow("SCurve"), 10.0);
    assertEquals(-4.0, turned.pose.getX(), 0.02);
    assertEquals(-1.0, turned.pose.getY(), 0.02);

    Bot mirrored = new Bot(new Pose2d(4.0, -1.0, Rotation2d.k180deg));
    mirrored.red = false;
    mirrored.run(mirrored.myelin(dir).withMirroredField().follow("SCurve"), 10.0);
    assertEquals(-4.0, mirrored.pose.getX(), 0.02);
    assertEquals(1.0, mirrored.pose.getY(), 0.02);
  }

  /** A path an older editor saved for blue drives what it did, on both alliances and both kinds of field. */
  @Test
  void pathsSavedForBlueDriveAsTheyDid(@TempDir File dir) throws IOException {
    // the same numbers as a file from before: on blue it runs as saved, from (-4, -1) to (4, 1)
    String saved = PathFile.write(FixturePaths.sCurve());
    Files.writeString(dir.toPath().resolve("SCurve.path.json"), saved.replace("\"schema\": 5", "\"schema\": 4"));
    for (boolean mirror : new boolean[] {false, true}) {
      for (boolean red : new boolean[] {false, true}) {
        double side = red ? -1.0 : 1.0;
        double up = red && !mirror ? -1.0 : 1.0;
        Bot bot = new Bot(new Pose2d(-4.0 * side, -1.0 * up, red ? Rotation2d.k180deg : Rotation2d.ZERO));
        bot.red = red;
        Myelin myelin = mirror ? bot.myelin(dir).withMirroredField() : bot.myelin(dir);
        bot.run(myelin.follow("SCurve"), 10.0);
        String which = (red ? "red" : "blue") + (mirror ? ", mirrored" : ", turned");
        assertEquals(4.0 * side, bot.pose.getX(), 0.02, which);
        assertEquals(1.0 * up, bot.pose.getY(), 0.02, which);
      }
    }
  }

  /** A goal written for red, then a measured one, which isn't turned: each ends where it says. */
  @Test
  void goalsEndWhereTheySay(@TempDir File dir) {
    Pose2d goal = new Pose2d(2.0, 1.0, Rotation2d.ZERO);
    Bot driver = new Bot(new Pose2d());
    Myelin myelin = driver.myelin(dir);
    driver.run(myelin.driveTo(goal), 8.0);
    assertEquals(0.0, driver.distanceTo(goal), 0.02);
    assertEquals(0.0, driver.pose.getRotation().getDegrees(), 1.0);
    driver.red = false;
    driver.run(myelin.driveToMeasured(() -> new Pose2d()), 8.0);
    assertEquals(0.0, driver.distanceTo(new Pose2d()), 0.02);
  }

  /**
   * Since the WPILib beta, disabling the robot cancels a command that needs the drivetrain. A path stops there, and
   * enabling again doesn't start it again: the auto has to be scheduled again.
   */
  @Test
  void disablingEndsThePath(@TempDir File dir) throws IOException {
    PathFile.write(FixturePaths.sCurve(), dir.toPath().resolve("SCurve.path.json"));
    Bot bot = new Bot(S_CURVE_START);
    PathCommand path = bot.myelin(dir).follow("SCurve");
    bot.run(path, 0.5);
    assertTrue(bot.running(path));
    Bot.setEnabled(false);
    try {
      bot.carryOn(path, 0.1, () -> {});
      assertFalse(bot.running(path), "disabled");
    } finally {
      Bot.setEnabled(true);
    }
    bot.carryOn(path, 0.1, () -> {});
    assertFalse(bot.running(path), "enabled again");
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
