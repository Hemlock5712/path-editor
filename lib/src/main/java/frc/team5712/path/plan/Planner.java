package frc.team5712.path.plan;

import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.Pose;

/** Something that plans a path round the field's obstacles: {@link Pathfinder}, or {@link PosePlanner} in Rust. */
public interface Planner {
  /**
   * Plans from the robot's pose and velocity to the goal, arriving at {@code endSpeed} in the direction
   * {@code endTangent} (NaN = any).
   */
  PlanResult plan(Pose start, FieldSpeeds startVelocity, Pose goal, double endSpeed, double endTangent);
}
