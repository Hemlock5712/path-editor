package frc.team5712.path.core;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Reads and writes {@code *.path.json}. The writer prints every number to 5 decimals with keys in a
 * fixed order, so a small edit makes a small git diff. Angles are in degrees in the file and radians
 * everywhere else.
 *
 * <pre>
 * {
 *   "schema": 5,
 *   "headingMode": "hold",
 *   "waypoints": [
 *     { "x": -6, "y": -2, "tangentDegrees": 0, "headingDegrees": 0 },
 *     { "x": -3, "y": -1, "tangentScale": 1.2 },
 *     { "x": 0, "y": -1, "headingDegrees": 90 }
 *   ],
 *   "rotationTargets": [
 *     { "waypoint": 0, "degrees": 0 },
 *     { "meters": 2.5, "degrees": 90 }
 *   ],
 *   "facePointZones": [
 *     { "fromWaypoint": 1, "toWaypoint": 2, "x": 0, "y": 0, "blendMeters": 0.5 }
 *   ],
 *   "constraintZones": [
 *     { "fromWaypoint": 1.5, "toWaypoint": 2, "maxMetersPerSecond": 1.5 }
 *   ],
 *   "events": [
 *     { "name": "intakeDown", "atWaypoint": 0.5, "footprint": "intakeOut" },
 *     { "name": "shoot", "atMeters": 4.25 }
 *   ],
 *   "startFootprint": "bumpers",
 *   "maxMetersPerSecond": 4,
 *   "maxMetersPerSecondSquared": 6,
 *   "startMetersPerSecond": 0,
 *   "endMetersPerSecond": 0
 * }
 * </pre>
 *
 * Optional keys: {@code tangentDegrees}, {@code tangentScale} (default 1), a zone's two limits and
 * the path-wide maxima (absent = no cap), an event's {@code footprint} (absent = no change) and {@code
 * startFootprint} (absent = {@code "bumpers"}). The footprint keys don't change how the path is followed (the
 * editor checks the path's clearance with them), so they need no new schema: an older library reads the file
 * the same. Unknown keys are ignored, so editor-only data can't break
 * the robot.
 *
 * <p>Schema 2 added {@code events}. Schema 3 added the robot's heading at a waypoint
 * ({@code headingDegrees}; absent = pass-through) and {@code headingMode}: {@code "hold"} (the default)
 * holds and blends the set headings, {@code "faceTravel"} faces the direction of travel when none are
 * set. Schema 1 and 2 files still read, as {@code faceTravel}, which is what they did; writing always
 * gives the current schema.
 *
 * <p>The field frame is WPILib 2027's: origin at the field centre, +X towards the blue alliance wall, +Y to the
 * left facing +X. Schema 5 paths are drawn for red (red's half is x &lt; 0). Older ones were drawn for blue, so
 * reading one gives red's version of it, and the robot drives what it did on both alliances: schema 4 was in this
 * frame, and schema 1 to 3 had +X towards red ({@link Turn#ofSchema}).
 */
public final class PathFile {
  /** The schema this code writes. */
  public static final int SCHEMA = 5;

  /** The first schema drawn for red; older files were drawn for blue. */
  public static final int DRAWN_FOR_RED_SCHEMA = 5;

  /** The first schema in the WPILib 2027 frame (+X towards blue). */
  public static final int FRAME_2027_SCHEMA = 4;

  /** The oldest schema this code still reads. */
  public static final int OLDEST_SCHEMA = 1;

  private static final double DEGREES = Math.PI / 180.0;

  private PathFile() {}

  public static PathSpec read(java.nio.file.Path file) throws IOException {
    return read(Files.readString(file, StandardCharsets.UTF_8));
  }

  public static PathSpec read(String json) {
    return read(json, FieldFrame.BLUE_HALF_TURN);
  }

  /** {@link #read(String)} for a field where blue is {@code blueFrame} from red: it only matters for older files. */
  public static PathSpec read(String json, FieldFrame blueFrame) {
    return fromJson(asMap(Json.parse(json), "path"), blueFrame);
  }

  public static String write(PathSpec spec) {
    return Json.write(toJson(spec), Json::fixed5);
  }

  public static void write(PathSpec spec, java.nio.file.Path file) throws IOException {
    Files.writeString(file, write(spec), StandardCharsets.UTF_8);
  }

  // ------------------------------------------------------------------------------ to JSON

  /** The file's JSON tree, keys in file order. */
  public static Map<String, Object> toJson(PathSpec spec) {
    Map<String, Object> root = new LinkedHashMap<>();
    root.put("schema", SCHEMA);
    root.put("headingMode", spec.headingMode().fileName());

    List<Object> waypoints = new ArrayList<>();
    for (Waypoint w : spec.waypoints()) {
      Map<String, Object> m = new LinkedHashMap<>();
      m.put("x", w.xMeters());
      m.put("y", w.yMeters());
      if (w.hasTangent()) {
        m.put("tangentDegrees", w.tangentRadians() / DEGREES);
      }
      if (w.tangentScale() != 1.0) {
        m.put("tangentScale", w.tangentScale());
      }
      if (w.hasHeading()) {
        m.put("headingDegrees", w.headingRadians() / DEGREES);
      }
      waypoints.add(m);
    }
    root.put("waypoints", waypoints);

    List<Object> targets = new ArrayList<>();
    for (RotationTarget t : spec.rotationTargets()) {
      Map<String, Object> m = new LinkedHashMap<>();
      if (t.byWaypoint()) {
        m.put("waypoint", t.waypoint());
      } else {
        m.put("meters", t.meters());
      }
      m.put("degrees", t.headingRadians() / DEGREES);
      targets.add(m);
    }
    root.put("rotationTargets", targets);

    List<Object> faces = new ArrayList<>();
    for (FacePointZone z : spec.facePointZones()) {
      Map<String, Object> m = new LinkedHashMap<>();
      m.put("fromWaypoint", z.fromWaypoint());
      m.put("toWaypoint", z.toWaypoint());
      m.put("x", z.point().x());
      m.put("y", z.point().y());
      m.put("blendMeters", z.blendMeters());
      faces.add(m);
    }
    root.put("facePointZones", faces);

    List<Object> zones = new ArrayList<>();
    for (ConstraintZone z : spec.constraintZones()) {
      Map<String, Object> m = new LinkedHashMap<>();
      m.put("fromWaypoint", z.fromWaypoint());
      m.put("toWaypoint", z.toWaypoint());
      putIfFinite(m, "maxMetersPerSecond", z.maxMetersPerSecond());
      putIfFinite(m, "maxMetersPerSecondSquared", z.maxMetersPerSecondSquared());
      zones.add(m);
    }
    root.put("constraintZones", zones);

    List<Object> events = new ArrayList<>();
    for (PathEvent e : spec.events()) {
      Map<String, Object> m = new LinkedHashMap<>();
      m.put("name", e.name());
      if (e.byWaypoint()) {
        m.put("atWaypoint", e.waypoint());
      } else {
        m.put("atMeters", e.meters());
      }
      if (e.changesFootprint()) {
        m.put("footprint", e.footprint());
      }
      events.add(m);
    }
    root.put("events", events);
    if (!spec.startFootprint().equals(Footprint.BUMPERS)) {
      root.put("startFootprint", spec.startFootprint());
    }

    putIfFinite(root, "maxMetersPerSecond", spec.maxMetersPerSecond());
    putIfFinite(root, "maxMetersPerSecondSquared", spec.maxMetersPerSecondSquared());
    root.put("startMetersPerSecond", spec.startMetersPerSecond());
    root.put("endMetersPerSecond", spec.endMetersPerSecond());
    return root;
  }

  private static void putIfFinite(Map<String, Object> m, String key, double v) {
    if (Double.isFinite(v)) {
      m.put(key, v);
    }
  }

  // ------------------------------------------------------------------------------ from JSON

  /** Builds a spec from a parsed file. */
  public static PathSpec fromJson(Map<String, Object> root) {
    return fromJson(root, FieldFrame.BLUE_HALF_TURN);
  }

  /** {@link #fromJson(Map)} for a field where blue is {@code blueFrame} from red: it only matters for older files. */
  public static PathSpec fromJson(Map<String, Object> root, FieldFrame blueFrame) {
    double schema = number(root, "schema", Double.NaN);
    if (!(schema >= OLDEST_SCHEMA && schema <= SCHEMA && schema == Math.rint(schema))) {
      throw new IllegalArgumentException(
          Double.isNaN(schema)
              ? "not a path file: no schema"
              : "path file schema " + schema + " (this code reads " + OLDEST_SCHEMA + " to " + SCHEMA + ")");
    }

    Turn turn = Turn.ofSchema((int) schema, FRAME_2027_SCHEMA, DRAWN_FOR_RED_SCHEMA, blueFrame);

    List<Waypoint> waypoints = new ArrayList<>();
    for (Object o : list(root, "waypoints")) {
      Map<String, Object> m = asMap(o, "waypoint");
      double tangent = turn.degrees(number(m, "tangentDegrees", Double.NaN));
      double heading = turn.degrees(number(m, "headingDegrees", Double.NaN));
      waypoints.add(
          new Waypoint(
              turn.x(required(m, "x")),
              turn.y(required(m, "y")),
              Double.isNaN(tangent) ? Double.NaN : tangent * DEGREES,
              number(m, "tangentScale", 1.0),
              Double.isNaN(heading) ? Double.NaN : heading * DEGREES));
    }

    List<RotationTarget> targets = new ArrayList<>();
    for (Object o : list(root, "rotationTargets")) {
      Map<String, Object> m = asMap(o, "rotation target");
      targets.add(
          new RotationTarget(
              number(m, "waypoint", Double.NaN),
              number(m, "meters", Double.NaN),
              turn.degrees(required(m, "degrees")) * DEGREES));
    }

    List<FacePointZone> faces = new ArrayList<>();
    for (Object o : list(root, "facePointZones")) {
      Map<String, Object> m = asMap(o, "face-point zone");
      faces.add(
          new FacePointZone(
              required(m, "fromWaypoint"),
              required(m, "toWaypoint"),
              new Vec2(turn.x(required(m, "x")), turn.y(required(m, "y"))),
              number(m, "blendMeters", FacePointZone.DEFAULT_BLEND_METERS)));
    }

    List<ConstraintZone> zones = new ArrayList<>();
    for (Object o : list(root, "constraintZones")) {
      Map<String, Object> m = asMap(o, "constraint zone");
      zones.add(
          new ConstraintZone(
              required(m, "fromWaypoint"),
              required(m, "toWaypoint"),
              number(m, "maxMetersPerSecond", Double.POSITIVE_INFINITY),
              number(m, "maxMetersPerSecondSquared", Double.POSITIVE_INFINITY)));
    }

    List<PathEvent> events = new ArrayList<>();
    for (Object o : list(root, "events")) {
      Map<String, Object> m = asMap(o, "event");
      if (!(m.get("name") instanceof String name)) {
        throw new IllegalArgumentException("an event needs a 'name' string");
      }
      events.add(new PathEvent(name, number(m, "atWaypoint", Double.NaN), number(m, "atMeters", Double.NaN),
          string(m, "footprint", null)));
    }

    return new PathSpec(
        waypoints,
        targets,
        faces,
        zones,
        number(root, "maxMetersPerSecond", Double.POSITIVE_INFINITY),
        number(root, "maxMetersPerSecondSquared", Double.POSITIVE_INFINITY),
        number(root, "startMetersPerSecond", 0.0),
        number(root, "endMetersPerSecond", 0.0),
        events,
        headingMode(root, (int) schema),
        string(root, "startFootprint", Footprint.BUMPERS));
  }

  /**
   * What reading an older file does to its places: x and y change sign, or not. Both is half a turn about the
   * centre, one a reflection, neither leaves the file as it is.
   */
  public record Turn(boolean flipsX, boolean flipsY) {
    /**
     * From a file's own frame to red's version of it in the WPILib 2027 frame. A file older than {@code frame2027}
     * had +X towards red, which is half a turn away; one older than {@code drawnForRed} was drawn for blue, which is
     * {@code blueFrame} away. On a field where blue is red turned half a turn the oldest files come out as they are.
     */
    public static Turn ofSchema(int schema, int frame2027, int drawnForRed, FieldFrame blueFrame) {
      boolean oldFrame = schema < frame2027;
      boolean forBlue = schema < drawnForRed && blueFrame != FieldFrame.RED;
      return new Turn(oldFrame != forBlue, oldFrame != (forBlue && !blueFrame.mirrors()));
    }

    /** (+ 0: a turned 0 is 0, not -0.) */
    public double x(double v) {
      return flipsX ? -v + 0.0 : v;
    }

    public double y(double v) {
      return flipsY ? -v + 0.0 : v;
    }

    /** A direction in degrees, in (-180, 180] if it turned. NaN (not set) stays NaN. */
    public double degrees(double v) {
      if (!flipsX && !flipsY) {
        return v;
      }
      double t = flipsX && flipsY ? v + 180.0 : flipsX ? 180.0 - v : -v + 0.0;
      return t > 180.0 ? t - 360.0 : t <= -180.0 ? t + 360.0 : t;
    }
  }

  private static String string(Map<String, Object> m, String key, String fallback) {
    Object v = m.get(key);
    if (v == null) {
      return fallback;
    }
    if (!(v instanceof String text)) {
      throw new IllegalArgumentException("'" + key + "' must be a string");
    }
    return text;
  }

  /** Schema 3 says; older files faced the direction of travel when no heading was set. */
  private static HeadingMode headingMode(Map<String, Object> root, int schema) {
    if (schema < 3) {
      return HeadingMode.FACE_TRAVEL;
    }
    Object v = root.get("headingMode");
    if (v == null) {
      return HeadingMode.HOLD;
    }
    if (!(v instanceof String name)) {
      throw new IllegalArgumentException("'headingMode' must be a string");
    }
    return HeadingMode.fromFileName(name);
  }

  // ------------------------------------------------------------------------------ helpers

  /** Casts a parsed JSON value to an object, or says what was expected. */
  @SuppressWarnings("unchecked")
  public static Map<String, Object> asMap(Object o, String what) {
    if (!(o instanceof Map)) {
      throw new IllegalArgumentException(what + " must be a JSON object");
    }
    return (Map<String, Object>) o;
  }

  static List<?> list(Map<String, Object> m, String key) {
    Object v = m.get(key);
    if (v == null) {
      return List.of();
    }
    if (!(v instanceof List<?> l)) {
      throw new IllegalArgumentException("'" + key + "' must be a list");
    }
    return l;
  }

  /** A number from a parsed object, or {@code fallback} when the key is absent. */
  public static double number(Map<String, Object> m, String key, double fallback) {
    Object v = m.get(key);
    if (v == null) {
      return fallback;
    }
    if (!(v instanceof Number n)) {
      throw new IllegalArgumentException("'" + key + "' must be a number");
    }
    return n.doubleValue();
  }

  static double required(Map<String, Object> m, String key) {
    double v = number(m, key, Double.NaN);
    if (Double.isNaN(v)) {
      throw new IllegalArgumentException("missing '" + key + "'");
    }
    return v;
  }
}
