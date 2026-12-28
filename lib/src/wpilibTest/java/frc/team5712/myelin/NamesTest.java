package frc.team5712.myelin;

import static frc.team5712.myelin.names.PathEditorNames.Events;
import static frc.team5712.myelin.names.PathEditorNames.Paths;
import static frc.team5712.myelin.names.PathEditorNames.Points;
import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.myelin.names.PathEditorNames;
import frc.team5712.path.core.PathEvent;
import frc.team5712.path.core.PathFile;
import frc.team5712.path.tools.FixturePaths;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.wpilib.command3.Command;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.math.geometry.Translation2d;

/** The editor's generated names: the methods that take them, and the boot check against deploy. */
class NamesTest {
  private static final String PROJECT = "{ \"schema\": 3, \"paths\": [], \"namedPoints\": [{ \"id\": \"pt-1\", \"name\": \"Score L\", \"x\": 1.5, \"y\": -2 }], "
      + "\"settings\": { \"javaPackage\": \"%s\" }, \"view\": {} }";

  /** A deploy folder matching names.PathEditorNames: SCurve with intakeDown and shoot, and the point Score L. */
  private static void deploy(File dir, String javaPackage, String... events) throws IOException {
    List<PathEvent> es = java.util.Arrays.stream(events).map(e -> PathEvent.atMeters(e, 1.0)).toList();
    PathFile.write(FixturePaths.sCurve().withEvents(es), dir.toPath().resolve("SCurve.path.json"));
    Files.writeString(dir.toPath().resolve(PathLibrary.PROJECT_FILE), String.format(PROJECT, javaPackage));
  }

  @Test
  void everyNameTakingMethodTakesTheGeneratedNames(@TempDir File dir) throws IOException {
    deploy(dir, "frc.team5712.myelin.names", "intakeDown", "shoot");
    Bot bot = new Bot(new Pose2d(0.0, 0.0, new Rotation2d(0.0)));
    Myelin myelin = bot.myelinWithField(dir);
    assertSame(myelin.path("SCurve"), myelin.path(Paths.S_CURVE));
    assertSame(myelin.path("SCurve"), myelin.follow(Paths.S_CURVE).follower().path());
    assertEquals("Pathfind to SCurve", myelin.driveToThenFollow(Paths.S_CURVE).name());
    assertEquals(new Translation2d(1.5, -2), myelin.point(Points.SCORE_L));
    assertEquals(Set.of("Score L"), myelin.pointNames());
    assertThrows(IllegalStateException.class, myelin::requireAllEventsBound);
    Command noop = Command.noRequirements(co -> {}).named("noop");
    assertSame(myelin, myelin.on(Events.INTAKE_DOWN, noop).on(Events.SHOOT, noop));
    assertEquals(Set.of(), myelin.unboundEventNames());
    assertSame(myelin, myelin.requireAllEventsBound());

    PathCommand toPoint = myelin.driveTo(Points.SCORE_L, Rotation2d.fromDegrees(90));
    assertEquals("Pathfind Score L", toPoint.name());
    bot.run(toPoint, 8.0);
    assertEquals(0.0, bot.distanceTo(new Pose2d(1.5, -2.0, Rotation2d.fromDegrees(90))), 0.02, "at the named point");
    assertEquals(90.0, bot.pose.getRotation().getDegrees(), 1.0);
  }

  @Test
  void anOlderProjectsNamedPointsBecomeReds(@TempDir File dir) throws IOException {
    deploy(dir, "frc.robot.nothing.here", "intakeDown");
    // the point is saved at (1.5, -2). Schema 2: for blue in today's frame. Schema 1: for blue with +X towards red.
    double[][] turned = {{1.5, -2}, {-1.5, 2}};
    double[][] mirrored = {{1.5, 2}, {-1.5, -2}};
    for (int schema = 1; schema <= 2; schema++) {
      Files.writeString(dir.toPath().resolve(PathLibrary.PROJECT_FILE),
          String.format(PROJECT, "frc.robot.nothing.here").replace("\"schema\": 3", "\"schema\": " + schema));
      PathLibrary lib = PathLibrary.loadAll(dir);
      assertArrayEquals(turned[schema - 1], lib.namedPoint("Score L"), 0.0);
      lib.mirrorOlderFiles();
      assertArrayEquals(mirrored[schema - 1], lib.namedPoint("Score L"), 0.0);
    }
  }

  @Test
  void aStaleGeneratedClassFailsAtLoadNamingWhatsMissing(@TempDir File dir) throws IOException {
    // the path no longer uses "shoot": names.PathEditorNames.Events.SHOOT is stale
    deploy(dir, "frc.team5712.myelin.names", "intakeDown");
    IllegalStateException e = assertThrows(IllegalStateException.class, () -> PathLibrary.loadAll(dir));
    assertTrue(e.getMessage().contains("Events.SHOOT (no path uses the event \"shoot\")"), e.getMessage());
    assertTrue(e.getMessage().contains("Save the project in Myelin"), e.getMessage());
    // the same check by hand, and no check when the project names a package with no generated class
    deploy(dir, "frc.robot.nothing.here", "intakeDown");
    PathLibrary lib = PathLibrary.loadAll(dir);
    assertThrows(IllegalStateException.class, () -> lib.requireNames(PathEditorNames.class));
  }

  @Test
  void anAutosNameIsCheckedAtLoadAndBuildsIt(@TempDir File dir) throws IOException {
    deploy(dir, "frc.team5712.myelin.autonames", "shoot");
    IllegalStateException e = assertThrows(IllegalStateException.class, () -> PathLibrary.loadAll(dir));
    assertTrue(e.getMessage().contains("Autos.TWO_SHOTS (no auto file TwoShots.auto.json)"), e.getMessage());

    Files.writeString(dir.toPath().resolve("TwoShots.auto.json"),
        "{ \"schema\": 1, \"steps\": [{ \"command\": \"shoot\" }, { \"path\": \"SCurve\" }] }");
    Myelin myelin = new Bot(new Pose2d(0.0, 0.0, new Rotation2d(0.0))).myelinWithField(dir);
    myelin.on("shoot", Command.noRequirements(co -> {}).named("shoot"));
    assertEquals("TwoShots", myelin.auto(frc.team5712.myelin.autonames.PathEditorNames.Autos.TWO_SHOTS).name());
  }
}
