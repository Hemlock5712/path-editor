package frc.team5712.myelin;

import java.util.List;
import org.wpilib.telemetry.Telemetry;
import org.wpilib.telemetry.TelemetryTable;

/**
 * Logs what an auto is doing, under {@code /Telemetry/PathFollower/}, only when it changes:
 *
 * <ul>
 *   <li>Auto: the running auto's name, "" when none;
 *   <li>AutoSteps: its steps in order, "path: ToReef" or "command: Shoot", once at the start;
 *   <li>AutoStep: the step running now, "" when none;
 *   <li>AutoStepsStarted and AutoStepsEnded: how many have. A step cut short is started and never ended.
 * </ul>
 *
 * One step can end and the next start in the same loop, and AdvantageKit keeps only a loop's last value: the counts still
 * say when each one started and ended.
 */
final class AutoTelemetry {
  private static final TelemetryTable TABLE = Telemetry.getTable("PathFollower");

  private final String autoName;
  private final String[] steps;

  AutoTelemetry(String autoName, List<AutoFile.Step> steps) {
    this.autoName = autoName;
    this.steps = steps.stream().map(s -> s.path() != null ? "path: " + s.path() : "command: " + s.command())
        .toArray(String[]::new);
  }

  /** Step {@code i} (from 0) starts. The first one starts the auto. */
  void started(int i) {
    if (i == 0) {
      TABLE.log("AutoSteps", steps);
      TABLE.log("AutoStepsEnded", 0);
      TABLE.log("Auto", autoName);
    }
    TABLE.log("AutoStepsStarted", i + 1);
    TABLE.log("AutoStep", steps[i]);
  }

  /** Step {@code i} ran to its end. The last one ends the auto. */
  void ended(int i) {
    TABLE.log("AutoStepsEnded", i + 1);
    TABLE.log("AutoStep", "");
    if (i + 1 == steps.length) {
      TABLE.log("Auto", "");
    }
  }

  /** The auto was cut short. */
  void stopped() {
    TABLE.log("AutoStep", "");
    TABLE.log("Auto", "");
  }
}
