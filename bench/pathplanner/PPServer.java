import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.pathplanner.lib.config.ModuleConfig;
import com.pathplanner.lib.config.PIDConstants;
import com.pathplanner.lib.config.PathFollowerGains;
import com.pathplanner.lib.config.RobotConfig;
import com.pathplanner.lib.config.SwerveDriveConfig;
import com.pathplanner.lib.path.PathConstraints;
import com.pathplanner.lib.path.PathPlannerPath;
import com.pathplanner.lib.path.PathPlannerPath.DistanceTransition;
import com.pathplanner.lib.path.PathPlannerPath.EndTolerance;
import com.pathplanner.lib.path.Waypoint;
import com.pathplanner.lib.pathfinding.GridPathfinder;
import com.pathplanner.lib.pathfinding.Pathfinding;
import com.pathplanner.lib.util.swerve.SwerveSetpoint;
import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import org.wpilib.hardware.hal.HAL;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.math.geometry.Translation2d;
import org.wpilib.math.kinematics.ChassisVelocities;
import org.wpilib.math.kinematics.SwerveModuleVelocity;
import org.wpilib.math.system.DCMotor;
import org.wpilib.system.RobotController;

/**
 * PathPlannerLib's own robot code (branch new-path) behind a JSON-lines pipe, for the bench. Every step is one
 * SwerveDriveConfig.Motion.tick(): what its follow and pathfind commands run on a robot, setpoint generator and
 * wheel forces included. Nothing of PathPlanner's is copied or changed here. See build.py.
 */
public final class PPServer {
  private RobotConfig robot;
  private SwerveDriveConfig drive;
  private SwerveDriveConfig.Motion motion;
  private Pose2d pose = Pose2d.ZERO;
  private ChassisVelocities speeds = new ChassisVelocities();
  private SwerveSetpoint out;

  public static void main(String[] args) throws Exception {
    var stdout = new PrintStream(System.out, true, StandardCharsets.UTF_8);
    System.setOut(System.err); // anything a library prints must not reach the pipe
    if (!HAL.initialize()) throw new IllegalStateException("HAL"); // the setpoint generator reads the battery
    System.err.println("battery " + RobotController.getBatteryVoltage() + " V");
    var in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    var server = new PPServer();
    for (String line = in.readLine(); line != null; line = in.readLine()) {
      String reply;
      try {
        var m = JsonParser.parseString(line).getAsJsonObject();
        if (m.get("op").getAsString().equals("quit")) return;
        reply = server.handle(m).toString();
      } catch (Exception e) {
        e.printStackTrace();
        var o = new JsonObject();
        o.addProperty("error", String.valueOf(e));
        reply = o.toString();
      }
      stdout.println(reply);
    }
  }

  private static double num(JsonObject m, String k) {
    return m.get(k).getAsDouble();
  }

  private void measure(JsonObject m) {
    var p = m.getAsJsonArray("pose");
    var v = m.getAsJsonArray("vel"); // field-relative, as the bench measures it
    pose = new Pose2d(p.get(0).getAsDouble(), p.get(1).getAsDouble(), Rotation2d.fromRadians(p.get(2).getAsDouble()));
    speeds = new ChassisVelocities(v.get(0).getAsDouble(), v.get(1).getAsDouble(), v.get(2).getAsDouble())
        .toRobotRelative(pose.getRotation());
  }

  private static PIDConstants p(double kp) {
    return new PIDConstants(kp, 0, 0);
  }

