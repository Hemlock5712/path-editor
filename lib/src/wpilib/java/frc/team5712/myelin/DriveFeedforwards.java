package frc.team5712.myelin;

/**
 * Each module's drive feed-forward for one loop, in the drivetrain's module order, shaped like PathPlanner's
 * {@code DriveFeedforwards} so code written for one reads the same with the other (see {@link
 * frc.team5712.path.follow.WheelFeedforwards}). Hand a drive motor's velocity loop the one it takes: {@code
 * torqueCurrentsAmps} for torque-current control, or that times the winding resistance for voltage control.
 *
 * <p>The module's direction is the one asked for. A module that turns itself round to the opposite angle (and
 * runs its wheel backward) must turn the feed-forward round too, and one that isn't there yet only gets the part
 * along where it points: multiply by the cosine of the angle from where it was asked to point to where it points.
 *
 * @param accelerationsMPSSq each module's acceleration along its direction: its push over its share of the mass
 *     (the robot's mass over the module count)
 * @param linearForcesNewtons the push along each module's direction
 * @param torqueCurrentsAmps the current in each drive motor that makes that push
 * @param robotRelativeForcesXNewtons each module's whole push, forward
 * @param robotRelativeForcesYNewtons each module's whole push, left
 */
public record DriveFeedforwards(
    double[] accelerationsMPSSq,
    double[] linearForcesNewtons,
    double[] torqueCurrentsAmps,
    double[] robotRelativeForcesXNewtons,
    double[] robotRelativeForcesYNewtons) {

  /** No feed-forward for any of {@code moduleCount} modules. */
  public static DriveFeedforwards zeros(int moduleCount) {
    return new DriveFeedforwards(new double[moduleCount], new double[moduleCount], new double[moduleCount],
        new double[moduleCount], new double[moduleCount]);
  }
}
