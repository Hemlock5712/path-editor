package frc.team5712.path.plan;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.Footprint;
import frc.team5712.path.core.NumberReader;
import frc.team5712.path.core.NumberWriter;
import frc.team5712.path.core.Path;
import frc.team5712.path.core.Pose;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.core.RustLibrary;
import java.lang.foreign.Arena;
import java.lang.foreign.MemorySegment;
import java.lang.foreign.ValueLayout;
import java.util.ArrayList;
import java.util.List;

/**
 * Plans round the field's obstacles. It searches position and heading together, so it can use a gap the robot
 * only fits through at some angles. It is written in Rust ({@code rust/src/pose_planner.rs}); this
 * hands it the start and goal and wraps the finished path it sends back, so no path maths runs in Java.
 *
 * <p>One plan at a time per planner; they share its arrays.
 */
public final class PosePlanner implements Planner, AutoCloseable {
  private static final int QUERY_NUMBERS = 10;

  private final RustLibrary.Functions rust = RustLibrary.functions();
  private final Arena arena = Arena.ofShared();
  private final MemorySegment query = arena.allocate(ValueLayout.JAVA_DOUBLE, QUERY_NUMBERS);
  private final MemorySegment message = arena.allocate(RustLibrary.MESSAGE_BYTES);
  private MemorySegment out = arena.allocate(ValueLayout.JAVA_DOUBLE, RustLibrary.PATH_NUMBERS);
  private MemorySegment planner;
  private final FieldMap field;
  private final PlannerConfig config;

  /** Builds the planner for a field, a tenth of a second or so: do it at boot. */
  public PosePlanner(FieldMap field, RobotConfig robot, PlannerConfig config) {
    this.field = field;
    this.config = config;
    double[] numbers = numbers(field, robot, config);
    try (Arena once = Arena.ofConfined()) {
      planner = (MemorySegment) rust.newPlanner.invokeExact(once.allocateFrom(ValueLayout.JAVA_DOUBLE, numbers),
          (long) numbers.length, message, (long) RustLibrary.MESSAGE_BYTES);
    } catch (Throwable t) {
      throw RustLibrary.broken(t);
    }
    if (planner.equals(MemorySegment.NULL)) {
      String why = message.getString(0);
      arena.close();
      throw new IllegalArgumentException(why);
    }
  }

  @Override
  public synchronized PlanResult plan(Pose start, FieldSpeeds startVelocity, Pose goal, double endSpeed, double endTangent) {
    long t0 = System.nanoTime();
    double straight = Math.hypot(goal.xMeters() - start.xMeters(), goal.yMeters() - start.yMeters());
    double[] q = {start.xMeters(), start.yMeters(), start.headingRadians(), startVelocity.vxMetersPerSecond(),
        startVelocity.vyMetersPerSecond(), goal.xMeters(), goal.yMeters(), goal.headingRadians(), endSpeed, endTangent};
    MemorySegment.copy(q, 0, query, ValueLayout.JAVA_DOUBLE, 0, q.length);
    long count = callPlan();
    if (count < 0) {
      out = arena.allocate(ValueLayout.JAVA_DOUBLE, -count);
      count = callPlan();
    }
    if (count == 0) {
      return PlanResult.failed(message.getString(0), straight, (System.nanoTime() - t0) / 1e3);
    }
    NumberReader in = new NumberReader(out.asSlice(0, count * Double.BYTES).toArray(ValueLayout.JAVA_DOUBLE));
    boolean clear = in.next() != 0.0;
    double clearance = in.next();
    double route = in.next();
    int tightenings = in.count();
    int corners = in.count();
    List<double[]> waypoints = new ArrayList<>(corners);
    for (int i = 0; i < corners; i++) {
      waypoints.add(in.next(2));
    }
    Path path = Path.read(in);
    if (!in.atEnd()) {
      throw new IllegalStateException("the planner sent more than a path");
    }
    double micros = (System.nanoTime() - t0) / 1e3;
    return new PlanResult(path, waypoints, route, straight, tightenings, clear, clearance, micros, null);
  }

  private long callPlan() {
    try {
      return (long) rust.plan.invokeExact(alive(), query, out, out.byteSize() / Double.BYTES, message, (long) RustLibrary.MESSAGE_BYTES);
    } catch (Throwable t) {
      throw RustLibrary.broken(t);
    }
  }

  @Override
  public FieldMap field() {
    return field;
  }

  @Override
  public PlannerConfig config() {
    return config;
  }

  /**
   * The gap from the robot's outline, standing at {@code pose}, to the nearest obstacle or wall; when they overlap, minus
   * how far apart they'd have to move.
   */
  @Override
  public synchronized double clearanceMeters(Pose pose) {
    try {
      return (double) rust.clearance.invokeExact(alive(), pose.xMeters(), pose.yMeters(), pose.headingRadians());
    } catch (Throwable t) {
      throw RustLibrary.broken(t);
    }
  }

  /** Gives the planner's memory back. A robot program keeps its planner and never needs this. */
  @Override
  public synchronized void close() {
    if (planner == null) {
      return;
    }
    try {
      rust.freePlanner.invokeExact(planner);
    } catch (Throwable t) {
      throw RustLibrary.broken(t);
    }
    planner = null;
    arena.close();
  }

  private MemorySegment alive() {
    if (planner == null) {
      throw new IllegalStateException("the planner is closed");
    }
    return planner;
  }

  /** In the order {@code read_planner} (rust/src/robot_link.rs) takes them. */
  private static double[] numbers(FieldMap field, RobotConfig robot, PlannerConfig c) {
    Footprint f = c.footprint();
    NumberWriter out = new NumberWriter();
    RustLibrary.robot(out, robot);
    out.add(c.marginMeters(), c.maxMetersPerSecond(), c.maxMetersPerSecondSquared(), f.frontMeters(), f.backMeters(),
        f.leftMeters(), f.rightMeters(), field.lengthMeters(), field.widthMeters(), field.obstacles().size());
    for (ConvexPolygon o : field.obstacles()) {
      out.add(o.size());
      for (int i = 0; i < o.size(); i++) {
        out.add(o.x(i), o.y(i));
      }
    }
    return out.numbers();
  }
}
