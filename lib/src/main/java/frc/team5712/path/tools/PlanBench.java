package frc.team5712.path.tools;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.Pose;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.plan.FieldMap;
import frc.team5712.path.plan.Pathfinder;
import frc.team5712.path.plan.PlanResult;
import frc.team5712.path.plan.PlannerConfig;
import java.util.Arrays;
import java.util.Locale;
import java.util.Random;

/**
 * Times the pathfinder on random plans across a field, for comparing with the Rust port: {@code rust/examples/
 * plan_bench.rs} plans the same starts and goals and prints the same line. The check at the end is the sum of the
 * planned times; it must match between the two.
 *
 * <pre>
 * java -cp lib/build/libs/pathcore.jar frc.team5712.path.tools.PlanBench field.json [plans] [warm-up plans]
 * </pre>
 */
public final class PlanBench {
  private PlanBench() {}

  public static void main(String[] args) throws Exception {
    int plans = args.length > 1 ? Integer.parseInt(args[1]) : 5000;
    int warmUp = args.length > 2 ? Integer.parseInt(args[2]) : 3000;
    long t0 = System.nanoTime();
    Pathfinder pf = new Pathfinder(FieldMap.read(java.nio.file.Path.of(args[0])), RobotConfig.DEFAULT, PlannerConfig.DEFAULT);
    double bootMs = (System.nanoTime() - t0) / 1e6;
    Random r = new Random(5712);
    double[] ms = new double[plans];
    double first = 0;
    double check = 0;
    int clear = 0;
    for (int i = -warmUp; i < plans; i++) {
      Pose start = pose(r);
      FieldSpeeds v = i % 2 == 0 ? new FieldSpeeds(0, 0, 0) : new FieldSpeeds(r.nextDouble() * 6 - 3, r.nextDouble() * 6 - 3, 0);
      Pose goal = pose(r);
      long t = System.nanoTime();
      PlanResult p = pf.plan(start, v, goal);
      double took = (System.nanoTime() - t) / 1e6;
      if (i == -warmUp) {
        first = took;
      }
      if (i >= 0) {
        ms[i] = took;
        check += p.ok() ? p.path().totalTimeSeconds() : 0;
        clear += p.ok() && p.clear() ? 1 : 0;
      }
    }
    double mean = Arrays.stream(ms).average().orElse(Double.NaN);
    Arrays.sort(ms);
    System.out.printf(Locale.ROOT,
        "java: boot %.2f, first %.3f, mean %.3f, median %.3f, p95 %.3f, p99 %.3f, worst %.3f ms; %d/%d clear, check %.9f%n",
        bootMs, first, mean, ms[plans / 2], ms[(int) (plans * 0.95)], ms[(int) (plans * 0.99)], ms[plans - 1], clear, plans, check);
  }

  private static Pose pose(Random r) {
    return new Pose(r.nextDouble() * 15 - 7.5, r.nextDouble() * 7 - 3.5, (r.nextDouble() * 2 - 1) * Math.PI);
  }
}
