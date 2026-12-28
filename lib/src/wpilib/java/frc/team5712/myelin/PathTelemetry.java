package frc.team5712.myelin;

import frc.team5712.path.core.PathSample;
import frc.team5712.path.core.Pose;
import frc.team5712.path.follow.PathFollower;
import frc.team5712.path.plan.PlanResult;
import java.util.ArrayList;
import java.util.List;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.telemetry.Telemetry;
import org.wpilib.telemetry.TelemetryTable;

/**
 * Logs a follower's state each loop (watch it in AdvantageScope, or live over the path in the editor).
 * WPILib publishes Telemetry under /Telemetry in NetworkTables, so for a path named ToReef:
 *
 * <ul>
 *   <li>{@code /Telemetry/Path/ToReef/}, each loop: Phase, Progress (m), Remaining (m), CrossTrack (m),
 *       AlongTrack (m, ahead of the plan's schedule), HeadingError (rad), Speed and PlannedSpeed (m/s),
 *       Omega and PlannedOmega (rad/s), Elapsed (s), Reference and Goal (Pose2d structs, field frame);
 *       EventsFired (this run, in order) as they fire;
 *   <li>{@code /Telemetry/Path/ToReef/}, once per start: Plan (the planned path every 5 cm and its end, as
 *       {@link PlanSample} structs, in the field frame the robot runs it in), PlanPoses (its poses alone, which
 *       AdvantageScope draws as a trajectory), PlanEvents and PlanEventMeters (the path's events and where they
 *       are), PlanSeconds, and PathHash and RobotHash (which version of the files drove, {@link FileHash});
 *   <li>{@code /Telemetry/Path/<name>/}, for an on-the-fly path, at each plan: PlanOk, PlanMicros, Replans,
 *       MinClearance, PlanClear, PlanFailure ({@link #plan}). It has no path file, so FieldHash (the field.json it
 *       planned round) goes out in place of PathHash, and the route itself is in Plan;
 *   <li>{@code /Telemetry/PathFollower/}: Active (the running path's name, "" when none), Runs (how many
 *       paths have been started since boot), LastEvent and EventsFired, shared by every follow command. An auto's
 *       steps are there too ({@link AutoTelemetry}).
 * </ul>
 */
final class PathTelemetry {
  private static final TelemetryTable SHARED = Telemetry.getTable("PathFollower");

  private static int runs;

  private final TelemetryTable table;
  private final String pathName;
  private final MyelinBase<?, ?, ?> myelin;
  private final boolean drawn;
  private final List<String> fired = new ArrayList<>();
  /** The last planning, for an on-the-fly path. */
  private PlanResult planned;
  private int replans;

  /**
   * Telemetry for the path named {@code pathName}, under Path/&lt;pathName&gt;.
   *
   * @param myelin whose files' hashes are logged, and whose listeners are told
   * @param drawn true for a path file, false for a path planned on the fly
   */
  public PathTelemetry(String pathName, MyelinBase<?, ?, ?> myelin, boolean drawn) {
    this.pathName = pathName;
    this.myelin = myelin;
    this.drawn = drawn;
    this.table = Telemetry.getTable("Path/" + pathName);
  }

  /** Plan samples every this many metres (a 5 m path is about 7 kB with its poses, once per start). */
  private static final double PLAN_STEP_METERS = 0.05;

  /**
   * A path command started, before its plan goes out; a re-plan isn't a new run. AdvantageKit keeps only a loop's last
   * value, so when one path ends and another of the same name starts in one loop, Active doesn't change and this does.
   */
  public void run() {
    SHARED.log("Runs", ++runs);
  }

