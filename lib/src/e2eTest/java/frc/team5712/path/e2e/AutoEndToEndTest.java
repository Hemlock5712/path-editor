package frc.team5712.path.e2e;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.myelin.Myelin;
import frc.team5712.path.core.FieldFrame;
import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.PathSample;
import frc.team5712.path.core.Pose;
import java.io.File;
import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.TestFactory;
import org.wpilib.command3.Command;
import org.wpilib.command3.Mechanism;
import org.wpilib.command3.Scheduler;

/**
 * An auto built in the editor (editor/app/e2e-author) and run from its file, on red and on both blue flips: the steps
 * run in order, each command holds the robot still for as long as the editor was told, and the whole of it takes the
 * time the editor showed.
 */
class AutoEndToEndTest {
  private static final Path DIR = Path.of(System.getProperty("e2e.dir", "../e2e/out"));
  /** How far the robot's total may be from the editor's: one loop for each of the 4 steps, and 0.05 s of settling. */
  private static final double TOTAL_SECONDS = 4 * Tolerances.LOOP_SECONDS + 0.05;

  @TestFactory
  Stream<DynamicTest> everyAutoTakesTheTimeTheEditorShowed() throws IOException {
    SimDrive.enableRobot();
    Preview preview = Preview.read(DIR.resolve("preview.json"));
    assertFalse(preview.autos().isEmpty(), "the suite has an auto");
    return preview.autos().stream().flatMap(auto -> Stream.of(FieldFrame.RED, FieldFrame.BLUE_HALF_TURN, FieldFrame.BLUE_MIRROR)
        .map(frame -> DynamicTest.dynamicTest(auto.name() + ", " + frame, () -> run(auto, frame))));
  }

  private static void run(Preview.AutoPreview auto, FieldFrame frame) {
    Scheduler scheduler = Scheduler.createIndependentScheduler();
    Mechanism mechanism = new Mechanism() {
      @Override
      public Scheduler getRegisteredScheduler() {
        return scheduler;
      }
    };
    double[] clock = {0.0};
    SimDrive[] drive = new SimDrive[1];
    List<String> ran = new ArrayList<>();
    List<Double> fastest = new ArrayList<>();
    File paths = DIR.resolve("robot-project/src/main/deploy/paths").toFile();
    Myelin loaded = EndToEndRun.withSuiteSettings(Myelin.load(paths, mechanism, () -> drive[0].measuredPose(), p -> {},
            () -> drive[0].measuredVelocity(), v -> drive[0].command(v)))
        .withClock(() -> clock[0])
        .withAlliance(() -> frame == FieldFrame.RED);
    Myelin myelin = frame == FieldFrame.BLUE_MIRROR ? loaded.withMirroredField() : loaded;
    for (String name : myelin.eventNames()) {
      double takes = auto.seconds().getOrDefault(name, 0.0);
      myelin.on(name, Command.noRequirements(co -> {
        if (takes == 0.0) {
          return; // a path's event
        }
        ran.add(name);
        double from = clock[0];
        double top = 0.0;
        while (clock[0] - from < takes) {
          co.yield();
          top = Math.max(top, clock[0] - from > 0.2 ? drive[0].trueSpeed() : 0.0);
        }
        fastest.add(top);
      }).named(name));
    }

    String firstPath = auto.steps().stream().filter(myelin.pathNames()::contains).findFirst().orElseThrow();
    PathSample start = myelin.path(firstPath).sample(0.0);
    drive[0] = new SimDrive(frame.fromRed(new Pose(start.xMeters(), start.yMeters(), start.headingRadians())),
        frame.fromRed(new FieldSpeeds(0.0, 0.0, 0.0)), auto.name().hashCode());
    Command command = myelin.auto(auto.name());
    scheduler.schedule(command);
    double end = Double.NaN;
    for (int k = 0; Double.isNaN(end) && k * Tolerances.LOOP_SECONDS < auto.total() + 3.0; k++) {
      clock[0] = k * Tolerances.LOOP_SECONDS;
      drive[0].advanceTo(clock[0]);
      scheduler.run();
      if (!scheduler.isScheduledOrRunning(command)) {
        end = clock[0];
      }
    }
    System.out.printf("AUTO %s %s: editor %.2f s, robot %.2f s%n", auto.name(), frame, auto.total(), end);
    assertEquals(auto.steps().stream().filter(auto.seconds()::containsKey).toList(), ran, "the commands, in order");
    assertTrue(fastest.stream().allMatch(v -> v < 0.05), "still while a command runs: " + fastest);
    assertEquals(auto.total(), end, TOTAL_SECONDS, "the editor's total and the robot's");
  }
}
