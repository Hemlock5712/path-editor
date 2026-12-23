package frc.team5712.path.plan;

import java.util.Arrays;

/**
 * A convex polygon, counter-clockwise, stored as flat coordinate arrays. Immutable.
 *
 * <p>{@link #of} takes the convex hull of whatever it is given, so a concave obstacle is planned
 * around as its hull (conservative).
 */
public final class ConvexPolygon {
  private final double[] xs;
  private final double[] ys;

  private ConvexPolygon(double[] xs, double[] ys) {
    if (xs.length < 3) {
      throw new IllegalArgumentException("a polygon needs at least three distinct corners");
    }
    this.xs = xs;
    this.ys = ys;
  }

  /** The convex hull of the points (Andrew's monotone chain), counter-clockwise. */
  public static ConvexPolygon of(double[][] points) {
    double[][] p = points.clone();
    Arrays.sort(p, (a, b) -> a[0] != b[0] ? Double.compare(a[0], b[0]) : Double.compare(a[1], b[1]));
    int n = p.length;
    double[][] hull = new double[2 * n][];
    int k = 0;
    for (int i = 0; i < n; i++) {
      while (k >= 2 && cross(hull[k - 2], hull[k - 1], p[i]) <= 1e-12) {
        k--;
      }
      hull[k++] = p[i];
    }
    for (int i = n - 2, t = k + 1; i >= 0; i--) {
      while (k >= t && cross(hull[k - 2], hull[k - 1], p[i]) <= 1e-12) {
        k--;
      }
      hull[k++] = p[i];
    }
    int m = k - 1; // the last point repeats the first
    double[] xs = new double[m];
    double[] ys = new double[m];
    for (int i = 0; i < m; i++) {
      xs[i] = hull[i][0];
      ys[i] = hull[i][1];
    }
    return new ConvexPolygon(xs, ys);
  }

  private static double cross(double[] o, double[] a, double[] b) {
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  }

  public int size() {
    return xs.length;
  }

  public double x(int i) {
    return xs[i];
  }

  public double y(int i) {
    return ys[i];
  }
}
