package frc.team5712.myelin;

import frc.team5712.path.core.Footprint;
import frc.team5712.path.core.Json;
import frc.team5712.path.core.Path;
import frc.team5712.path.core.PathEvent;
import frc.team5712.path.core.PathFile;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.core.RobotFile;
import frc.team5712.path.follow.FollowerConfig;
import frc.team5712.path.plan.FieldMap;
import frc.team5712.path.plan.Pathfinder;
import frc.team5712.path.plan.Planner;
import frc.team5712.path.plan.PlannerConfig;
import frc.team5712.path.plan.PosePlanner;
import java.io.File;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import org.wpilib.driverstation.DriverStationErrors;
import org.wpilib.system.Filesystem;

/**
 * Everything in {@code deploy/paths}, loaded and built once in robot init: what {@link Myelin#load} reads.
 * Starting a path later does no path work: it follows the object built here, on either alliance.
 *
 * <ul>
 *   <li>Every {@code *.path.json}, built with {@code robot.json}'s numbers. A bad file fails here, at boot.
 *   <li>{@code field.json} (the field's size and obstacles, as the editor writes it): the {@link PosePlanner},
 *       built once, for on-the-fly paths, and warmed up so the first real plan isn't slowed by the JIT. A computer
 *       the planner's library wasn't built for (a Mac, say) gets the older {@link Pathfinder} and a warning. Without one the field is an open floor.
 *   <li>robot.json's {@link Footprint}s (the bumpers with a mechanism out): a planner each. A path whose
 *       event names a footprint robot.json doesn't have fails here.
 *   <li>The editor's named points ({@code .pathproject.json}).
 *   <li>The events' commands ({@link Myelin#on}).
 *   <li>The names check: if the project's generated {@code PathEditorNames} class is on the classpath (the
 *       package named in {@code .pathproject.json}), every constant is checked against deploy, and a stale
 *       class fails at boot, naming what's missing.
 * </ul>
 */
final class PathLibrary {
  public static final String SUFFIX = ".path.json";

  public static final String FIELD_FILE = "field.json";
  public static final String PROJECT_FILE = ".pathproject.json";
  /** The .pathproject.json schema whose named points are in the WPILib 2027 frame (+X towards blue). */
  public static final int PROJECT_SCHEMA = 2;
  /** The 2026 field's size (the editor's default), for a deploy folder without field.json. */
  public static final double DEFAULT_FIELD_LENGTH = 16.54;
  public static final double DEFAULT_FIELD_WIDTH = 8.07;
  /**
   * With no field.json the library knows no walls: the floor is this far across (m), so a robot testing in a shop
   * with its pose zeroed anywhere, a field's corner included, drives straight to its goal.
   */
  public static final double OPEN_FLOOR_METERS = 1000.0;

  private final Map<String, Path> paths;
  private final RobotConfig robot;
  private final double buildMillis;
  /** Each footprint's planner by name, the bumpers' first; empty until the field is loaded. */
  private Map<String, Outline> planners = Map.of();
  private boolean fieldFromFile;
  private Map<String, double[]> namedPoints = Map.of();
  /** The Java package the editor generates its names in ({@code settings.javaPackage}), or null. */
  private String namesPackage;
  /** The class of generated names the editor writes. */
  public static final String NAMES_CLASS = "PathEditorNames";
  private final Map<String, org.wpilib.command3.Command> eventCommands = new HashMap<>();

  /** What plans for one outline. {@code wide} goes with a {@link Pathfinder}: {@link PosePlanner} keeps its own berth. */
  private record Outline(Planner planner, Pathfinder wide) {}

  private PathLibrary(Map<String, Path> paths, RobotConfig robot, double buildMillis) {
    this.paths = Collections.unmodifiableMap(paths);
    this.robot = robot;
    this.followerSettings = FollowerConfig.defaults(robot);
    this.buildMillis = buildMillis;
  }

  /** The follower's settings: the defaults, with whatever robot.json's {@code "follower"} section sets. */
  private FollowerConfig followerSettings;

  /** The follower's settings from robot.json ({@link FollowerConfig#fromRobotFile}), or the defaults. */
  public FollowerConfig followerSettings() {
    return followerSettings;
  }

  /**
   * Loads {@code deploy/paths/*.path.json}, with the robot from {@code deploy/paths/robot.json} if
   * present (else {@link RobotConfig#DEFAULT}).
   */
  public static PathLibrary loadAll() {
    return loadAll(new File(Filesystem.getDeployDirectory(), "paths"));
  }

