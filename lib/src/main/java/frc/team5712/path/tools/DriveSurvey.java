package frc.team5712.path.tools;

import frc.team5712.path.core.Angles;
import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.Footprint;
import frc.team5712.path.core.Path;
import frc.team5712.path.core.PathSample;
import frc.team5712.path.core.Pose;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.follow.FollowerConfig;
import frc.team5712.path.plan.FieldMap;
import frc.team5712.path.plan.OnTheFly;
import frc.team5712.path.plan.Pathfinder;
import frc.team5712.path.plan.PlannerConfig;
import frc.team5712.path.plan.PosePlanner;
import frc.team5712.path.sim.FollowerSim;
import frc.team5712.path.sim.SimDrivetrain;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Drives every start and goal in a file with each planner: the real {@link OnTheFly} and follower on the simulated
 * drivetrain, measuring how close the robot itself comes to things. One CSV line a drive on standard output.
 *
 * <pre>
 * cargo run --release --example match_plans -- ../bench/fields/match_2025.json 1000 > drives.csv     (in rust/)
 * java --enable-native-access=ALL-UNNAMED -Dmyelin.library=rust/target/release/myelin_core.dll \
 *     -cp lib/build/libs/pathcore.jar frc.team5712.path.tools.DriveSurvey bench/fields/match_2025.json drives.csv
 * </pre>
 *
 * The robot starts with its speed already held, as if handed over by a path. Times are to where it stops. A third
 * argument is how far a mechanism sticks out of the front, metres; drives that then start or end touching are left out.
 */
public final class DriveSurvey {
  private static final double SUBSTEP = 0.005;
  /** The simulated floor grips as much as the tread's μ: the plan uses at most 0.9 of it. */
  private static final double GRIP = RobotConfig.DEFAULT.frictionCoefficient() * RobotConfig.GRAVITY;

  private DriveSurvey() {}

  public static void main(String[] args) throws Exception {
    FieldMap field = FieldMap.read(java.nio.file.Path.of(args[0]));
    RobotConfig robot = RobotConfig.DEFAULT;
    double extra = args.length > 2 ? Double.parseDouble(args[2]) : 0.0;
    PlannerConfig bumpers = PlannerConfig.DEFAULT;
    Footprint f = bumpers.footprint();
    PlannerConfig config = extra == 0.0 ? bumpers : bumpers.withFootprint(new Footprint("out", f.frontMeters() + extra,
        f.backMeters(), f.leftMeters(), f.rightMeters(), 0.0));
    PosePlanner fresh = new PosePlanner(field, robot, config);
    Pathfinder main = new Pathfinder(field, robot, config);
    Pathfinder wide = new Pathfinder(field, robot, config.withMargin(PlannerConfig.WIDE_MARGIN_METERS));
    FollowerConfig follower = FollowerConfig.builder(robot).latencySeconds(SimDrivetrain.responseDelaySeconds(
        SimDrivetrain.DEFAULT_LATENCY_SECONDS, SimDrivetrain.DEFAULT_LAG_SECONDS)).build();
    List<String> lines = Files.readAllLines(java.nio.file.Path.of(args[1]));
    StringBuilder out = new StringBuilder(
        "i,planner,clear,planned_room,room,plan_time,time,cross_track,heading_error,replans,finished,end_error,micros\n");
    for (String line : lines.subList(1, lines.size())) {
      double[] n = java.util.Arrays.stream(line.split(",")).mapToDouble(Double::parseDouble).toArray();
      Pose start = new Pose(n[1], n[2], n[3]);
      FieldSpeeds v = new FieldSpeeds(n[4], n[5], 0.0);
      Pose goal = new Pose(n[6], n[7], n[8]);
      if (extra != 0.0 && Math.min(fresh.clearanceMeters(start), fresh.clearanceMeters(goal)) < 0.0) {
        continue;
      }
      out.append((int) n[0]).append(",old,").append(drive(new OnTheFly(main, follower, () -> goal).preferring(wide), fresh, start, v, goal));
      out.append((int) n[0]).append(",new,").append(drive(new OnTheFly(fresh, follower, () -> goal), fresh, start, v, goal));
    }
    System.out.print(out);
  }

  private static String drive(OnTheFly otf, PosePlanner measure, Pose start, FieldSpeeds v, Pose goal) {
    SimDrivetrain sim = new SimDrivetrain(start, v, SimDrivetrain.DEFAULT_LATENCY_SECONDS,
        SimDrivetrain.DEFAULT_LAG_SECONDS, SimDrivetrain.DEFAULT_SUBSTEP_SECONDS, GRIP);
    if (!otf.start(0.0, start, v)) {
      return "false,NaN,NaN,NaN,NaN,NaN,NaN,0,false,NaN,NaN\n";
    }
    boolean clear = otf.lastPlan().clear();
    Path path = otf.lastPlan().path();
    double plannedRoom = Double.POSITIVE_INFINITY;
    int points = Math.max(200, (int) (path.lengthMeters() / 0.02));
    for (int k = 0; k <= points; k++) {
      PathSample p = path.sample(path.lengthMeters() * k / points);
      plannedRoom = Math.min(plannedRoom, measure.clearanceMeters(new Pose(p.xMeters(), p.yMeters(), p.headingRadians())));
    }
    double room = Double.POSITIVE_INFINITY;
    double off = 0.0;
    double turned = 0.0;
    double t = 0.0;
    double limit = path.totalTimeSeconds() + 6.0;
    while (!otf.isFinished() && t < limit) {
      sim.command(otf.step(t, sim.pose(), sim.velocity()));
      if (otf.follower() != null) {
        off = Math.max(off, Math.abs(otf.follower().crossTrackMeters()));
        double planned = otf.follower().activePath().sample(otf.follower().progressMeters()).headingRadians();
        turned = Math.max(turned, Math.abs(Angles.wrap(sim.pose().headingRadians() - planned)));
      }
      for (double until = t + FollowerSim.LOOP_SECONDS; t < until - 1e-9; ) {
        t += SUBSTEP;
        sim.advanceTo(t);
        room = Math.min(room, measure.clearanceMeters(sim.pose()));
      }
    }
    Pose end = sim.pose();
    return String.format(Locale.ROOT, "%b,%.4f,%.4f,%.3f,%.3f,%.4f,%.4f,%d,%b,%.4f,%.0f%n", clear, plannedRoom, room,
        path.totalTimeSeconds(), t, off, turned, otf.replans(), otf.isFinished(),
        Math.hypot(end.xMeters() - goal.xMeters(), end.yMeters() - goal.yMeters()), otf.maxPlanMicros());
  }
}
