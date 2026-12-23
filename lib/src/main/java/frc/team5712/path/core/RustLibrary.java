package frc.team5712.path.core;

import java.lang.foreign.Arena;
import java.lang.foreign.FunctionDescriptor;
import java.lang.foreign.Linker;
import java.lang.foreign.MemorySegment;
import java.lang.foreign.SymbolLookup;
import java.lang.foreign.ValueLayout;
import java.lang.invoke.MethodHandle;
import java.util.List;

/**
 * The {@code myelin_core} library, written in Rust ({@code rust/}): it builds every path and plans the on-the-fly ones. This
 * finds it and holds the functions {@link Path#build} and {@code PosePlanner} call; robot code needs only {@link #missing}.
 *
 * <p>It is the file named by the {@code myelin.library} system property, or one on {@code java.library.path}, where a robot
 * project puts the vendordep's.
 */
public final class RustLibrary {
  /** Names the library's file, instead of looking for it on {@code java.library.path}. */
  public static final String PROPERTY = "myelin.library";

  /** Matches {@code LAYOUT} in rust/src/robot_link.rs. */
  private static final int LAYOUT = 2;

  /** The room a call gets for a message, bytes. */
  public static final int MESSAGE_BYTES = 512;

  /** Room for most paths, doubles: a 50 m one takes about 9,000. */
  public static final int PATH_NUMBERS = 16384;

  private static String missing;
  private static Functions functions;

  private RustLibrary() {}

  /** Why the library can't be used on this computer, or null when it can. */
  public static synchronized String missing() {
    if (functions == null && missing == null) {
      try {
        functions = new Functions();
      } catch (LinkageError | RuntimeException e) {
        missing = String.valueOf(e.getMessage());
      }
    }
    return missing;
  }

  /** The library's functions. Throws, saying why and what to do, when it can't be used. */
  public static Functions functions() {
    Functions f = functions; // once set it never changes, and its fields are final
    if (f != null) {
      return f;
    }
    if (missing() != null) {
      throw new IllegalStateException("Myelin can't build paths: its Rust library (myelin_core) didn't load on "
          + System.getProperty("os.name") + " " + System.getProperty("os.arch") + ": " + missing
          + ". In a robot project, replace the whole vendordeps/Myelin.json, not only its version, and build again.");
    }
    return functions;
  }

  /** Each call's arguments are in rust/src/robot_link.rs. */
  public static final class Functions {
    public final MethodHandle build;
    public final MethodHandle newPlanner;
    public final MethodHandle freePlanner;
    public final MethodHandle plan;
    public final MethodHandle clearance;

    private Functions() {
      SymbolLookup library = open();
      ValueLayout.OfDouble number = ValueLayout.JAVA_DOUBLE;
      ValueLayout.OfLong size = ValueLayout.JAVA_LONG;
      ValueLayout pointer = ValueLayout.ADDRESS;
      int layout;
      try {
        layout = (int) function(library, "myelin_layout", FunctionDescriptor.of(ValueLayout.JAVA_INT)).invokeExact();
      } catch (Throwable t) {
        throw broken(t);
      }
      if (layout != LAYOUT) {
        throw new UnsatisfiedLinkError("the myelin_core library has layout " + layout + ", this jar needs " + LAYOUT);
      }
      build = function(library, "myelin_build", FunctionDescriptor.of(size, pointer, size, pointer, size, pointer, size));
      newPlanner = function(library, "myelin_planner_new", FunctionDescriptor.of(pointer, pointer, size, pointer, size));
      freePlanner = function(library, "myelin_planner_free", FunctionDescriptor.ofVoid(pointer));
      plan = function(library, "myelin_plan", FunctionDescriptor.of(size, pointer, pointer, pointer, size, pointer, size));
      clearance = function(library, "myelin_clearance", FunctionDescriptor.of(number, pointer, number, number, number));
    }

    @SuppressWarnings("restricted") // the robot program runs with --enable-native-access=ALL-UNNAMED
    private static SymbolLookup open() {
      String file = System.getProperty(PROPERTY);
      if (file != null) {
        return SymbolLookup.libraryLookup(java.nio.file.Path.of(file), Arena.global());
      }
      System.loadLibrary("myelin_core");
      return SymbolLookup.loaderLookup();
    }

