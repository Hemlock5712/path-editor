package frc.team5712.myelin;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.PathEvent;
import frc.team5712.path.core.PathFile;
import frc.team5712.path.core.PathSpec;
import frc.team5712.path.core.Waypoint;
import frc.team5712.path.tools.FixturePaths;
import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.wpilib.command2.Command;
import org.wpilib.command2.Commands;
import org.wpilib.command2.ScheduleCommand;
import org.wpilib.command2.Subsystem;
import org.wpilib.command2.button.Trigger;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.math.kinematics.ChassisVelocities;

/** Myelin in a robot project that has Commands v2 and not v3. */
class MyelinV2Test {
  private static final Pose2d S_CURVE_START = new Pose2d(-4.0, -1.0, new Rotation2d(0.0));
  private static final Pose2d S_CURVE_END = new Pose2d(4.0, 1.0, new Rotation2d(0.0));

  private static void write(File dir, String name, PathSpec path) throws IOException {
    PathFile.write(path, dir.toPath().resolve(name + ".path.json"));
  }

  /** The S curve with "intakeDown" half way along its first piece and "shoot" 5 m in. */
  private static PathSpec sCurveWithEvents() {
    return FixturePaths.sCurve().withEvents(List.of(
        PathEvent.atMeters("shoot", 5.0), PathEvent.atWaypoint("intakeDown", 0.5)));
  }

  @Test
  void commandsV3IsNotHere() {
    assertThrows(ClassNotFoundException.class, () -> Class.forName("org.wpilib.command3.Command"),
        "these tests are worth nothing with it on the classpath");
  }

  /** Every velocity sent is the one the shared path code gives with no framework round it, loop for loop. */
  @Test
  void aDrawnPathSendsWhatThePathCodeSends(@TempDir File dir) throws IOException {
    write(dir, "SCurve", FixturePaths.sCurve());
    BotV2 plain = new BotV2(S_CURVE_START);
    MyelinV2 plainMyelin = plain.myelin(dir);
    PathRun run = PathRun.following(plainMyelin, "SCurve", plainMyelin.path("SCurve"));
    boolean done = run.start(e -> {});
    while (!done && plain.t < 10.0) {
      plain.move();
      done = run.step();
    }
    assertTrue(done);

    BotV2 bot = new BotV2(S_CURVE_START);
    PathCommandV2 cmd = bot.myelin(dir).follow("SCurve");
    assertEquals("SCurve", cmd.getName());
    assertEquals(Set.of(bot.drive), cmd.getRequirements());
    bot.run(cmd, 10.0);
    assertTrue(cmd.follower().isFinished());
    assertEquals(0.0, bot.distanceTo(S_CURVE_END), 0.02);
    assertEquals(plain.sent.size(), bot.sent.size());
    for (int i = 0; i < plain.sent.size(); i++) {
      assertEquals(plain.sent.get(i).vx, bot.sent.get(i).vx, 0.0, "loop " + i);
      assertEquals(plain.sent.get(i).vy, bot.sent.get(i).vy, 0.0, "loop " + i);
      assertEquals(plain.sent.get(i).omega, bot.sent.get(i).omega, 0.0, "loop " + i);
    }
    assertEquals(0.0, bot.command.vx, 0.0, "and it ends told to stop");
  }

  /** Started by a trigger, initialize() and execute() come in one loop: it takes one step, not two. */
  @Test
  void aTriggerStartsItWithOneStepALoop(@TempDir File dir) throws IOException {
    write(dir, "SCurve", FixturePaths.sCurve());
    BotV2 bot = new BotV2(S_CURVE_START);
    PathCommandV2 cmd = bot.myelin(dir).follow("SCurve");
    boolean[] pressed = {false};
    new Trigger(() -> pressed[0]).onTrue(cmd);
    bot.carryOn(cmd, 0.0);
    pressed[0] = true;
    for (int loop = 1; loop <= 3; loop++) {
      bot.move();
      bot.scheduler.run();
      assertEquals(loop, bot.sent.size());
    }
  }

  @Test
  void eventsRunInPathOrder(@TempDir File dir) throws IOException {
    write(dir, "SCurve", sCurveWithEvents());
    BotV2 bot = new BotV2(S_CURVE_START);
    MyelinV2 myelin = bot.myelin(dir);
    List<String> ran = new ArrayList<>();
    assertSame(myelin, myelin.on("intakeDown", Commands.runOnce(() -> ran.add("intakeDown"))));
    assertEquals(Set.of("shoot"), myelin.unboundEventNames());
    assertThrows(IllegalStateException.class, myelin::requireAllEventsBound);
    myelin.on("shoot", Commands.runOnce(() -> ran.add("shoot"))).requireAllEventsBound();
    bot.run(myelin.follow("SCurve"), 10.0);
    assertEquals(List.of("intakeDown", "shoot"), ran);
  }