  /**
   * Loads every {@code *.path.json} in {@code dir}, with the robot from {@code dir/robot.json} if
   * present (else {@link RobotConfig#DEFAULT}): what {@link #loadAll()} does with the deploy folder.
   */
  public static PathLibrary loadAll(File dir) {
    File robotFile = new File(dir, "robot.json");
    RobotConfig robot = robotFile.isFile() ? RobotFile.read(read(robotFile)) : RobotConfig.DEFAULT;
    PathLibrary lib = loadAll(dir, robot);
    if (robotFile.isFile()) {
      lib.followerSettings =
          FollowerConfig.fromRobotFile(robot, PathFile.asMap(Json.parse(read(robotFile)), "robot.json"));
    }
    long t0 = System.nanoTime();
    PlannerConfig planner = robotFile.isFile()
        ? PlannerConfig.fromRobotFile(PathFile.asMap(Json.parse(read(robotFile)), "robot.json"))
        : PlannerConfig.DEFAULT;
    List<Footprint> footprints = robotFile.isFile()
        ? Footprint.fromRobotFile(PathFile.asMap(Json.parse(read(robotFile)), "robot.json"))
        : List.of(planner.footprint());
    lib.requireFootprints(footprints);
    lib.loadField(new File(dir, FIELD_FILE), planner, footprints);
    lib.loadNamedPoints(new File(dir, PROJECT_FILE));
    lib.fieldMillis = (System.nanoTime() - t0) / 1e6;
    lib.checkGeneratedNames();
    return lib;
  }

  /** The editor's generated names for this project, if they're compiled in: checked against deploy. */
  private void checkGeneratedNames() {
    if (namesPackage == null || namesPackage.isEmpty()) {
      return;
    }
    Class<?> names;
    try {
      names = Class.forName(namesPackage + "." + NAMES_CLASS, true, PathLibrary.class.getClassLoader());
    } catch (ClassNotFoundException | LinkageError e) {
      return; // not generated (or not in this build): nothing to check
    }
    requireNames(names);
  }

  /**
   * Checks the editor's generated names ({@code PathEditorNames}, or any class whose nested enums implement
   * {@link PathId}, {@link EventId} or {@link PointId}) against what this library loaded: every path constant
   * must be a path file, every event constant an event in some path, every point constant a named point.
   * {@link #loadAll()} does this itself when it finds the class; a stale one throws here, naming the
   * missing constants.
   */
  public PathLibrary requireNames(Class<?> names) {
    List<String> missing = new ArrayList<>();
    Set<String> events = eventNames();
    for (Class<?> c : names.getDeclaredClasses()) {
      if (!c.isEnum()) {
        continue;
      }
      for (Object k : c.getEnumConstants()) {
        String constant = c.getSimpleName() + "." + ((Enum<?>) k).name();
        if (k instanceof PathId p && !paths.containsKey(p.fileName())) {
          missing.add(constant + " (no path file " + p.fileName() + SUFFIX + ")");
        } else if (k instanceof EventId e && !events.contains(e.eventName())) {
          missing.add(constant + " (no path uses the event \"" + e.eventName() + "\")");
        } else if (k instanceof PointId q && !namedPoints.containsKey(q.pointName())) {
          missing.add(constant + " (no named point \"" + q.pointName() + "\")");
        }
      }
    }
    if (!missing.isEmpty()) {
      throw new IllegalStateException(names.getName() + " doesn't match deploy/paths: " + String.join("; ", missing)
          + ". Save the project in Myelin, then build and deploy again.");
    }
    return this;
  }

  private double fieldMillis;
  private double warmUpMillis;
  /** Plans made at boot so the first real one isn't slowed by the JIT. */
  static final int WARM_UP_QUERIES = 40;

  /** How long the boot warm-up plans took, milliseconds (part of {@link #fieldMillis}). */
  public double warmUpMillis() {
    return warmUpMillis;
  }

  /** Every footprint an event switches to or a path starts with must be one of {@code footprints}. */
  private void requireFootprints(List<Footprint> footprints) {
    Set<String> known = new TreeSet<>();
    footprints.forEach(f -> known.add(f.name()));
    List<String> missing = new ArrayList<>();
    paths.forEach((name, path) -> {
      if (!known.contains(path.spec().startFootprint())) {
        missing.add(name + " starts with \"" + path.spec().startFootprint() + "\"");
      }
      for (PathEvent e : path.spec().events()) {
        if (e.changesFootprint() && !known.contains(e.footprint())) {
          missing.add(name + "'s event " + e.name() + " switches to \"" + e.footprint() + "\"");
        }
      }
    });
    if (!missing.isEmpty()) {
      throw new IllegalStateException("robot.json has no such footprint: " + String.join("; ", missing)
          + " (have " + known + "). Save the project in Myelin, then deploy again.");
    }
  }