    @SuppressWarnings("restricted")
    private static MethodHandle function(SymbolLookup library, String name, FunctionDescriptor type) {
      return Linker.nativeLinker().downcallHandle(library.findOrThrow(name), type);
    }
  }

  /** What a call threw, to throw on. */
  public static RuntimeException broken(Throwable t) {
    if (t instanceof Error e) {
      throw e;
    }
    return t instanceof RuntimeException r ? r : new IllegalStateException(t);
  }

  /** Builds a path; throws {@link IllegalArgumentException} with Rust's reason when it can't. Any thread may call it. */
  static NumberReader build(PathSpec spec, RobotConfig robot, double gridMeters, double startCurvature) {
    Functions rust = functions();
    NumberWriter in = new NumberWriter();
    robot(in, robot);
    in.add(gridMeters, startCurvature);
    spec(in, spec);
    try (Arena arena = Arena.ofConfined()) {
      MemorySegment numbers = arena.allocateFrom(ValueLayout.JAVA_DOUBLE, in.numbers());
      MemorySegment message = arena.allocate(MESSAGE_BYTES);
      long room = PATH_NUMBERS;
      while (true) {
        MemorySegment out = arena.allocate(ValueLayout.JAVA_DOUBLE, room);
        long count = (long) rust.build.invokeExact(numbers, (long) in.count(), out, room, message, (long) MESSAGE_BYTES);
        if (count > 0) {
          return new NumberReader(out.asSlice(0, count * Double.BYTES).toArray(ValueLayout.JAVA_DOUBLE));
        }
        if (count == 0) {
          throw new IllegalArgumentException(message.getString(0));
        }
        room = -count;
      }
    } catch (Throwable t) {
      throw broken(t);
    }
  }

  /** In the order {@code read_robot} (rust/src/numbers.rs) takes them. */
  public static void robot(NumberWriter out, RobotConfig r) {
    Motor m = r.driveMotor();
    out.add(r.massKg(), r.momentOfInertiaKgM2(), r.moduleRadiusMeters(), r.wheelRadiusMeters(), r.driveGearRatio(),
        m.nominalVolts(), m.stallTorqueNewtonMeters(), m.stallCurrentAmps(), m.freeSpeedRadPerSec(), r.driveMotorCount(),
        r.statorCurrentLimitAmps(), r.frictionCoefficient(), r.maxWheelMetersPerSecond(), r.maxAngularRadPerSec(),
        r.maxAngularRadPerSecSquared(), r.centerOfMassHeightMeters(), r.tipDistanceMeters(), r.tractionShare());
  }

  /** In the order {@code read_spec} (rust/src/numbers.rs) takes them. */
  private static void spec(NumberWriter out, PathSpec p) {
    out.add(p.maxMetersPerSecond(), p.maxMetersPerSecondSquared(), p.startMetersPerSecond(), p.endMetersPerSecond(),
        p.headingMode() == HeadingMode.HOLD ? 1 : 0);
    List<Waypoint> waypoints = p.waypoints();
    out.add(waypoints.size());
    for (Waypoint w : waypoints) {
      out.add(w.xMeters(), w.yMeters(), w.tangentRadians(), w.tangentScale(), w.headingRadians());
    }
    out.add(p.rotationTargets().size());
    for (RotationTarget t : p.rotationTargets()) {
      out.add(t.waypoint(), t.meters(), t.headingRadians());
    }
    out.add(p.facePointZones().size());
    for (FacePointZone z : p.facePointZones()) {
      out.add(z.fromWaypoint(), z.toWaypoint(), z.point().x(), z.point().y(), z.blendMeters());
    }
    out.add(p.constraintZones().size());
    for (ConstraintZone z : p.constraintZones()) {
      out.add(z.fromWaypoint(), z.toWaypoint(), z.maxMetersPerSecond(), z.maxMetersPerSecondSquared());
    }
  }
}
