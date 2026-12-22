package frc.team5712.path.plan;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.Pose;

/**
 * Something that plans a path round the field's obstacles: {@link PosePlanner}, which robots use, or the older
 * {@link Pathfinder}, which the editor's "Route around" still matches and robots fall back to.
 */
public interface Planner {
  /**
   * Plans from the robot's pose and velocity to the goal, arriving at {@code endSpeed} in the direction
   * {@code endTangent} (NaN = any).
   */
  PlanResult plan(Pose start, FieldSpeeds startVelocity, Pose goal, double endSpeed, double endTangent);

  /** Plans to a stop at the goal. */
  default PlanResult plan(Pose start, FieldSpeeds startVelocity, Pose goal) {
    return plan(start, startVelocity, goal, 0.0, Double.NaN);
  }

  FieldMap field();

  PlannerConfig config();

  /** The gap from the robot's outline, standing at {@code pose}, to the nearest obstacle or wall; not above 0 when they touch. */
  double clearanceMeters(Pose pose);

  /**
   * Plans {@code queries} times between points spread over the field and throws the results away, so the JIT has
   * compiled the code before the first real plan. Call it once at boot. Returns the time it took, milliseconds.
   */
  default double warmUp(int queries) {
    long t0 = System.nanoTime();
    // field-sized plans whatever the floor's size (an open floor with no field file is far larger)
    double hx = Math.min(field().lengthMeters() / 2 - config().growMeters() - 0.1, 8.0);
    double hy = Math.min(field().widthMeters() / 2 - config().growMeters() - 0.1, 4.0);
    FieldSpeeds still = new FieldSpeeds(0, 0, 0);
    for (int i = 0; i < queries; i++) {
      // a fixed spread of points (no randomness at boot): across the field and back along the diagonals
      double u = (i + 0.5) / queries;
      Pose a = new Pose(-hx + 2 * hx * u, -hy + 2 * hy * ((i * 7 % queries) + 0.5) / queries, 0.0);
      Pose b = new Pose(hx - 2 * hx * u, hy - 2 * hy * ((i * 3 % queries) + 0.5) / queries, Math.PI / 2);
      plan(a, still, b);
    }
    return (System.nanoTime() - t0) / 1e6;
  }
}