  /** An event at the very end of the path still runs its command, which gets one loop. */
  @Test
  void anEventAtTheEndRuns(@TempDir File dir) throws IOException {
    write(dir, "Short", PathSpec.of(List.of(Waypoint.at(-2, 0, 0), Waypoint.at(0, 0, 0))).withLimits(4, 6)
        .withEvents(List.of(PathEvent.atWaypoint("score", 1.0))));
    BotV2 bot = new BotV2(new Pose2d(-2.0, 0.0, Rotation2d.ZERO));
    MyelinV2 myelin = bot.myelin(dir);
    List<String> ran = new ArrayList<>();
    myelin.on("score", Commands.runOnce(() -> ran.add("score")));
    bot.run(myelin.follow("Short"), 10.0);
    assertEquals(List.of("score"), ran);
  }

  /** An event's command ends with the path, or when a later event needs the same subsystem. */
  @Test
  void anEventsCommandEndsWithThePathOrTheNextEvent(@TempDir File dir) throws IOException {
    write(dir, "SCurve", sCurveWithEvents());
    BotV2 bot = new BotV2(S_CURVE_START);
    MyelinV2 myelin = bot.myelin(dir);
    Subsystem intake = new Subsystem() {};
    List<String> log = new ArrayList<>();
    myelin.on("intakeDown", Commands.startEnd(() -> log.add("down"), () -> log.add("down ended"), intake))
        .on("shoot", Commands.startEnd(() -> log.add("shoot"), () -> log.add("shoot ended"), intake));
    PathCommandV2 cmd = myelin.follow("SCurve");
    assertEquals(Set.of(bot.drive, intake), cmd.getRequirements(), "it holds what its events use");
    assertEquals(Set.of(bot.drive), myelin.driveTo(S_CURVE_END).getRequirements(), "a path with no events doesn't");
    bot.run(cmd, 10.0);
    assertEquals(List.of("down", "down ended", "shoot", "shoot ended"), log);
  }

  /** A path's intake event doesn't cancel an auto that uses the intake itself, as it would if it were scheduled. */
  @Test
  void anEventDoesNotEndTheAutoItIsIn(@TempDir File dir) throws IOException {
    write(dir, "SCurve", sCurveWithEvents());
    BotV2 bot = new BotV2(S_CURVE_START);
    MyelinV2 myelin = bot.myelin(dir);
    Subsystem intake = new Subsystem() {};
    List<String> log = new ArrayList<>();
    myelin.on("intakeDown", Commands.runOnce(() -> log.add("down"), intake));
    Command auto = Commands.sequence(myelin.follow("SCurve"), Commands.runOnce(() -> log.add("eject"), intake));
    bot.run(auto, 10.0);
    assertEquals(List.of("down", "eject"), log);
    assertEquals(0.0, bot.distanceTo(S_CURVE_END), 0.02);
  }

  /** Bound through ScheduleCommand, an event's command runs on its own: the path doesn't hold its subsystem or end it. */
  @Test
  void aScheduledEventCommandOutlastsThePath(@TempDir File dir) throws IOException {
    write(dir, "SCurve", sCurveWithEvents());
    BotV2 bot = new BotV2(S_CURVE_START);
    MyelinV2 myelin = bot.myelin(dir);
    Subsystem intake = new Subsystem() {};
    Command lower = Commands.idle(intake);
    myelin.on("intakeDown", new ScheduleCommand(lower));
    PathCommandV2 cmd = myelin.follow("SCurve");
    assertEquals(Set.of(bot.drive), cmd.getRequirements());
    bot.run(cmd, 10.0);
    assertTrue(cmd.follower().isFinished());
    assertTrue(lower.isScheduled());
  }

  /** Cancelling and disabling both stop the robot and end the event's command. */
  @Test
  void cancellingOrDisablingStops(@TempDir File dir) throws IOException {
    write(dir, "SCurve", sCurveWithEvents());
    for (boolean disable : new boolean[] {false, true}) {
      BotV2 bot = new BotV2(S_CURVE_START);
      MyelinV2 myelin = bot.myelin(dir);
      boolean[] intakeOn = {false};
      myelin.on("intakeDown", Commands.startEnd(() -> intakeOn[0] = true, () -> intakeOn[0] = false));
      PathCommandV2 cmd = myelin.follow("SCurve");
      bot.scheduler.schedule(cmd);
      while (!intakeOn[0] && bot.t < 5.0) {
        bot.move();
        bot.scheduler.run();
      }
      assertTrue(intakeOn[0] && bot.command.vx > 0.5, "driving, with the intake on");
      if (disable) {
        BotV2.setEnabled(false);
        try {
          bot.scheduler.run();
        } finally {
          BotV2.setEnabled(true);
        }
      } else {
        cmd.cancel();
      }
      assertFalse(cmd.isScheduled());
      assertFalse(intakeOn[0]);
      assertEquals(0.0, Math.hypot(bot.command.vx, bot.command.vy), 0.0);
      // and it runs again from the start
      bot.pose = S_CURVE_START;
      bot.run(cmd, 10.0);
      assertEquals(0.0, bot.distanceTo(S_CURVE_END), 0.02);
    }
  }

