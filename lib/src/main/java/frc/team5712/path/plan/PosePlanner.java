package frc.team5712.path.plan;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.Footprint;
import frc.team5712.path.core.Motor;
import frc.team5712.path.core.NumberReader;
import frc.team5712.path.core.Path;
import frc.team5712.path.core.Pose;
import frc.team5712.path.core.RobotConfig;
import java.lang.foreign.Arena;
import java.lang.foreign.FunctionDescriptor;
import java.lang.foreign.Linker;
import java.lang.foreign.MemoryLayout;
import java.lang.foreign.MemorySegment;
import java.lang.foreign.SymbolLookup;
import java.lang.foreign.ValueLayout;
import java.lang.invoke.MethodHandle;
import java.util.ArrayList;
import java.util.List;

/**
 * The planner that searches position and heading together. It is written in Rust ({@code rust/src/pose_planner.rs}); this
 * hands it the start and goal and wraps the finished path it sends back, so no path maths runs in Java.
 *
 * <p>It needs the {@code myelin_core} library: the file named by the {@code myelin.library} system property, or one on
 * {@code java.library.path}, where a robot project puts the vendordep's. {@link #missing} says whether it is there.
 *
 * <p>One plan at a time per planner; they share its arrays.
 */
public final class PosePlanner implements Planner, AutoCloseable {
  /** Names the library's file, instead of looking for it on {@code java.library.path}. */
  public static final String LIBRARY_PROPERTY = "myelin.library";

  /** Matches {@code LAYOUT} in rust/src/robot_link.rs. */
  private static final int LAYOUT = 1;

  private static final int QUERY_NUMBERS = 10;
  private static final int MESSAGE_BYTES = 512;

  private final Arena arena = Arena.ofShared();
  private final MemorySegment query = arena.allocate(ValueLayout.JAVA_DOUBLE, QUERY_NUMBERS);
  private final MemorySegment message = arena.allocate(MESSAGE_BYTES);
  private MemorySegment out = arena.allocate(ValueLayout.JAVA_DOUBLE, 16384); // a 50 m path takes about 9,000
  private MemorySegment planner;
  private final FieldMap field;
  private final PlannerConfig config;

  private static String missing;
  private static boolean looked;

  /** Why the library can't be used on this computer, or null when it can. */
  public static synchronized String missing() {
    if (!looked) {
      looked = true;
      try {
        Library.PLAN.type(); // loads it
      } catch (LinkageError | RuntimeException e) {
        Throwable cause = e instanceof ExceptionInInitializerError && e.getCause() != null ? e.getCause() : e;
        missing = String.valueOf(cause.getMessage());
      }
    }
    return missing;
  }

