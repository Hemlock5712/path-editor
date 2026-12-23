package frc.team5712.path.plan;

import frc.team5712.path.core.Path;
import java.util.List;

/**
 * What {@link Planner#plan} produced.
 *
 * @param path the path to follow, or null when there is no route ({@link #failure} says why)
 * @param waypoints the route's corners, start and goal included, each {x, y}
 * @param routeLengthMeters length of the corner-to-corner route (before its corners are rounded)
 * @param straightLineMeters start to goal in a straight line
 * @param tightenings how many times a corner that came too close was made tighter
 * @param clear true when the robot's outline keeps the margin everywhere; where the start or goal is already closer than
 *     that, when it comes no closer. A plan that isn't clear is still returned: check this if touching something matters
 * @param minClearanceMeters the smallest gap between the outline and an obstacle or wall along the path;
 *     below 0 when they overlap
 * @param totalMicros the whole query
 */
public record PlanResult(
    Path path,
    List<double[]> waypoints,
    double routeLengthMeters,
    double straightLineMeters,
    int tightenings,
    boolean clear,
    double minClearanceMeters,
    double totalMicros,
    String failure) {

  static PlanResult failed(String why, double straight, double micros) {
    return new PlanResult(null, List.of(), Double.NaN, straight, 0, false, Double.NaN, micros, why);
  }

  public boolean ok() {
    return path != null;
  }
}
