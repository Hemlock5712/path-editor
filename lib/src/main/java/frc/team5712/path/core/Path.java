package frc.team5712.path.core;

/**
 * A ready-to-follow path: geometry, heading profile and velocity profile, built once (at boot) by the Rust library
 * ({@link RustLibrary}) and then only read. Immutable and safe to share between threads.
 */
public final class Path {
  private final PathSpec spec;
  private final PathGeometry geometry;
  private final HeadingProfile heading;
  private final VelocityProfile profile;

  /** Reads what {@code Path::write} (rust/src/path.rs) wrote for this spec; null: a planned path, whose spec comes from it. */
  private Path(PathSpec spec, NumberReader in) {
    double[] limits = spec == null ? in.next(4) : null;
    geometry = new PathGeometry(in);
    heading = new HeadingProfile(geometry, in);
    profile = new VelocityProfile(in, geometry.lengthMeters());
    this.spec = spec == null ? planned(limits) : spec;
  }

  /** Builds everything with the default profile grid. */
  public static Path build(PathSpec spec, RobotConfig robot) {
    return build(spec, robot, VelocityProfile.DEFAULT_GRID_METERS);
  }

  public static Path build(PathSpec spec, RobotConfig robot, double gridMeters) {
    return build(spec, robot, gridMeters, Double.NaN);
  }

  /**
   * Builds with the curvature at the first waypoint fixed (NaN = free), for tails that must join an
   * existing path smoothly.
   */
  public static Path build(PathSpec spec, RobotConfig robot, double gridMeters, double startCurvature) {
    spec = pureRotation(withWaypointHeadings(spec));
    return new Path(spec, RustLibrary.build(spec, robot, gridMeters, startCurvature));
  }

  /**
   * A path the Rust planner built ({@code Path::write_planned} in rust/src/path.rs), as it is. Its spec has a waypoint at
   * each end of each curve and the headings as targets by distance.
   */
  public static Path read(NumberReader in) {
    return new Path(null, in);
  }

  private PathSpec planned(double[] limits) {
    java.util.List<Waypoint> waypoints = new java.util.ArrayList<>(geometry.waypointCount());
    double[] p = new double[8];
    for (int i = 0; i < geometry.waypointCount(); i++) {
      boolean last = i == geometry.waypointCount() - 1;
      geometry.spline().evaluate(last ? i - 1 : i, last ? 1.0 : 0.0, p);
      waypoints.add(Waypoint.at(p[0], p[1]));
    }
    return new PathSpec(waypoints, heading.targets(), java.util.List.of(), java.util.List.of(), limits[0], limits[1], limits[2],
        limits[3]);
  }

  /**
   * The waypoints' headings as rotation targets at those waypoints, ahead of the authored targets, and
   * the waypoints themselves without them: what the heading profile plans with. A spec with no waypoint
   * headings is returned unchanged. (A rotation target at the same place as a waypoint heading makes a
   * jump there; the editor doesn't make one.)
   */
  public static PathSpec withWaypointHeadings(PathSpec spec) {
    java.util.List<RotationTarget> targets = new java.util.ArrayList<>();
    java.util.List<Waypoint> plain = new java.util.ArrayList<>();
    java.util.List<Waypoint> w = spec.waypoints();
    for (int i = 0; i < w.size(); i++) {
      if (w.get(i).hasHeading()) {
        targets.add(RotationTarget.atWaypoint(i, w.get(i).headingRadians()));
      }
      plain.add(w.get(i).withHeading(Double.NaN));
    }
    if (targets.isEmpty()) {
      return spec;
    }
    targets.addAll(spec.rotationTargets());
    return spec.withWaypoints(plain).withRotationTargets(targets);
  }

  /** Length of the segment a pure rotation is planned on, metres. */
  public static final double PURE_ROTATION_METERS = 0.001;

  /**
   * A spec whose two waypoints are at the same place is a turn on the spot. The heading is tied to
   * distance, so it is planned on a {@link #PURE_ROTATION_METERS} segment that ends exactly on the
   * point, pointing along the final heading: the spin limits then set the time, and the robot moves
   * at most 1 mm. Any other spec is returned unchanged.
   */
  public static PathSpec pureRotation(PathSpec spec) {
    java.util.List<Waypoint> w = spec.waypoints();
    if (w.size() != 2 || w.get(0).position().minus(w.get(1).position()).norm() > 1e-9) {
      return spec;
    }
    double end = Double.NaN;
    for (RotationTarget t : spec.rotationTargets()) {
      end = t.headingRadians();
    }
    double dir = Double.isNaN(end) ? 0.0 : end;
    Waypoint p = w.get(1);
    Waypoint a = new Waypoint(p.xMeters() - PURE_ROTATION_METERS * StrictMath.cos(dir),
        p.yMeters() - PURE_ROTATION_METERS * StrictMath.sin(dir), dir, 1.0);
    Waypoint b = new Waypoint(p.xMeters(), p.yMeters(), dir, 1.0);
    return new PathSpec(java.util.List.of(a, b), spec.rotationTargets(), spec.facePointZones(),
        spec.constraintZones(), spec.maxMetersPerSecond(), spec.maxMetersPerSecondSquared(),
        0.0, 0.0, spec.events(), spec.headingMode(), spec.startFootprint());
  }

  public PathSpec spec() {
    return spec;
  }

  public PathGeometry geometry() {
    return geometry;
  }

  public HeadingProfile heading() {
    return heading;
  }

  public VelocityProfile profile() {
    return profile;
  }

  public double lengthMeters() {
    return geometry.lengthMeters();
  }

  /** Where the path reverses, metres along it ({@link PathGeometry#cusps}); the profile stops the robot at each. */
  public double[] cusps() {
    return geometry.cusps();
  }

  public double totalTimeSeconds() {
    return profile.totalTimeSeconds();
  }

  /** The whole plan at {@code s} (clamped to the path). */
  public PathSample sample(double s) {
    GeometrySample g = geometry.sample(s);
    HeadingSample h = heading.sample(g);
    double sc = g.s();
    return new PathSample(
        sc,
        g.xMeters(),
        g.yMeters(),
        g.tangentX(),
        g.tangentY(),
        g.curvature(),
        g.dCurvatureDs(),
        h.radians(),
        h.radiansPerMeter(),
        profile.velocityAt(sc),
        profile.accelerationAt(sc),
        profile.timeAt(sc));
  }

  /** The plan at time {@code t} seconds after the start. */
  public PathSample sampleAtTime(double t) {
    return sample(profile.sAtTime(t));
  }
}