  /** The robot model, the gains and (for pathfinding) the navgrid file. */
  private void config(JsonObject m) {
    var motor = new DCMotor(12.0, num(m, "stallTorque"), num(m, "stallCurrent"), 0.0, num(m, "freeSpeed"), 1)
        .withReduction(num(m, "gearing"));
    var module = new ModuleConfig(num(m, "wheelRadius"), num(m, "cof"), motor, num(m, "currentLimit"), 0.0);
    double a = num(m, "moduleXY");
    robot = new RobotConfig(num(m, "mass"), num(m, "inertia"), module, new Translation2d(a, a),
        new Translation2d(a, -a), new Translation2d(-a, a), new Translation2d(-a, -a));
    drive = new SwerveDriveConfig(robot, num(m, "steerRate"), () -> pose, x -> {}, () -> speeds,
        () -> robot.toSwerveModuleStates(speeds), s -> out = s, () -> false,
        new PathFollowerGains(p(num(m, "kp")), p(num(m, "kpCross")), p(num(m, "kpRotation"))),
        SwerveDriveConfig.DEFAULT_LOOP_PERIOD_SECONDS);
    if (m.has("navgrid")) Pathfinding.setPathfinder(new GridPathfinder(new File(m.get("navgrid").getAsString())));
  }

  private static PathConstraints limits(JsonObject m) {
    return new PathConstraints(num(m, "vmax"), num(m, "wmax"), num(m, "alphaMax"));
  }

  private JsonObject handle(JsonObject m) {
    var o = new JsonObject();
    switch (m.get("op").getAsString()) {
      case "config" -> config(m);
      case "follow" -> {
        measure(m);
        var wps = new ArrayList<Waypoint>();
        for (var e : m.getAsJsonArray("waypoints")) {
          var w = e.getAsJsonObject();
          var at = new Translation2d(num(w, "x"), num(w, "y"));
          wps.add(w.has("heading") ? Waypoint.pose(at, Rotation2d.fromRadians(num(w, "heading")), limits(w))
              : Waypoint.translation(at, limits(w)));
        }
        var path = PathPlannerPath.fromWaypoints(wps, new DistanceTransition(num(m, "handoff")), tolerance(m));
        motion = drive.follow(path, false, c -> false, e -> {});
      }
      case "pathfind" -> {
        measure(m);
        var g = m.getAsJsonArray("goal");
        var goal = new Pose2d(g.get(0).getAsDouble(), g.get(1).getAsDouble(), Rotation2d.fromRadians(g.get(2).getAsDouble()));
        motion = drive.pathfind(goal, limits(m), tolerance(m));
        // The search runs inside the first tick; the same search, timed, and its route
        long t0 = System.nanoTime();
        var route = Pathfinding.getCurrentPath(limits(m), goal.getRotation());
        o.addProperty("planMs", (System.nanoTime() - t0) / 1e6);
        o.addProperty("ok", route != null);
        var pts = new JsonArray();
        if (route != null) {
          for (var n : route.nodes()) {
            var q = new JsonArray();
            q.add(n.waypoint().position().getX());
            q.add(n.waypoint().position().getY());
            pts.add(q);
          }
        }
        o.add("route", pts);
        Pathfinding.setStartPosition(pose.getTranslation()); // ask again: the command consumes this one
      }
      case "step" -> {
        measure(m);
        long t0 = System.nanoTime();
        motion.tick();
        o.addProperty("stepMs", (System.nanoTime() - t0) / 1e6);
        var s = out.robotRelativeSpeeds();
        var cmd = new JsonArray();
        cmd.add(s.vx);
        cmd.add(s.vy);
        cmd.add(s.omega);
        o.add("cmd", cmd); // robot-relative, already discretized
        var ff = out.feedforwards();
        var forces = new JsonArray();
        for (int i = 0; i < 4; i++) {
          var f = new JsonArray();
          f.add(ff.robotRelativeForcesXNewtons()[i]);
          f.add(ff.robotRelativeForcesYNewtons()[i]);
          forces.add(f);
        }
        o.add("forces", forces);
        o.addProperty("done", motion.isFinished());
      }
      default -> throw new IllegalArgumentException("unknown op");
    }
    return o;
  }

  private static EndTolerance tolerance(JsonObject m) {
    return new EndTolerance(num(m, "endDistance"), num(m, "endAngle"));
  }
}