  /** Builds the planner for a field, a tenth of a second or so: do it at boot. */
  public PosePlanner(FieldMap field, RobotConfig robot, PlannerConfig config) {
    this.field = field;
    this.config = config;
    double[] numbers = numbers(field, robot, config);
    try (Arena once = Arena.ofConfined()) {
      planner = (MemorySegment) Library.NEW.invokeExact(once.allocateFrom(ValueLayout.JAVA_DOUBLE, numbers),
          (long) numbers.length, message, (long) MESSAGE_BYTES);
    } catch (Throwable t) {
      throw broken(t);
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
      return PlanResult.failed(message.getString(0), 0.0, 0.0, straight, (System.nanoTime() - t0) / 1e3);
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
    return new PlanResult(path, waypoints, route, straight, 0.0, 0.0, tightenings, clear, clearance, micros, 0.0, 0.0,
        micros, null);
  }

  private long callPlan() {
    try {
      return (long) Library.PLAN.invokeExact(alive(), query, out, out.byteSize() / Double.BYTES, message, (long) MESSAGE_BYTES);
    } catch (Throwable t) {
      throw broken(t);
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
      return (double) Library.CLEARANCE.invokeExact(alive(), pose.xMeters(), pose.yMeters(), pose.headingRadians());
    } catch (Throwable t) {
      throw broken(t);
    }
  }

  /** Gives the planner's memory back. A robot program keeps its planner and never needs this. */
  @Override
  public synchronized void close() {
    if (planner == null) {
      return;
    }
    try {
      Library.FREE.invokeExact(planner);
    } catch (Throwable t) {
      throw broken(t);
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

  private static RuntimeException broken(Throwable t) {
    if (t instanceof Error e) {
      throw e;
    }
    return t instanceof RuntimeException r ? r : new IllegalStateException(t);
  }

  /** In the order {@code read_planner} takes them. */
  private static double[] numbers(FieldMap field, RobotConfig r, PlannerConfig c) {
    Motor m = r.driveMotor();
    Footprint f = c.footprint();
    double[] fixed = {r.massKg(), r.momentOfInertiaKgM2(), r.moduleRadiusMeters(), r.wheelRadiusMeters(), r.driveGearRatio(),
        m.nominalVolts(), m.stallTorqueNewtonMeters(), m.stallCurrentAmps(), m.freeSpeedRadPerSec(), r.driveMotorCount(),
        r.statorCurrentLimitAmps(), r.frictionCoefficient(), r.maxWheelMetersPerSecond(), r.maxAngularRadPerSec(),
        r.maxAngularRadPerSecSquared(), r.centerOfMassHeightMeters(), r.tipDistanceMeters(), r.tractionShare(),
        c.bumperLengthMeters(), c.bumperWidthMeters(), c.marginMeters(), c.arcStepRadians(), c.maxRefits(),
        c.checkStepMeters(), c.maxMetersPerSecond(), c.maxMetersPerSecondSquared(), f.frontMeters(), f.backMeters(),
        f.leftMeters(), f.rightMeters(), field.lengthMeters(), field.widthMeters(), field.obstacles().size()};
    int size = fixed.length + field.obstacles().stream().mapToInt(o -> 1 + 2 * o.size()).sum();
    double[] out = java.util.Arrays.copyOf(fixed, size);
    int at = fixed.length;
    for (ConvexPolygon o : field.obstacles()) {
      out[at++] = o.size();
      for (int i = 0; i < o.size(); i++) {
        out[at++] = o.x(i);
        out[at++] = o.y(i);
      }
    }
    return out;
  }

  /** The library's functions, found on first use. */
  private static final class Library {
    static final MethodHandle NEW;
    static final MethodHandle FREE;
    static final MethodHandle PLAN;
    static final MethodHandle CLEARANCE;

    private static final Linker LINKER = Linker.nativeLinker();

    static {
      SymbolLookup library = open();
      ValueLayout.OfDouble number = ValueLayout.JAVA_DOUBLE;
      ValueLayout.OfLong size = ValueLayout.JAVA_LONG;
      MemoryLayout pointer = ValueLayout.ADDRESS;
      int layout;
      try {
        layout = (int) function(library, "myelin_layout", FunctionDescriptor.of(ValueLayout.JAVA_INT)).invokeExact();
      } catch (Throwable t) {
        throw broken(t);
      }
      if (layout != LAYOUT) {
        throw new UnsatisfiedLinkError("the myelin_core library has layout " + layout + ", this jar needs " + LAYOUT);
      }
      NEW = function(library, "myelin_planner_new", FunctionDescriptor.of(pointer, pointer, size, pointer, size));
      FREE = function(library, "myelin_planner_free", FunctionDescriptor.ofVoid(pointer));
      PLAN = function(library, "myelin_plan", FunctionDescriptor.of(size, pointer, pointer, pointer, size, pointer, size));
      CLEARANCE = function(library, "myelin_clearance", FunctionDescriptor.of(number, pointer, number, number, number));
    }

    @SuppressWarnings("restricted") // the robot program runs with --enable-native-access=ALL-UNNAMED
    private static SymbolLookup open() {
      String file = System.getProperty(LIBRARY_PROPERTY);
      if (file != null) {
        return SymbolLookup.libraryLookup(java.nio.file.Path.of(file), Arena.global());
      }
      System.loadLibrary("myelin_core");
      return SymbolLookup.loaderLookup();
    }

    @SuppressWarnings("restricted")
    private static MethodHandle function(SymbolLookup library, String name, FunctionDescriptor type) {
      return LINKER.downcallHandle(library.findOrThrow(name), type);
    }
  }
}
