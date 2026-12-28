package frc.team5712.path.core;

/**
 * The frame a path is followed in. Paths are authored for red. On blue, nothing is rebuilt: each
 * loop converts the measured pose into the red frame, follows the red path, and converts the
 * output speeds back. The frame is WPILib 2027's: the origin at the field centre and +X towards the blue
 * alliance wall, so red's half is x &lt; 0. Both flips are linear maps that fix the origin, and each is its
 * own inverse:
 *
 * <ul>
 *   <li>{@link #BLUE_HALF_TURN}: rotationally symmetric fields. (x, y) → (−x, −y), θ → θ + π,
 *       (vx, vy) → (−vx, −vy), ω unchanged.
 *   <li>{@link #BLUE_MIRROR}: mirror-symmetric fields, mirrored across x = 0. x → −x, θ → π − θ,
 *       vx → −vx, ω → −ω.
 * </ul>
 *
 * Neither changes arc length, |κ|, the heading profile's |dθ/ds| or the velocity profile, so the
 * red plan is the blue plan.
 */
public enum FieldFrame {
  RED,
  BLUE_HALF_TURN,
  BLUE_MIRROR;

  /** A point from this frame into red (also red into this frame: the map is its own inverse). */
  public Vec2 toRed(Vec2 p) {
    return switch (this) {
      case RED -> p;
      case BLUE_HALF_TURN -> new Vec2(-p.x(), -p.y());
      case BLUE_MIRROR -> new Vec2(-p.x(), p.y());
    };
  }

  public Vec2 fromRed(Vec2 p) {
    return toRed(p);
  }

  /** A heading from this frame into red, wrapped to (-π, π]. */
  public double headingToRed(double radians) {
    return switch (this) {
      case RED -> radians;
      case BLUE_HALF_TURN -> Angles.wrap(radians + Math.PI);
      case BLUE_MIRROR -> Angles.wrap(Math.PI - radians);
    };
  }

  public double headingFromRed(double radians) {
    return headingToRed(radians);
  }

  public Pose toRed(Pose pose) {
    return switch (this) {
      case RED -> pose;
      case BLUE_HALF_TURN ->
          new Pose(-pose.xMeters(), -pose.yMeters(), headingToRed(pose.headingRadians()));
      case BLUE_MIRROR ->
          new Pose(-pose.xMeters(), pose.yMeters(), headingToRed(pose.headingRadians()));
    };
  }

  public Pose fromRed(Pose pose) {
    return toRed(pose);
  }

  public FieldSpeeds toRed(FieldSpeeds v) {
    return switch (this) {
      case RED -> v;
      case BLUE_HALF_TURN ->
          new FieldSpeeds(-v.vxMetersPerSecond(), -v.vyMetersPerSecond(), v.omegaRadPerSec());
      case BLUE_MIRROR ->
          new FieldSpeeds(-v.vxMetersPerSecond(), v.vyMetersPerSecond(), -v.omegaRadPerSec());
    };
  }

  public FieldSpeeds fromRed(FieldSpeeds v) {
    return toRed(v);
  }

  /** True when the map reverses handedness (left turns become right turns, κ changes sign). */
  public boolean mirrors() {
    return this == BLUE_MIRROR;
  }
}
