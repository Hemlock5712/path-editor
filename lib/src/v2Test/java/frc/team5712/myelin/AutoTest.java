package frc.team5712.myelin;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.PathEvent;
import frc.team5712.path.core.PathFile;
import frc.team5712.path.core.PathSpec;
import frc.team5712.path.core.Waypoint;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.wpilib.command2.Command;
import org.wpilib.command2.Commands;
import org.wpilib.command2.FunctionalCommand;
import org.wpilib.command2.Subsystem;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.tunable.Selectable;

/** The editor's autos, run by Commands v2: the same tests as AutoTest, which runs them on v3. */
class AutoTest {
  private static final Pose2d START = new Pose2d(-2.0, 0.0, Rotation2d.ZERO);

  /** Out runs 2 m along x and Back returns; both fire "intake" half way. */
  private static void paths(File dir) throws IOException {
    path(dir, "Out", -2, 0, 0, 0);
    path(dir, "Back", 0, -2, 0, 0);
  }

  private static void path(File dir, String name, double from, double to, double startSpeed, double endSpeed) throws IOException {
    double way = to > from ? 0.0 : Math.PI;
    PathFile.write(PathSpec.of(List.of(Waypoint.at(from, 0, way), Waypoint.at(to, 0, way))).withLimits(3, 5)
        .withEndSpeeds(startSpeed, endSpeed)
        .withEvents(List.of(PathEvent.atMeters("intake", 1.0))), dir.toPath().resolve(name + ".path.json"));
  }

  private static void auto(File dir, String name, String... steps) throws IOException {
    List<String> json = new ArrayList<>();
    for (String s : steps) {
      json.add(Character.isUpperCase(s.charAt(0)) ? "{\"path\": \"" + s + "\"}" : "{\"command\": \"" + s + "\"}");
    }
    Files.writeString(dir.toPath().resolve(name + ".auto.json"), "{\"schema\": 1, \"steps\": [" + String.join(", ", json) + "]}");
  }

  /** Takes {@code loops} loops, logging its start and end, and whether it was cut short. */
  private static Command takes(Subsystem m, List<String> log, String name, int loops) {
    int[] ran = {0};
    return new FunctionalCommand(() -> {
      ran[0] = 0;
      log.add(name);
    }, () -> ran[0]++, cut -> log.add(name + (cut ? " cut" : " done")), () -> ran[0] >= loops, m);
  }

  @Test
  void theChooserHasEveryAuto(@TempDir File dir) throws IOException {
    paths(dir);
    auto(dir, "Cycle", "shoot", "Out", "Back");
    auto(dir, "Leave", "Out");
    Bot bot = new Bot(START);
    assertThrows(IllegalStateException.class, () -> bot.myelin(dir).buildAutoChooser(), "shoot isn't bound");
    Myelin myelin = bot.myelin(dir).on("shoot", Bot.takes("shoot", 3));

    Selectable<Command> chooser = myelin.buildAutoChooser();
    assertEquals("None", chooser.getSelectedName());
    bot.run(chooser.getSelected(), 5.0);
    assertEquals(START, bot.pose, "None leaves the robot where it is");
    for (String name : List.of("Cycle", "Leave")) {
      chooser.setDefault(name);
      assertEquals(name, chooser.getSelected().getName());
    }

    Selectable<Command> leave = myelin.buildAutoChooser((AutoId) () -> "Leave");
    assertEquals("Leave", leave.getSelectedName());
    bot.run(leave.getSelected(), 10.0);
    assertEquals(0.0, bot.pose.getX(), 0.05);
    assertThrows(NoSuchElementException.class, () -> myelin.buildAutoChooser("Gone"));
  }

  @Test
  void stepsRunOneAfterAnother(@TempDir File dir) throws IOException {
    paths(dir);
    auto(dir, "Cycle", "shoot", "Out", "Back", "shoot");
    Bot bot = new Bot(START);
    List<String> log = new ArrayList<>();
    Subsystem shooter = new Subsystem() {};
    Myelin myelin = bot.myelin(dir);
    myelin.on("shoot", takes(shooter, log, "shoot", 25)).on("intake", takes(new Subsystem() {}, log, "intake", 3));
    assertEquals(Set.of("Cycle"), myelin.autoNames());
    Command auto = myelin.requireAllEventsBound().auto("Cycle");
    assertEquals("Cycle", auto.getName());
    assertEquals(3, auto.getRequirements().size(), "the drivetrain, the shooter, and the intake the paths' events use");
    assertTrue(auto.getRequirements().containsAll(Set.of(bot.drive, shooter)));
    double[] farthest = {-2.0};
    double seconds = bot.run(auto, 20.0, () -> {
      if (log.size() < 2) {
        assertEquals(-2.0, bot.pose.getX(), 1e-9, "it doesn't drive until the first shot is done");
      }
      farthest[0] = Math.max(farthest[0], bot.pose.getX());
    });
    assertEquals(List.of("shoot", "shoot done", "intake", "intake done", "intake", "intake done", "shoot", "shoot done"), log);
    assertEquals(0.0, farthest[0], 0.03, "all the way out");
    assertEquals(0.0, bot.distanceTo(START), 0.03, "and back");
    assertEquals(0.0, bot.command.vx, 0.0);
    double driving = myelin.path("Out").totalTimeSeconds() + myelin.path("Back").totalTimeSeconds();
    assertTrue(seconds > 1.0 + driving && seconds < 1.0 + driving + 1.0, seconds + " s for " + driving + " s of driving");

    // the same auto again: nothing is left over from the last run
    log.clear();
    bot.run(auto, 20.0);
    assertEquals(8, log.size(), log.toString());
  }