  /**
   * Reads {@code file} (field.json) if it exists, else an open floor with no walls or obstacles ({@link
   * #OPEN_FLOOR_METERS}; the field's walls come with its field.json), and builds the planner for this robot with
   * {@code planner}'s bumpers and margin. A bad file throws, naming it.
   */
  public PathLibrary loadField(File file, PlannerConfig planner) {
    return loadField(file, planner, List.of(planner.footprint()));
  }

  /**
   * {@link #loadField(File, PlannerConfig)}, and a planner for each of {@code footprints} ({@link
   * Footprint#fromRobotFile}), for {@link #planner(String)}. The first is the config's own.
   */
  public PathLibrary loadField(File file, PlannerConfig planner, List<Footprint> footprints) {
    FieldMap field;
    fieldFromFile = file.isFile();
    if (fieldFromFile) {
      try {
        field = FieldMap.fromJson(PathFile.asMap(Json.parse(read(file)), "field file"));
      } catch (RuntimeException e) {
        throw new IllegalStateException("field " + file + ": " + e.getMessage(), e);
      }
    } else {
      field = new FieldMap(OPEN_FLOOR_METERS, OPEN_FLOOR_METERS, List.of(), List.of());
    }
    String missing = PosePlanner.missing();
    if (missing != null) {
      DriverStationErrors.reportWarning("Myelin: planning with the older Pathfinder, because the myelin_core library "
          + "can't be used here (" + missing + ")", false);
    }
    Map<String, Outline> byName = new LinkedHashMap<>();
    byName.put(planner.footprint().name(), outline(field, planner, missing == null));
    // the warm-up is for the JIT, which every planner shares: the bumpers' is enough
    Outline bumpers = byName.get(planner.footprint().name());
    warmUpMillis = bumpers.planner.warmUp(WARM_UP_QUERIES) + (bumpers.wide == null ? 0 : bumpers.wide.warmUp(WARM_UP_QUERIES));
    for (Footprint f : footprints) {
      if (!byName.containsKey(f.name())) {
        byName.put(f.name(), outline(field, planner.withFootprint(f), missing == null));
      }
    }
    planners = Collections.unmodifiableMap(byName);
    return this;
  }

  private Outline outline(FieldMap field, PlannerConfig config, boolean hasLibrary) {
    if (hasLibrary) {
      return new Outline(new PosePlanner(field, robot, config), null);
    }
    return new Outline(new Pathfinder(field, robot, config), config.marginMeters() < PlannerConfig.WIDE_MARGIN_METERS
        ? new Pathfinder(field, robot, config.withMargin(PlannerConfig.WIDE_MARGIN_METERS)) : null);
  }

  /** The editor's named points ({@code namedPoints} in .pathproject.json), blue frame; none if absent. */
  private void loadNamedPoints(File file) {
    if (!file.isFile()) {
      return;
    }
    Map<String, double[]> points = new LinkedHashMap<>();
    try {
      Map<String, Object> project = PathFile.asMap(Json.parse(read(file)), "project file");
      if (project.get("settings") instanceof Map<?, ?> settings && settings.get("javaPackage") instanceof String pkg) {
        namesPackage = pkg;
      }
      // schema 2 is the WPILib 2027 frame (+X towards blue); an older project's points are turned half a turn
      boolean old = PathFile.number(project, "schema", 1.0) < PROJECT_SCHEMA;
      Object list = project.get("namedPoints");
      if (list instanceof List<?> l) {
        for (Object o : l) {
          Map<String, Object> m = PathFile.asMap(o, "named point");
          double x = PathFile.number(m, "x", Double.NaN);
          double y = PathFile.number(m, "y", Double.NaN);
          points.put(String.valueOf(m.get("name")),
              old ? new double[] {PathFile.turnedMeters(x), PathFile.turnedMeters(y)} : new double[] {x, y});
        }
      }
    } catch (RuntimeException e) {
      throw new IllegalStateException("named points in " + file + ": " + e.getMessage(), e);
    }
    namedPoints = Collections.unmodifiableMap(points);
  }

  /** The planner over field.json's obstacles for the bumpers, built at load. */
  public Planner planner() {
    return outlines().values().iterator().next().planner;
  }

  /** The planner for {@code footprint}'s outline: a name from robot.json's footprints, or {@code "bumpers"}. */
  public Planner planner(String footprint) {
    return outline(footprint).planner;
  }

  /** The wider-margin one an on-the-fly path tries before a {@link Pathfinder}; null with a {@link PosePlanner}. */
  public Pathfinder widePathfinder(String footprint) {
    return outline(footprint).wide;
  }

