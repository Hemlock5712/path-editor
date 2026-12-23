package frc.team5712.path.tools;

import frc.team5712.path.core.Footprint;
import frc.team5712.path.core.Path;
import frc.team5712.path.core.PathSample;
import frc.team5712.path.core.Pose;
import frc.team5712.path.plan.ConvexPolygon;
import frc.team5712.path.plan.FieldMap;

/**
 * Measures how close the robot is to things, for tests: worked out here from the field's corners, sharing nothing with
 * the planner in {@code rust/} it judges.
 */
public final class ClearanceJudge {
  private final FieldMap field;
  private final Footprint outline;

  public ClearanceJudge(FieldMap field, Footprint outline) {
    this.field = field;
    this.outline = outline;
  }

  /** From the outline, standing at a pose, to the nearest obstacle or wall, metres; 0 when it touches one. */
  public double clearance(double x, double y, double heading) {
    double c = Math.cos(heading);
    double s = Math.sin(heading);
    double[] along = {outline.frontMeters(), -outline.backMeters(), -outline.backMeters(), outline.frontMeters()};
    double[] left = {outline.leftMeters(), outline.leftMeters(), -outline.rightMeters(), -outline.rightMeters()};
    double[] qx = new double[4];
    double[] qy = new double[4];
    double best = Double.POSITIVE_INFINITY;
    for (int i = 0; i < 4; i++) {
      qx[i] = x + c * along[i] - s * left[i];
      qy[i] = y + s * along[i] + c * left[i];
      best = Math.min(best, walls(qx[i], qy[i]));
    }
    for (ConvexPolygon o : field.obstacles()) {
      best = Math.min(best, distance(corners(o, true), corners(o, false), qx, qy));
    }
    return Math.max(0.0, best);
  }

  public double clearance(Pose p) {
    return clearance(p.xMeters(), p.yMeters(), p.headingRadians());
  }

  /** The smallest {@link #clearance} along a path, every centimetre. */
  public double clearance(Path path) {
    double min = Double.POSITIVE_INFINITY;
    int steps = Math.max(200, (int) Math.ceil(path.lengthMeters() / 0.01)); // a turn on the spot is 1 mm long
    for (int i = 0; i <= steps; i++) {
      PathSample p = path.sample(path.lengthMeters() * i / steps);
      min = Math.min(min, clearance(p.xMeters(), p.yMeters(), p.headingRadians()));
    }
    return min;
  }

  /** From the robot's centre to the nearest obstacle or wall, metres; 0 inside one. */
  public double centerClearance(double x, double y) {
    double best = walls(x, y);
    for (ConvexPolygon o : field.obstacles()) {
      best = Math.min(best, distance(corners(o, true), corners(o, false), new double[] {x}, new double[] {y}));
    }
    return Math.max(0.0, best);
  }

  private double walls(double x, double y) {
    return Math.min(field.lengthMeters() / 2 - Math.abs(x), field.widthMeters() / 2 - Math.abs(y));
  }

  private static double[] corners(ConvexPolygon o, boolean x) {
    double[] out = new double[o.size()];
    for (int i = 0; i < out.length; i++) {
      out[i] = x ? o.x(i) : o.y(i);
    }
    return out;
  }

  /** Between two convex shapes given by their corners, counter-clockwise (a single corner is a point). */
  private static double distance(double[] px, double[] py, double[] qx, double[] qy) {
    if (inside(px, py, qx[0], qy[0]) || (qx.length > 2 && inside(qx, qy, px[0], py[0]))) {
      return 0.0;
    }
    double best = Double.POSITIVE_INFINITY;
    for (int i = 0; i < px.length; i++) {
      int j = (i + 1) % px.length;
      for (int k = 0; k < qx.length; k++) {
        int l = (k + 1) % qx.length;
        if (segmentsCross(px[i], py[i], px[j], py[j], qx[k], qy[k], qx[l], qy[l])) {
          return 0.0;
        }
        best = Math.min(best, segmentPointDistance(px[i], py[i], px[j], py[j], qx[k], qy[k]));
        best = Math.min(best, segmentPointDistance(qx[k], qy[k], qx[l], qy[l], px[i], py[i]));
      }
    }
    return best;
  }

  private static double segmentPointDistance(double ax, double ay, double bx, double by, double px, double py) {
    double ex = bx - ax;
    double ey = by - ay;
    double l2 = ex * ex + ey * ey;
    double t = l2 == 0 ? 0 : Math.max(0.0, Math.min(1.0, ((px - ax) * ex + (py - ay) * ey) / l2));
    return Math.hypot(px - ax - t * ex, py - ay - t * ey);
  }

  private static boolean inside(double[] qx, double[] qy, double x, double y) {
    int m = qx.length;
    for (int k = 0; k < m; k++) {
      int l = (k + 1) % m;
      if ((qx[l] - qx[k]) * (y - qy[k]) - (qy[l] - qy[k]) * (x - qx[k]) < 0) {
        return false;
      }
    }
    return true;
  }

  private static boolean segmentsCross(
      double ax, double ay, double bx, double by, double cx, double cy, double dx, double dy) {
    double d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    double d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
    double d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
    double d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
    return d1 * d2 < 0 && d3 * d4 < 0;
  }
}
