package frc.team5712.path.core;

/**
 * Speed along the path as a function of distance: the fastest the robot can drive the path without
 * breaking any limit, from a forward pass (how fast it can get) and a backward pass (how fast it can
 * still stop or slow in time), both O(N) on a uniform grid of about {@link #DEFAULT_GRID_METERS}.
 *
 * <p><b>In plain words.</b> How fast the robot may go at every point of the path. One pass runs forward from the
 * start ("how fast can it be going by here?"), one runs backward from the end ("can it still slow down in time?"),
 * and the plan is the slower of the two everywhere. Speeding up, braking, cornering and turning all share one grip
 * budget, the same traction limit as Precision-Drive's AccelerationLimiter. This is worth reading: the two passes
 * are the idea. The model and the step below are the detail.
 *
 * <h2>The model</h2>
 *
 * The robot is a rigid body of mass m and yaw inertia I, with its wheels a distance r from the centre.
 * Driving the path at speed v with tangential acceleration a, it needs a sideways acceleration
 * {@code v²κ}, and its planned spin {@code ω = v·θ'} needs an angular acceleration
 * {@code α = a·θ' + v²·θ''} (θ' and θ'' are the heading profile's derivatives along s). Spinning up at α
 * makes each wheel push as if accelerating by {@code c·α} more, with {@code c = I/(m·r)}. Limits:
 *
 * <ul>
 *   <li><b>Grip.</b> With the drive push {@code F = √(a² + (v²κ)²)}, the spin push {@code T = c·|α|} and
 *       the traction limit A: {@code F² + T² ≤ A²} and {@code F + T ≤ (1 + √2)/2 · A}. That is what four
 *       wheels on a square can give when each pushes the way that helps most (checked wheel by wheel in
 *       rust/src/profile.rs).
 *   <li><b>Motors</b>, speeding up: the treads' rolling push {@code a + c·|α|} (an average wheel's) is at most what the
 *       motors give at the fastest wheel's speed {@code v·(1 + r·|θ'|)}: full voltage minus back-EMF,
 *       capped by the stator limit. The sideways {@code v²κ} comes from tyre side-grip, not torque.
 *       Slowing down, back-EMF helps, so only the stator limit binds.
 *   <li><b>Wheel speed</b>: the fastest wheel rolls at {@code v + r·|ω|}, so
 *       {@code v ≤ v_wheel / (1 + r·|θ'|)}. Planned spin takes speed away from translation.
 *   <li><b>Caps</b>: the path's and each zone's speed and acceleration, the robot's spin cap
 *       {@code v·|θ'| ≤ ω_max} and spin acceleration cap {@code |a·θ' + v²·θ''| ≤ α_max}, and the start
 *       and end speeds. A turn that needs more time than the translation slows the translation down:
 *       the heading is tied to s, and the plan simply takes longer to cover s. A zone caps every grid point of every
 *       cell it overlaps, so the speed is already down when the zone starts.
 * </ul>
 *
 * <p>Each limit is a line or a quadratic in a, so the largest |a| has a closed form. α keeps its sign: a turn that
 * is easing off by itself leaves more for the drive. The ceiling is the speed at which the robot can hold a
 * steady speed ({@code a = 0}): {@code v² ≤ A / max(√(κ² + (cθ'')²), (|κ| + c|θ''|) / ((1 + √2)/2))}.
 *
 * <h2>The passes</h2>
 *
 * The acceleration is constant across each grid cell, which gives exact v(s) and t(s) between grid
 * points. A step must keep the limits at both of its ends, each with its own geometry and speed, and
 * the end speed depends on the step's acceleration. The step solves that by a short fixed-point
 * iteration that approaches from above and keeps the last answer from below, so the limits hold
 * at every grid point. Where the budget falls steeply with speed (a fast turn over a short hop), the
 * two rounds don't close, and the step bisects inside their bracket instead; that keeps O(N).
 * Every path gets at least {@link #MIN_CELLS} cells, so short hops are resolved too. On the fixture paths a 3 cm grid's total time is within 0.1-0.9 % of a 1 mm
 * grid's (the larger figures come from zones capping every cell they touch). Curvature is
 * continuous, so no smoothing window is needed.
 *
 * <h2>Cusps</h2>
 *
 * Where the path doubles back ({@link PathGeometry#cusps}) the robot must stop: the grid gains a point at
 * each cusp (splitting its cell in two) whose speed cap is zero, so the plan comes to rest exactly there
 * and sets off the other way. A cusp in the first or last cell, or within a cell of the previous one, gets
 * no point of its own (the robot is already near a stop there). A path without cusps keeps the uniform
 * grid, number for number.
 */