  /** The path started (call after the follower's start), or was planned again: publishes its plan, then {@link #begin()}. */
  public void begin(PathFollower f) {
    var path = f.path();
    var frame = f.frame();
    int n = Math.max(1, (int) Math.ceil(path.lengthMeters() / PLAN_STEP_METERS));
    PlanSample[] plan = new PlanSample[n + 1];
    Pose2d[] poses = new Pose2d[n + 1];
    for (int i = 0; i <= n; i++) {
      PathSample p = path.sample(Math.min(path.lengthMeters(), i * PLAN_STEP_METERS));
      poses[i] = Conversions.toPose2d(frame.fromRed(new Pose(p.xMeters(), p.yMeters(), p.headingRadians())));
      plan[i] = new PlanSample(p.s(), poses[i], p.seconds(), p.metersPerSecond());
    }
    table.log("Plan", plan, PlanSample.struct);
    table.log("PlanPoses", poses, Pose2d.struct);
    String[] events = f.eventNames().toArray(String[]::new);
    table.log("PlanEvents", events);
    table.log("PlanEventMeters", f.eventMeters());
    table.log("PlanSeconds", path.totalTimeSeconds());
    PathLibrary library = myelin.library;
    if (drawn) {
      table.log("PathHash", library.pathHash(pathName));
    } else {
      table.log("FieldHash", library.fieldHash());
    }
    table.log("RobotHash", library.robotHash());
    begin();
    if (myelin.planListener != null) {
      myelin.planListener.accept(new PathPlan(pathName, plan, poses, events, f.eventMeters(), path.totalTimeSeconds(),
          library.filesOf(drawn ? pathName : null), replans, planned == null ? Double.NaN : planned.minClearanceMeters(), ""));
    }
  }

  /** The path started: it becomes the active one and its fired events start over. */
  public void begin() {
    fired.clear();
    String[] none = new String[0];
    table.log("EventsFired", none);
    SHARED.log("Active", pathName);
    SHARED.log("EventsFired", none);
  }

  /** An event fired. */
  public void event(String name) {
    fired.add(name);
    String[] all = fired.toArray(String[]::new);
    table.log("EventsFired", all);
    SHARED.log("EventsFired", all);
    SHARED.log("LastEvent", name);
  }

  /** The path ended (finished or cancelled): no path is active. */
  public void end() {
    SHARED.log("Active", "");
    if (myelin.planListener != null) {
      myelin.planListener.accept(PathPlan.none(planned == null || planned.ok() ? "" : failure(planned)));
    }
  }

  /**
   * An on-the-fly path was planned (or re-planned): PlanOk, PlanMicros, Replans, MinClearance (m, bumpers to the
   * nearest obstacle or wall along the plan), PlanClear and PlanFailure ("" when it planned).
   */
  public void plan(PlanResult r, int replans) {
    this.planned = r;
    this.replans = replans;
    table.log("PlanOk", r.ok());
    table.log("PlanMicros", r.totalMicros());
    table.log("Replans", replans);
    table.log("MinClearance", r.ok() ? r.minClearanceMeters() : Double.NaN);
    table.log("PlanClear", r.ok() && r.clear());
    table.log("PlanFailure", failure(r));
  }

  private static String failure(PlanResult r) {
    return r.failure() == null ? "" : r.failure();
  }

  /** One loop. Call it after the loop's events ({@link #event}). */
  public void log(PathFollower f) {
    table.log("Phase", f.phase().name());
    table.log("Progress", f.progressMeters());
    table.log("Remaining", f.remainingMeters());
    table.log("CrossTrack", f.crossTrackMeters());
    table.log("AlongTrack", f.alongTrackMeters());
    table.log("HeadingError", f.headingErrorRadians());
    table.log("Speed", f.measuredMetersPerSecond());
    table.log("PlannedSpeed", f.plannedMetersPerSecond());
    table.log("Omega", f.measuredOmegaRadPerSec());
    table.log("PlannedOmega", f.plannedOmegaRadPerSec());
    table.log("Elapsed", f.elapsedSeconds());
    table.log("Reference", Conversions.toPose2d(f.reference()), Pose2d.struct);
    table.log("Goal", Conversions.toPose2d(f.goal()), Pose2d.struct);
    if (myelin.statusListener != null) {
      myelin.statusListener.accept(new PathStatus(runs, f.phase(), f.progressMeters(), f.remainingMeters(),
          f.crossTrackMeters(), f.alongTrackMeters(), f.headingErrorRadians(), f.measuredMetersPerSecond(),
          f.plannedMetersPerSecond(), f.measuredOmegaRadPerSec(), f.plannedOmegaRadPerSec(), f.elapsedSeconds(),
          fired.size(), Conversions.toPose2d(f.reference()), Conversions.toPose2d(f.goal())));
    }
  }
}
