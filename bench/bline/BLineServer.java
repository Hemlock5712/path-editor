import bline.following.DriveType;
import bline.following.FollowerSession;
import bline.path.HandoffMode;
import bline.path.Path;
import bline.path.ProjectDefaults;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.json.simple.JSONObject;
import org.json.simple.parser.JSONParser;
import org.wpilib.math.controller.PIDController;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.math.kinematics.ChassisVelocities;

/**
 * BLine-Lib's own robot code behind a JSON-lines pipe, for the bench. It reads a path file as BLine-Web writes it, and
 * every step is one FollowerSession.execute(): what its FollowPath command runs on a robot. Nothing of BLine's is copied
 * or changed here. See build.py.
 */
public final class BLineServer {
  private double now;
  private Pose2d pose = Pose2d.ZERO;
  private ChassisVelocities speeds = new ChassisVelocities();
  private ChassisVelocities out = new ChassisVelocities();
  private FollowerSession session;

  @SuppressWarnings("unchecked")
  public static void main(String[] args) throws Exception {
    var stdout = new PrintStream(System.out, true, StandardCharsets.UTF_8);
    System.setOut(System.err); // anything a library prints must not reach the pipe
    var in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    var server = new BLineServer();
    FollowerSession.setTimestampSupplier(() -> server.now); // the simulation's clock
    for (String line = in.readLine(); line != null; line = in.readLine()) {
      String reply;
      try {
        var m = (JSONObject) new JSONParser().parse(line);
        if (m.get("op").equals("quit")) return;
        reply = server.handle(m).toJSONString();
      } catch (Exception e) {
        e.printStackTrace();
        var o = new JSONObject();
        o.put("error", String.valueOf(e));
        reply = o.toJSONString();
      }
      stdout.println(reply);
    }
  }

  private static double num(JSONObject m, String k) {
    return ((Number) m.get(k)).doubleValue();
  }

  private static double[] three(JSONObject m, String k) {
    return ((List<?>) m.get(k)).stream().mapToDouble(x -> ((Number) x).doubleValue()).toArray();
  }

  private void measure(JSONObject m) {
    now = num(m, "t");
    var p = three(m, "pose");
    var v = three(m, "vel"); // field-relative, as the bench measures it
    pose = new Pose2d(p[0], p[1], Rotation2d.fromRadians(p[2]));
    speeds = new ChassisVelocities(v[0], v[1], v[2]).toRobotRelative(pose.getRotation());
  }

  private static PIDController p(double kp) {
    return new PIDController(kp, 0, 0);
  }

  @SuppressWarnings("unchecked") // json-simple's put: it is what BLine-Lib brings
  private JSONObject handle(JSONObject m) {
    var o = new JSONObject();
    switch ((String) m.get("op")) {
      case "follow" -> {
        measure(m);
        var limits = new Path.DefaultGlobalConstraints(num(m, "vmax"), num(m, "amax"), num(m, "omegaMaxDeg"),
            num(m, "alphaMaxDeg"), num(m, "endDistance"), num(m, "endDegrees"), num(m, "handoff"));
        Path.setProjectDefaults(new ProjectDefaults(limits, HandoffMode.RADIUS));
        var path = Path.fromJson(((JSONObject) m.get("path")).toJSONString(), limits);
        if (!path.isValid()) throw new IllegalArgumentException("BLine says the path is not valid");
        var config = new FollowerSession.Config(DriveType.SWERVE, () -> pose, x -> {}, () -> speeds, s -> out = s,
            p(num(m, "kp")), p(num(m, "kpRotation")), p(num(m, "kpCross")));
        session = new FollowerSession(path, config, () -> false, () -> new FollowerSession.EventRun() {
          @Override
          public void enqueue(String key) {}

          @Override
          public void cancel() {}
        });
        session.initialize();
      }
      case "step" -> {
        measure(m);
        long t0 = System.nanoTime();
        session.execute();
        o.put("stepMs", (System.nanoTime() - t0) / 1e6);
        var s = out.toFieldRelative(pose.getRotation());
        o.put("cmd", List.of(s.vx, s.vy, s.omega));
        o.put("done", session.isFinished());
      }
      default -> throw new IllegalArgumentException("unknown op");
    }
    return o;
  }
}