  /** Two paths in a sequence, the first ending at 1.5 m/s: a command every loop, with no drop between them. */
  @Test
  void aRollingEndCarriesOnInASequence(@TempDir File dir) throws IOException {
    write(dir, "First", PathSpec.of(List.of(Waypoint.at(-2, 0, 0), Waypoint.at(0, 0, 0)))
        .withLimits(4, 6).withEndSpeeds(0, 1.5));
    write(dir, "Second", PathSpec.of(List.of(Waypoint.at(0, 0, 0), Waypoint.at(2, 1, 0)))
        .withLimits(4, 6).withEndSpeeds(1.5, 0));
    BotV2 bot = new BotV2(new Pose2d(-2.0, 0.0, Rotation2d.ZERO));
    MyelinV2 myelin = bot.myelin(dir);
    bot.run(Commands.sequence(myelin.follow("First"), myelin.follow("Second")), 10.0);
    assertEquals(0.0, bot.distanceTo(new Pose2d(2.0, 1.0, Rotation2d.ZERO)), 0.02);
    double fastest = 0.0;
    double slowestAfter = Double.MAX_VALUE; // near the join, once up to speed
    for (ChassisVelocities v : bot.sent.subList(20, bot.sent.size() - 30)) {
      double speed = Math.hypot(v.vx, v.vy);
      fastest = Math.max(fastest, speed);
      slowestAfter = Math.min(slowestAfter, speed);
    }
    assertTrue(slowestAfter > 1.2, "slowest " + slowestAfter + " m/s, fastest " + fastest);
  }

  /** On the fly: to a pose, turned for red, a measured one as it is, then to a path's start and along it. */
  @Test
  void plannedPathsEndWhereTheySay(@TempDir File dir) throws IOException {
    write(dir, "SCurve", FixturePaths.sCurve());
    BotV2 bot = new BotV2(new Pose2d(-5.5, 0.5, new Rotation2d(1.0)));
    MyelinV2 myelin = bot.myelin(dir);
    boolean[] ready = {false};
    PathCommandV2 cmd = myelin.driveToThenFollow("SCurve").finishWhen(() -> ready[0]);
    bot.run(cmd, 12.0);
    assertTrue(cmd.isScheduled(), "holds the path's end until its gate opens");
    assertEquals(0.0, bot.distanceTo(S_CURVE_END), 0.02);
    assertSame(myelin.path("SCurve"), cmd.follower().path());
    ready[0] = true;
    bot.carryOn(cmd, 0.2);
    assertFalse(cmd.isScheduled());

    bot.red = true;
    bot.run(myelin.driveTo(new Pose2d(2.0, 1.0, Rotation2d.ZERO)), 8.0);
    assertEquals(0.0, bot.distanceTo(new Pose2d(-2.0, -1.0, Rotation2d.ZERO)), 0.02);
    bot.run(myelin.driveToMeasured(() -> new Pose2d()).withTolerance(0.05, Rotation2d.fromDegrees(3)), 8.0);
    assertEquals(0.0, bot.distanceTo(new Pose2d()), 0.05);
  }

  /** What robot code calls: load, with the drivetrain a plain subsystem, and the teleop limiter. */
  @Test
  void loadsAndLimitsTeleop(@TempDir File dir) throws IOException {
    write(dir, "SCurve", FixturePaths.sCurve());
    Subsystem drive = new Subsystem() {};
    double[] t = {0.0};
    MyelinV2 myelin = MyelinV2.load(dir, drive, () -> new Pose2d(), () -> new ChassisVelocities(), v -> {})
        .withClock(() -> t[0]);
    assertEquals(Set.of(drive), myelin.follow("SCurve").getRequirements());
    DriverAssist assist = myelin.driverAssist();
    assist.reset();
    t[0] = 0.02;
    double sent = assist.drive(new ChassisVelocities(4.0, 0.0, 0.0)).vx;
    assertTrue(sent > 0.0 && sent < 1.0, "a full stick is limited: " + sent);
    MyelinV2 noDrive = MyelinV2.load(dir, null, () -> new Pose2d(), () -> new ChassisVelocities(), v -> {});
    assertTrue(noDrive.follow("SCurve").getRequirements().isEmpty());
  }
}