  /** The footprints there are planners for, the bumpers first. */
  public Set<String> footprintNames() {
    return outlines().keySet();
  }

  private Map<String, Outline> outlines() {
    if (planners.isEmpty()) {
      loadField(new File("-"), PlannerConfig.DEFAULT); // a library built from a robot alone: an empty field
    }
    return planners;
  }

  private Outline outline(String footprint) {
    Outline p = outlines().get(footprint);
    if (p == null) {
      throw new NoSuchElementException("no footprint named " + footprint + " (have " + planners.keySet()
          + "; robot.json's footprints)");
    }
    return p;
  }

  /** True when the obstacles came from a field.json (false: an empty field). */
  public boolean hasFieldFile() {
    return fieldFromFile;
  }

  /** The editor's named points by name, {x, y} in the blue frame. */
  public Map<String, double[]> namedPoints() {
    return namedPoints;
  }

  /** A named point, {x, y} in the blue frame. */
  public double[] namedPoint(String name) {
    double[] p = namedPoints.get(name);
    if (p == null) {
      throw new NoSuchElementException("no named point " + name + " (have " + namedPoints.keySet() + ")");
    }
    return p;
  }

  /** A named point by its generated name ({@code Points.X}), {x, y} in the blue frame. */
  public double[] namedPoint(PointId point) {
    return namedPoint(point.pointName());
  }

  /** How long reading field.json and building the planners took, milliseconds. */
  public double fieldMillis() {
    return fieldMillis;
  }

  /** Loads and builds every {@code *.path.json} in {@code dir}. A bad file fails loudly, at boot. */
  public static PathLibrary loadAll(File dir, RobotConfig robot) {
    long t0 = System.nanoTime();
    Map<String, Path> built = new TreeMap<>();
    File[] files = dir.listFiles((d, name) -> name.endsWith(SUFFIX));
    if (files != null) {
      for (File f : files) {
        String name = f.getName().substring(0, f.getName().length() - SUFFIX.length());
        try {
          built.put(name, Path.build(PathFile.read(read(f)), robot));
        } catch (RuntimeException e) {
          throw new IllegalStateException("path " + f + ": " + e.getMessage(), e);
        }
      }
    }
    return new PathLibrary(built, robot, (System.nanoTime() - t0) / 1e6);
  }

  private static String read(File f) {
    try {
      return Files.readString(f.toPath(), StandardCharsets.UTF_8);
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  /** The path built from {@code <name>.path.json}. */
  public Path get(String name) {
    Path p = paths.get(name);
    if (p == null) {
      throw new NoSuchElementException("no path named " + name + " (have " + paths.keySet() + ")");
    }
    return p;
  }

  /** The path {@code id} names ({@code Paths.X}, generated by the editor). */
  public Path get(PathId id) {
    return get(id.fileName());
  }

  public Map<String, Path> all() {
    return paths;
  }

  public RobotConfig robot() {
    return robot;
  }

  /** Runs {@code command} whenever a path fires {@code eventName}. */
  public PathLibrary bindEvent(String eventName, org.wpilib.command3.Command command) {
    eventCommands.put(eventName, command);
    return this;
  }

  /** {@link #bindEvent(String, org.wpilib.command3.Command)} by the event's generated name ({@code Events.X}). */
  public PathLibrary bindEvent(EventId event, org.wpilib.command3.Command command) {
    return bindEvent(event.eventName(), command);
  }

  /** The command bound to an event name, if any. */
  public Optional<org.wpilib.command3.Command> eventCommand(String eventName) {
    return Optional.ofNullable(eventCommands.get(eventName));
  }

  /** Every event name the loaded path files use, sorted. */
  public Set<String> eventNames() {
    Set<String> names = new TreeSet<>();
    for (Path p : paths.values()) {
      for (PathEvent e : p.spec().events()) {
        names.add(e.name());
      }
    }
    return names;
  }

  /** Event names in the path files with no command bound, sorted. */
  public Set<String> unboundEventNames() {
    Set<String> names = eventNames();
    names.removeAll(eventCommands.keySet());
    return names;
  }

  /**
   * Fails unless every event the path files use has a command bound (in either framework): call it after
   * the {@code bindEvent}s, in robot init, so a forgotten event is a boot error rather than a silent no-op.
   */
  public PathLibrary requireAllEventsBound() {
    Set<String> unbound = unboundEventNames();
    if (!unbound.isEmpty()) {
      throw new IllegalStateException("events with no command bound: " + String.join(", ", unbound)
          + " (bind each with myelin.on(Events.X, command))");
    }
    return this;
  }

  /** How long loading and building took, milliseconds. */
  public double buildMillis() {
    return buildMillis;
  }
}