  /** An event's command may use the mechanism a step uses: they are never at once, and neither stops the auto. */
  @Test
  void anEventAndAStepCanUseTheSameMechanism(@TempDir File dir) throws IOException {
    paths(dir);
    auto(dir, "Cycle", "shoot", "Out", "shoot");
    Bot bot = new Bot(START);
    List<String> log = new ArrayList<>();
    Subsystem both = new Subsystem() {};
    Myelin myelin = bot.myelin(dir);
    // the event's command never ends by itself: the path's end cuts it, and then the step has the mechanism
    myelin.on("shoot", takes(both, log, "shoot", 3)).on("intake", takes(both, log, "intake", 10_000));
    bot.run(myelin.auto("Cycle"), 20.0);
    assertEquals(List.of("shoot", "shoot done", "intake", "intake cut", "shoot", "shoot done"), log);
    assertEquals(0.0, bot.pose.getX(), 0.03);
  }

  @Test
  void aPathThatEndsMovingHandsItsSpeedToThePathAfterIt(@TempDir File dir) throws IOException {
    path(dir, "In", -2, 0, 0, 2);
    path(dir, "On", 0, 2, 2, 0);
    auto(dir, "Rolling", "In", "On");
    Bot bot = new Bot(START);
    Myelin myelin = bot.myelin(dir);
    double[] slowest = {Double.POSITIVE_INFINITY};
    bot.run(myelin.auto("Rolling"), 20.0, () -> {
      if (Math.abs(bot.pose.getX()) < 0.3) {
        slowest[0] = Math.min(slowest[0], bot.command.vx);
      }
    });
    assertEquals(2.0, bot.pose.getX(), 0.03);
    assertTrue(slowest[0] > 1.9, "slowest over the join: " + slowest[0]);
  }

  /** Without a path to take its speed, the drivetrain would keep the last velocity for as long as the command runs. */
  @Test
  void aPathThatEndsMovingStopsBeforeACommandAndAtTheEnd(@TempDir File dir) throws IOException {
    path(dir, "In", -2, 0, 0, 2);
    auto(dir, "ThenShoot", "In", "shoot");
    auto(dir, "Last", "In");
    for (String name : List.of("ThenShoot", "Last")) {
      Bot bot = new Bot(START);
      List<String> log = new ArrayList<>();
      Myelin myelin = bot.myelin(dir).on("shoot", takes(new Subsystem() {}, log, "shoot", 50));
      bot.run(myelin.auto(name), 20.0);
      assertEquals(0.0, bot.command.vx, 0.0, name);
      assertEquals(0.0, bot.pose.getX(), 0.1, name);
    }
  }

  @Test
  void cancellingStopsTheStepAndTheRobot(@TempDir File dir) throws IOException {
    paths(dir);
    auto(dir, "Cycle", "Out", "shoot");
    Bot bot = new Bot(START);
    List<String> log = new ArrayList<>();
    Myelin myelin = bot.myelin(dir);
    myelin.on("shoot", takes(new Subsystem() {}, log, "shoot", 3)).on("intake", takes(new Subsystem() {}, log, "intake", 10_000));
    Command auto = myelin.auto("Cycle");
    bot.run(auto, 20.0, () -> {
      if (!log.isEmpty()) {
        bot.scheduler.cancel(auto);
      }
    });
    assertFalse(bot.scheduler.isScheduled(auto));
    assertEquals(List.of("intake", "intake cut"), log);
    assertEquals(0.0, bot.command.vx, 0.0);
    assertTrue(bot.pose.getX() < -0.5, "stopped part way");
  }

  @Test
  void aStepWithNothingToRunFailsAtBoot(@TempDir File dir) throws IOException {
    paths(dir);
    auto(dir, "Cycle", "shoot", "Out");
    Bot bot = new Bot(START);
    Myelin myelin = bot.myelin(dir).on("intake", Commands.none());
    assertEquals(Set.of("shoot"), myelin.unboundEventNames());
    assertThrows(IllegalStateException.class, myelin::requireAllEventsBound);
    String said = assertThrows(IllegalStateException.class, () -> myelin.auto("Cycle")).getMessage();
    assertTrue(said.contains("auto Cycle runs \"shoot\""), said);
    assertThrows(java.util.NoSuchElementException.class, () -> myelin.auto("Cycles"));

    auto(dir, "Lost", "Gone");
    said = assertThrows(IllegalStateException.class, () -> bot.myelin(dir)).getMessage();
    assertTrue(said.contains("Lost.auto.json") && said.contains("no path file Gone.path.json"), said);
  }

  /** A file from a newer editor, or a step this version doesn't know, is never run with that step left out. */
  @Test
  void aFileItDoesNotKnowFailsAtBoot(@TempDir File dir) throws IOException {
    paths(dir);
    for (String bad : List.of(
        "{\"schema\": 2, \"steps\": []}", "{\"steps\": []}", "{\"schema\": 1}",
        "{\"schema\": 1, \"steps\": [{\"wait\": 1.0}]}",
        "{\"schema\": 1, \"steps\": [{\"path\": \"Out\", \"with\": \"shoot\"}]}")) {
      Files.writeString(dir.toPath().resolve("Bad.auto.json"), bad);
      String said = assertThrows(IllegalStateException.class, () -> PathLibrary.loadAll(dir), bad).getMessage();
      assertTrue(said.contains("Bad.auto.json"), said);
    }
  }
}
