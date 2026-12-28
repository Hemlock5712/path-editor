package frc.team5712.myelin;

import frc.team5712.path.core.FieldFrame;
import frc.team5712.path.core.Footprint;
import frc.team5712.path.core.Json;
import frc.team5712.path.core.Path;
import frc.team5712.path.core.PathEvent;
import frc.team5712.path.core.PathFile;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.core.RobotFile;
import frc.team5712.path.follow.FollowerConfig;
import frc.team5712.path.plan.FieldMap;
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
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.stream.Stream;
import org.wpilib.system.Filesystem;

/**
 * Everything in {@code deploy/paths}, loaded and built once in robot init: what {@link Myelin#load} reads.
 * Starting a path later does no path work: it follows the object built here, on either alliance.
 *
 * <ul>
 *   <li>Every {@code *.path.json}, built with {@code robot.json}'s numbers. A bad file fails here, at boot.
 *   <li>Every {@code *.auto.json}: a path one of them drives must be there.
 *   <li>{@code field.json} (the field's size and obstacles, as the editor writes it): the {@link PosePlanner},
 *       built once, for on-the-fly paths, and warmed up so the first real plan isn't slowed by the JIT. Without one the
 *       field is an open floor.
 *   <li>robot.json's {@link Footprint}s (the bumpers with a mechanism out): a planner each. A path whose
 *       event names a footprint robot.json doesn't have fails here.
 *   <li>The editor's named points ({@code .pathproject.json}).
 *   <li>The names check: if the project's generated {@code PathEditorNames} class is on the classpath (the
 *       package named in {@code .pathproject.json}), every constant is checked against deploy, and a stale
 *       class fails at boot, naming what's missing.
 * </ul>
 */
final class PathLibrary {
  public static final String SUFFIX = ".path.json";
  public static final String AUTO_SUFFIX = ".auto.json";

  public static final String ROBOT_FILE = "robot.json";
  public static final String FIELD_FILE = "field.json";
  public static final String PROJECT_FILE = ".pathproject.json";
  /** The first .pathproject.json schema whose named points are for red; older ones were for blue. */
  public static final int PROJECT_FOR_RED_SCHEMA = 3;
  /** The first .pathproject.json schema in the WPILib 2027 frame (+X towards blue). */
  public static final int PROJECT_FRAME_2027_SCHEMA = 2;
  /** The 2026 field's size (the editor's default), for a deploy folder without field.json. */
  public static final double DEFAULT_FIELD_LENGTH = 16.54;
  public static final double DEFAULT_FIELD_WIDTH = 8.07;
  /**
   * With no field.json the library knows no walls: the floor is this far across (m), so a robot testing in a shop
   * with its pose zeroed anywhere, a field's corner included, drives straight to its goal.
   */
  public static final double OPEN_FLOOR_METERS = 1000.0;

  private final Map<String, Path> paths;
  /** The files of the paths an older editor saved for blue, by path name, for {@link #mirrorOlderFiles}. */
  private final Map<String, File> olderPaths;
  private File projectFile;
  private final RobotConfig robot;
  private final double buildMillis;
  /** Each footprint's planner by name, the bumpers' first; empty until the field is loaded. */
  private Map<String, Planner> planners = Map.of();
  private boolean fieldFromFile;
  /** {@link FileHash} of each file by its name, for the log. */
  private final Map<String, String> hashes = new HashMap<>();
  private Map<String, double[]> namedPoints = Map.of();
  private final Map<String, AutoFile> autos;
  /** The Java package the editor generates its names in ({@code settings.javaPackage}), or null. */
  private String namesPackage;
  /** The class of generated names the editor writes. */
  public static final String NAMES_CLASS = "PathEditorNames";

