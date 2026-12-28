package frc.team5712.myelin;

import org.wpilib.math.geometry.Pose2d;

/**
 * The path the robot is following, for robot code that logs its own way ({@link Myelin#withPlanListener}). It is handed
 * over when a path starts and when one is planned again. When a path ends or can't be planned, an empty one is: no name,
 * no samples. Its arrays are shared between runs: read them, don't change them.
 *
 * @param name the path's name, "" when none is running
 * @param samples the path every 5 cm and its end, in the field frame the robot runs it in
 * @param poses the samples' poses alone, which AdvantageScope draws as a trajectory
 * @param events the names of its events, in order: {@link PathStatus#eventsFired} says how many have fired
 * @param eventMeters where each event is along the path
 * @param seconds how long it takes
 * @param files the files it came from, each with its hash: {@code "ToReef.path.json 5ec965f308"}. An on-the-fly path has
 *     field.json in place of a path file. {@code git show <hash>} prints a file that was committed
 * @param replans how many times this run has planned again (0 for a drawn path)
 * @param minClearanceMeters an on-the-fly path's distance to the nearest obstacle or wall, NaN for a drawn path
 * @param failure why the last path couldn't be planned, "" when it could. It stays until the next path starts
 */
public record PathPlan(
    String name,
    PlanSample[] samples,
    Pose2d[] poses,
    String[] events,
    double[] eventMeters,
    double seconds,
    String[] files,
    int replans,
    double minClearanceMeters,
    String failure) {
  /** No path is running. */
  static PathPlan none(String failure) {
    return new PathPlan("", new PlanSample[0], new Pose2d[0], new String[0], new double[0], 0.0, new String[0], 0,
        Double.NaN, failure);
  }
}
