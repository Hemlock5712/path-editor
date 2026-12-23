package frc.team5712.path.core;

/**
 * A chain of quintic Hermite pieces through the waypoints, with curvature continuous at every knot.
 *
 * <p><b>In plain words.</b> This draws the smooth curve through the waypoints you placed. Between each pair of
 * waypoints it fits one curved piece, and the pieces meet with the same direction and the same bend, so the robot
 * never has to jerk its wheels at a waypoint. <b>You can treat it as a black box:</b> waypoints go in, a smooth curve
 * comes out. {@link PathGeometry} then measures it in metres. The rest of this comment is the maths, for whoever
 * changes it.
 *
 * <p>Piece {@code k} runs from waypoint {@code k} to {@code k + 1} with a local parameter
 * {@code u ∈ [0, 1]}. Each end of a piece is pinned by a position, a first derivative {@code V} and a
 * second derivative {@code A}:
 *
 * <ul>
 *   <li>{@code V = a·d}: {@code d} is the waypoint's unit tangent and {@code a} the piece's estimated
 *       arc length, {@code tangentScale × chord × h / sin h}, where {@code h} is half the turn the two
 *       end tangents make against the chord (capped at π/2). That is the exact arc length when the
 *       piece is a circular arc, which keeps the speed |p'| nearly constant along the piece. Each
 *       piece scales by its own length, so short and long neighbours both stay loop-free.
 *   <li>{@code A = a²·κ·n}: {@code n} is the unit normal and {@code κ} the curvature chosen for that
 *       knot. With no along-tangent part, the curvature of either piece at the knot is exactly
 *       {@code (V × A) / a³ = κ}, so the two pieces agree on κ whatever κ is: G2 by construction.
 * </ul>
 *
 * <p>The knot curvatures are chosen to make the curve as smooth as possible: they minimise
 * {@code Σ ∫|p'''(u)|² du / L⁵} (roughly the integral of the squared third derivative along the arc,
 * so long and short pieces count fairly). Each piece couples only its two knots, so this is one
 * tridiagonal solve, O(N). With the arc-length magnitudes above, points on a circle give that
 * circle's constant curvature.
 */
public final class QuinticSpline {
  private final int segmentCount;
  private final double[] originX;
  private final double[] originY;
  // Power-basis coefficients c1..c5 per piece, relative to the piece's start point:
  // p(u) = origin + c1 u + c2 u² + c3 u³ + c4 u⁴ + c5 u⁵.
  private final double[] cx;
  private final double[] cy;
  private final double[] chordMeters;

  /** Reads what {@code QuinticSpline::write} (rust/src/spline.rs) wrote: for each piece its start, its x and y coefficients and its chord. */
  QuinticSpline(NumberReader in) {
    segmentCount = in.count();
    originX = new double[segmentCount];
    originY = new double[segmentCount];
    cx = new double[5 * segmentCount];
    cy = new double[5 * segmentCount];
    chordMeters = new double[segmentCount];
    for (int k = 0; k < segmentCount; k++) {
      originX[k] = in.next();
      originY[k] = in.next();
      System.arraycopy(in.next(5), 0, cx, 5 * k, 5);
      System.arraycopy(in.next(5), 0, cy, 5 * k, 5);
      chordMeters[k] = in.next();
    }
  }

  /** Number of pieces (waypoints − 1). */
  public int segmentCount() {
    return segmentCount;
  }

  /** Straight-line distance between waypoints {@code k} and {@code k + 1}. */
  public double chordMeters(int k) {
    return chordMeters[k];
  }

  /**
   * Evaluates piece {@code k} at {@code u}. Writes x, y, x', y', x'', y'', x''', y''' (derivatives
   * with respect to u) into {@code out[0..7]}.
   */
  public void evaluate(int k, double u, double[] out) {
    int o = 5 * k;
    double x1 = cx[o];
    double x2 = cx[o + 1];
    double x3 = cx[o + 2];
    double x4 = cx[o + 3];
    double x5 = cx[o + 4];
    double y1 = cy[o];
    double y2 = cy[o + 1];
    double y3 = cy[o + 2];
    double y4 = cy[o + 3];
    double y5 = cy[o + 4];
    out[0] = originX[k] + u * (x1 + u * (x2 + u * (x3 + u * (x4 + u * x5))));
    out[1] = originY[k] + u * (y1 + u * (y2 + u * (y3 + u * (y4 + u * y5))));
    out[2] = x1 + u * (2.0 * x2 + u * (3.0 * x3 + u * (4.0 * x4 + u * 5.0 * x5)));
    out[3] = y1 + u * (2.0 * y2 + u * (3.0 * y3 + u * (4.0 * y4 + u * 5.0 * y5)));
    out[4] = 2.0 * x2 + u * (6.0 * x3 + u * (12.0 * x4 + u * 20.0 * x5));
    out[5] = 2.0 * y2 + u * (6.0 * y3 + u * (12.0 * y4 + u * 20.0 * y5));
    out[6] = 6.0 * x3 + u * (24.0 * x4 + u * 60.0 * x5);
    out[7] = 6.0 * y3 + u * (24.0 * y4 + u * 60.0 * y5);
  }

  /** |p'(u)| on piece {@code k}: metres of arc per unit of u. */
  public double speed(int k, double u) {
    int o = 5 * k;
    double dx = cx[o] + u * (2.0 * cx[o + 1] + u * (3.0 * cx[o + 2] + u * (4.0 * cx[o + 3] + u * 5.0 * cx[o + 4])));
    double dy = cy[o] + u * (2.0 * cy[o + 1] + u * (3.0 * cy[o + 2] + u * (4.0 * cy[o + 3] + u * 5.0 * cy[o + 4])));
    return Math.sqrt(dx * dx + dy * dy);
  }
}