  private PathLibrary(Map<String, Path> paths, Map<String, File> olderPaths, Map<String, AutoFile> autos, RobotConfig robot,
      double buildMillis) {
    this.paths = paths;
    this.olderPaths = olderPaths;
    this.autos = Collections.unmodifiableMap(autos);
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
    File robotFile = new File(dir, ROBOT_FILE);
    RobotConfig robot = robotFile.isFile() ? RobotFile.read(read(robotFile)) : RobotConfig.DEFAULT;
    PathLibrary lib = loadAll(dir, robot);
    if (robotFile.isFile()) {
      lib.hashes.put(ROBOT_FILE, FileHash.of(read(robotFile)));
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
    lib.projectFile = new File(dir, PROJECT_FILE);
    lib.loadNamedPoints(lib.projectFile, FieldFrame.BLUE_HALF_TURN);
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
   * {@link PathId}, {@link AutoId}, {@link EventId} or {@link PointId}) against what this library loaded: every
   * path constant must be a path file, every auto constant an auto file, every event constant an event in some path
   * or a command in some auto, every point constant a named point.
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
        } else if (k instanceof AutoId a && !autos.containsKey(a.autoName())) {
          missing.add(constant + " (no auto file " + a.autoName() + AUTO_SUFFIX + ")");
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

  /** Adds the time {@link WarmUp} took. */
  void addWarmUpMillis(double millis) {
    warmUpMillis += millis;
    fieldMillis += millis;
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
      hashes.put(FIELD_FILE, FileHash.of(read(file)));
      try {
        field = FieldMap.fromJson(PathFile.asMap(Json.parse(read(file)), "field file"));
      } catch (RuntimeException e) {
        throw new IllegalStateException("field " + file + ": " + e.getMessage(), e);
      }
    } else {
      field = new FieldMap(OPEN_FLOOR_METERS, OPEN_FLOOR_METERS, List.of(), List.of());
    }
    Map<String, Planner> byName = new LinkedHashMap<>();
    Planner bumpers = new PosePlanner(field, robot, planner);
    byName.put(planner.footprint().name(), bumpers);
    // the warm-up is for the JIT, which every planner shares: the bumpers' is enough
    warmUpMillis = bumpers.warmUp(WARM_UP_QUERIES);
    for (Footprint f : footprints) {
      if (!byName.containsKey(f.name())) {
        byName.put(f.name(), new PosePlanner(field, robot, planner.withFootprint(f)));
      }
    }
    planners = Collections.unmodifiableMap(byName);
    return this;
  }

  /**
   * Reads the files saved for blue again, for a field that is mirrored: loading them took red to be blue turned half
   * a turn. Files saved for red are the same on either field.
   */
  void mirrorOlderFiles() {
    olderPaths.forEach((name, file) -> paths.put(name, build(file, robot, FieldFrame.BLUE_MIRROR)));
    if (projectFile != null) {
      loadNamedPoints(projectFile, FieldFrame.BLUE_MIRROR);
    }
  }

  /** The editor's named points ({@code namedPoints} in .pathproject.json), for red; none if absent. */
  private void loadNamedPoints(File file, FieldFrame blueFrame) {
    if (!file.isFile()) {
      return;
    }
    Map<String, double[]> points = new LinkedHashMap<>();
    try {
      Map<String, Object> project = PathFile.asMap(Json.parse(read(file)), "project file");
      if (project.get("settings") instanceof Map<?, ?> settings && settings.get("javaPackage") instanceof String pkg) {
        namesPackage = pkg;
      }
      PathFile.Turn turn = PathFile.Turn.ofSchema((int) PathFile.number(project, "schema", 1.0),
          PROJECT_FRAME_2027_SCHEMA, PROJECT_FOR_RED_SCHEMA, blueFrame);
      Object list = project.get("namedPoints");
      if (list instanceof List<?> l) {
        for (Object o : l) {
          Map<String, Object> m = PathFile.asMap(o, "named point");
          double x = PathFile.number(m, "x", Double.NaN);
          double y = PathFile.number(m, "y", Double.NaN);
          points.put(String.valueOf(m.get("name")), new double[] {turn.x(x), turn.y(y)});
        }
      }
    } catch (RuntimeException e) {
      throw new IllegalStateException("named points in " + file + ": " + e.getMessage(), e);
    }
    namedPoints = Collections.unmodifiableMap(points);
  }

  /** The planner over field.json's obstacles for the bumpers, built at load. */
  public Planner planner() {
    return planners().values().iterator().next();
  }

  /** The planner for {@code footprint}'s outline: a name from robot.json's footprints, or {@code "bumpers"}. */
  public Planner planner(String footprint) {
    Planner p = planners().get(footprint);
    if (p == null) {
      throw new NoSuchElementException("no footprint named " + footprint + " (have " + planners.keySet()
          + "; robot.json's footprints)");
    }
    return p;
  }

  /** The footprints there are planners for, the bumpers first. */
  public Set<String> footprintNames() {
    return planners().keySet();
  }

  private Map<String, Planner> planners() {
    if (planners.isEmpty()) {
      loadField(new File("-"), PlannerConfig.DEFAULT); // a library built from a robot alone: an empty field
    }
    return planners;
  }

  /** True when the obstacles came from a field.json (false: an empty field). */
  public boolean hasFieldFile() {
    return fieldFromFile;
  }

  /** The editor's named points by name, {x, y} for red. */
  public Map<String, double[]> namedPoints() {
    return namedPoints;
  }

  /** A named point, {x, y} for red. */
  public double[] namedPoint(String name) {
    double[] p = namedPoints.get(name);
    if (p == null) {
      throw new NoSuchElementException("no named point " + name + " (have " + namedPoints.keySet() + ")");
    }
    return p;
  }