public final class VelocityProfile {
  /** Default grid spacing, metres. */
  public static final double DEFAULT_GRID_METERS = 0.03;

  /** Fewest grid cells on any path, so a short hop's turn is resolved. */
  public static final int MIN_CELLS = 16;

  private final double lengthMeters;
  private final double ds;
  private final int cells;
  /** s at each grid point, and each cell's length: uniform unless a cusp added a point. */
  private final double[] nodeS;
  private final double[] cellLength;
  private final boolean uniform;
  private final double[] velocity; // m/s at each grid point, cells + 1
  private final double[] accel; // m/s² in each cell, constant across it
  private final double[] time; // s at each grid point

  private static final java.util.concurrent.atomic.AtomicLong BUILDS =
      new java.util.concurrent.atomic.AtomicLong();

  /** How many profiles this JVM has built (a diagnostic, like {@link PathGeometry#buildCount}). */
  public static long buildCount() {
    return BUILDS.get();
  }

  /** Reads what {@code VelocityProfile::write} (rust/src/profile.rs) wrote. */
  VelocityProfile(NumberReader in, double lengthMeters) {
    BUILDS.incrementAndGet();
    this.lengthMeters = lengthMeters;
    cells = in.count();
    ds = in.next();
    uniform = in.next() != 0.0;
    nodeS = in.next(cells + 1);
    cellLength = in.next(cells);
    velocity = in.next(cells + 1);
    accel = in.next(cells);
    time = in.next(cells + 1);
  }

  // ------------------------------------------------------------------------------ queries

  public double lengthMeters() {
    return lengthMeters;
  }

  /** Time to drive the whole path, seconds. */
  public double totalTimeSeconds() {
    return time[cells];
  }

  /** Grid spacing actually used, metres (the path length split into equal cells). */
  public double gridMeters() {
    return ds;
  }

  /** Number of grid points (cells + 1). */
  public int gridPointCount() {
    return cells + 1;
  }

  /** Planned speed at grid point {@code i}. */
  public double gridVelocity(int i) {
    return velocity[i];
  }

  /** Planned speed along the path at {@code s}, m/s. */
  public double velocityAt(double s) {
    int i = cellAt(s);
    double d = clampedOffset(s, i);
    double vSq = velocity[i] * velocity[i] + 2.0 * accel[i] * d;
    return vSq > 0.0 ? Math.sqrt(vSq) : 0.0;
  }

  /** Planned acceleration along the path at {@code s}, m/s² (constant across each grid cell). */
  public double accelerationAt(double s) {
    return accel[cellAt(s)];
  }

  /** Planned time to reach {@code s}, seconds. */
  public double timeAt(double s) {
    int i = cellAt(s);
    double d = clampedOffset(s, i);
    if (d <= 0.0) {
      return time[i];
    }
    return time[i] + 2.0 * d / (velocity[i] + velocityAt(s));
  }

  /** Where the plan is at time {@code t}, metres along the path (clamped to the path). */
  public double sAtTime(double t) {
    if (!(t > 0.0)) {
      return 0.0;
    }
    if (t >= time[cells]) {
      return lengthMeters;
    }
    int lo = 0;
    int hi = cells - 1;
    while (lo < hi) {
      int mid = (lo + hi + 1) >>> 1;
      if (time[mid] <= t) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    double tau = t - time[lo];
    double d = velocity[lo] * tau + 0.5 * accel[lo] * tau * tau;
    d = d < 0.0 ? 0.0 : (d > cellLength[lo] ? cellLength[lo] : d);
    double s = nodeS[lo] + d;
    return s > lengthMeters ? lengthMeters : s;
  }

  private int cellAt(double s) {
    if (uniform) {
      int i = (int) Math.floor(s / ds);
      return i < 0 ? 0 : (i >= cells ? cells - 1 : i);
    }
    int lo = 0;
    int hi = cells - 1;
    while (lo < hi) {
      int mid = (lo + hi + 1) >>> 1;
      if (nodeS[mid] <= s) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return lo;
  }

  private double clampedOffset(double s, int i) {
    double d = s - nodeS[i];
    return d < 0.0 ? 0.0 : (d > cellLength[i] ? cellLength[i] : d);
  }
}
