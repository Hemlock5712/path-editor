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
 * <p>With Motion Magic velocity on the drive motors, also give each request its {@code rampsMPSSq} as the request's
 * acceleration. Leave the ramp's own feed-forward (kA) at 0: the current already holds the push.
 *
 * @param accelerationsMPSSq each module's acceleration along its direction: its push over its share of the mass
 *     (the robot's mass over the module count)
 * @param linearForcesNewtons the push along each module's direction
 * @param torqueCurrentsAmps the current in each drive motor that makes that push
 * @param robotRelativeForcesXNewtons each module's whole push, forward
 * @param robotRelativeForcesYNewtons each module's whole push, left
 * @param rampsMPSSq how hard each drive motor should ramp to the speed sent with this, so it gets there as the next one
 *     arrives (see {@link frc.team5712.path.follow.WheelRamps}). Not the same as {@code accelerationsMPSSq}, which is a
 *     push. 0 is "use the motor's own ramp", as Phoenix reads a 0: on a command's first loop, on a stop, and on
 *     everything {@link DriverAssist} sends
 */
public record DriveFeedforwards(
    double[] accelerationsMPSSq,
    double[] linearForcesNewtons,
    double[] torqueCurrentsAmps,
    double[] robotRelativeForcesXNewtons,
    double[] robotRelativeForcesYNewtons,
    double[] rampsMPSSq) {

  /** Without ramps: every motor uses its own. */
  public DriveFeedforwards(double[] accelerationsMPSSq, double[] linearForcesNewtons, double[] torqueCurrentsAmps,
      double[] robotRelativeForcesXNewtons, double[] robotRelativeForcesYNewtons) {
    this(accelerationsMPSSq, linearForcesNewtons, torqueCurrentsAmps, robotRelativeForcesXNewtons,
        robotRelativeForcesYNewtons, new double[accelerationsMPSSq.length]);
  }

  /** No feed-forward for any of {@code moduleCount} modules. */
  public static DriveFeedforwards zeros(int moduleCount) {
    return new DriveFeedforwards(new double[moduleCount], new double[moduleCount], new double[moduleCount],
        new double[moduleCount], new double[moduleCount]);
  }
}