  /** A named point by its generated name ({@code Points.X}), {x, y} for red. */
  public double[] namedPoint(PointId point) {
    return namedPoint(point.pointName());
  }

  /** How long reading field.json and building the planners took, milliseconds. */
  public double fieldMillis() {
    return fieldMillis;
  }

  /** Loads every {@code *.path.json} (and builds it) and {@code *.auto.json} in {@code dir}. A bad file fails loudly, at boot. */
  public static PathLibrary loadAll(File dir, RobotConfig robot) {
    long t0 = System.nanoTime();
    Map<String, Path> built = new TreeMap<>();
    Map<String, File> older = new TreeMap<>();
    Map<String, String> hashes = new HashMap<>();
    File[] files = dir.listFiles((d, name) -> name.endsWith(SUFFIX));
    if (files != null) {
      for (File f : files) {
        String name = f.getName().substring(0, f.getName().length() - SUFFIX.length());
        built.put(name, build(f, robot, FieldFrame.BLUE_HALF_TURN));
        hashes.put(f.getName(), FileHash.of(read(f)));
        if (PathFile.number(PathFile.asMap(Json.parse(read(f)), "path"), "schema", 1.0) < PathFile.DRAWN_FOR_RED_SCHEMA) {
          older.put(name, f);
        }
      }
    }
    PathLibrary lib =
        new PathLibrary(built, older, readAutos(dir, built.keySet()), robot, (System.nanoTime() - t0) / 1e6);
    lib.hashes.putAll(hashes);
    return lib;
  }

  private static Path build(File file, RobotConfig robot, FieldFrame blueFrame) {
    try {
      return Path.build(PathFile.read(read(file), blueFrame), robot);
    } catch (RuntimeException e) {
      throw new IllegalStateException("path " + file + ": " + e.getMessage(), e);
    }
  }

  /** Every {@code *.auto.json} in {@code dir}. */
  private static Map<String, AutoFile> readAutos(File dir, Set<String> pathNames) {
    Map<String, AutoFile> autos = new TreeMap<>();
    File[] files = dir.listFiles((d, name) -> name.endsWith(AUTO_SUFFIX));
    if (files != null) {
      for (File f : files) {
        try {
          AutoFile auto = AutoFile.read(read(f));
          for (AutoFile.Step step : auto.steps()) {
            if (step.path() != null && !pathNames.contains(step.path())) {
              throw new IllegalArgumentException("no path file " + step.path() + SUFFIX + " (have " + pathNames + ")");
            }
          }
          autos.put(f.getName().substring(0, f.getName().length() - AUTO_SUFFIX.length()), auto);
        } catch (RuntimeException e) {
          throw new IllegalStateException("auto " + f + ": " + e.getMessage(), e);
        }
      }
    }
    return autos;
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

  /** {@link FileHash} of the file the path {@code name} was built from. */
  public String pathHash(String name) {
    return hashes.getOrDefault(name + SUFFIX, "");
  }

  /** {@link FileHash} of robot.json, or "" with none (the defaults). */
  public String robotHash() {
    return hashes.getOrDefault(ROBOT_FILE, "");
  }

  /** {@link FileHash} of field.json, or "" with none (an open floor). */
  public String fieldHash() {
    return hashes.getOrDefault(FIELD_FILE, "");
  }

  /** The files a path came from, each as {@code "<file> <hash>"}: {@code path}'s, or field.json's when it is null, and robot.json's. */
  String[] filesOf(String path) {
    return Stream.of(path == null ? FIELD_FILE : path + SUFFIX, ROBOT_FILE).filter(hashes::containsKey)
        .map(file -> file + " " + hashes.get(file)).toArray(String[]::new);
  }

  public Map<String, Path> all() {
    return Collections.unmodifiableMap(paths);
  }

  public RobotConfig robot() {
    return robot;
  }

  /** The auto read from {@code <name>.auto.json}. */
  public AutoFile auto(String name) {
    AutoFile a = autos.get(name);
    if (a == null) {
      throw new NoSuchElementException("no auto named " + name + " (have " + autos.keySet() + ")");
    }
    return a;
  }

  /** Every auto by name, sorted. */
  public Map<String, AutoFile> autos() {
    return autos;
  }

  /** Every event name the loaded path files use and command the autos run, sorted. */
  public Set<String> eventNames() {
    Set<String> names = new TreeSet<>();
    for (Path p : paths.values()) {
      for (PathEvent e : p.spec().events()) {
        names.add(e.name());
      }
    }
    for (AutoFile a : autos.values()) {
      a.steps().stream().filter(s -> s.command() != null).forEach(s -> names.add(s.command()));
    }
    return names;
  }

  /** How long loading and building took, milliseconds. */
  public double buildMillis() {
    return buildMillis;
  }
}
