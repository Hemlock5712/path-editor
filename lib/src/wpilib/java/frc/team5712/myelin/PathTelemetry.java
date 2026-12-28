package frc.team5712.myelin;

import frc.team5712.path.core.FieldFrame;
import frc.team5712.path.core.Path;
import frc.team5712.path.core.PathSample;
import frc.team5712.path.core.Pose;
import frc.team5712.path.follow.PathFollower;
import frc.team5712.path.plan.PlanResult;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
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
 *   <li>{@code /Telemetry/Path/ToReef/}, once per start, over its first few loops: Plan (the planned path every
 *       5 cm and its end, as {@link PlanSample} structs, in the field frame the robot runs it in), PlanPoses (its
 *       poses alone, which AdvantageScope draws as a trajectory), PlanEvents and PlanEventMeters (the path's events and where they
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
  private static int runs;

  private final TelemetryTable table;
  private final TelemetryTable shared;
  private final String pathName;
  private final MyelinBase<?, ?, ?> myelin;
  private final boolean drawn;
  private final List<String> fired = new ArrayList<>();
  /** The last planning, for an on-the-fly path. */
  private PlanResult planned;
  private int replans;
  /** A drawn path's plan in each frame it can run in. */
  private final Map<FieldFrame, Plan> ready = new EnumMap<>(FieldFrame.class);
  /** What the last start has yet to log, one part a loop. */
  private final ArrayDeque<Runnable> later = new ArrayDeque<>();
  private boolean startedThisLoop;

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
    this.table = Telemetry.getTable(myelin.tables + "Path/" + pathName);
    this.shared = Telemetry.getTable(myelin.tables + "PathFollower");
  }

  /** Plan samples every this many metres (a 5 m path is about 7 kB with its poses, once per start). */
  private static final double PLAN_STEP_METERS = 0.05;

  /**
   * A path command started, before its plan goes out; a re-plan isn't a new run. AdvantageKit keeps only a loop's last
   * value, so when one path ends and another of the same name starts in one loop, Active doesn't change and this does.
   */
  public void run() {
    if (!myelin.tables.equals(WarmUp.TABLES)) {
      runs++;
    }
    shared.log("Runs", runs);
  }

  /** What a start logs once, worked out for one alliance's frame. */
  private record Plan(PlanSample[] samples, Pose2d[] poses, String[] events, double[] eventMeters, double seconds) {
    static Plan of(PathFollower f, FieldFrame frame) {
      Path path = f.path();
      int n = Math.max(1, (int) Math.ceil(path.lengthMeters() / PLAN_STEP_METERS));
      PlanSample[] samples = new PlanSample[n + 1];
      Pose2d[] poses = new Pose2d[n + 1];
      for (int i = 0; i <= n; i++) {
        PathSample p = path.sample(Math.min(path.lengthMeters(), i * PLAN_STEP_METERS));
        poses[i] = Conversions.toPose2d(frame.fromRed(new Pose(p.xMeters(), p.yMeters(), p.headingRadians())));
        samples[i] = new PlanSample(p.s(), poses[i], p.seconds(), p.metersPerSecond());
      }
      return new Plan(samples, poses, f.eventNames().toArray(String[]::new), f.eventMeters(), path.totalTimeSeconds());
    }
  }

  /** A drawn path's command was built: works out what its start logs, for both alliances, so the start doesn't have to. */
  public void prepare(PathFollower f) {
    ready.clear();
    for (FieldFrame frame : List.of(FieldFrame.RED, myelin.blueFrame)) {
      ready.put(frame, Plan.of(f, frame));
    }
  }

  /**
   * The path started (call after the follower's start), or was planned again. Robot code's listener gets the plan now. The
   * log gets it over the next three loops: opening a path's entries all at once was most of a start's time.
   */
  public void begin(PathFollower f) {
    Plan known = drawn ? ready.get(f.frame()) : null; // none if the field was mirrored since the command was built
    Plan plan = known != null ? known : Plan.of(f, f.frame());
    begin();
    later.clear();
    later.add(() -> table.log("Plan", plan.samples, PlanSample.struct));
    later.add(() -> table.log("PlanPoses", plan.poses, Pose2d.struct));
    later.add(() -> {
      table.log("PlanEvents", plan.events);
      table.log("PlanEventMeters", plan.eventMeters);
      table.log("PlanSeconds", plan.seconds);
      PathLibrary library = myelin.library;
      if (drawn) {
        table.log("PathHash", library.pathHash(pathName));
      } else {
        table.log("FieldHash", library.fieldHash());
      }
      table.log("RobotHash", library.robotHash());
    });
    startedThisLoop = true;
    if (myelin.planListener != null) {
      myelin.planListener.accept(new PathPlan(pathName, plan.samples, plan.poses, plan.events, plan.eventMeters, plan.seconds,
          myelin.library.filesOf(drawn ? pathName : null), replans, planned == null ? Double.NaN : planned.minClearanceMeters(), ""));
    }
  }

  /** The path started: it becomes the active one and its fired events start over. */
  public void begin() {
    fired.clear();
    String[] none = new String[0];
    table.log("EventsFired", none);
    shared.log("Active", pathName);
    shared.log("EventsFired", none);
  }

  /** An event fired. */
  public void event(String name) {
    fired.add(name);
    String[] all = fired.toArray(String[]::new);
    table.log("EventsFired", all);
    shared.log("EventsFired", all);
    shared.log("LastEvent", name);
  }

  /** The path ended (finished or cancelled): no path is active. */
  public void end() {
    later.forEach(Runnable::run);
    later.clear();
    shared.log("Active", "");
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
    if (!startedThisLoop && !later.isEmpty()) {
      later.remove().run();
    }
    startedThisLoop = false;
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
