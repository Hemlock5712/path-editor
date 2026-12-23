package frc.team5712.path.core;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.tools.FixturePaths;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import org.junit.jupiter.api.Test;

class QuinticSplineTest {
  private static QuinticSpline spline(List<Waypoint> waypoints) {
    return PathGeometryTest.geometry(waypoints).spline();
  }

  private static QuinticSpline spline(List<Waypoint> waypoints, double startCurvature) {
    return Path.build(PathSpec.of(waypoints), RobotConfig.DEFAULT, 0.01, startCurvature).geometry().spline();
  }

  private static double[] atKnot(QuinticSpline spline, int k) {
    double[] d = new double[8];
    boolean last = k == spline.segmentCount();
    spline.evaluate(last ? k - 1 : k, last ? 1.0 : 0.0, d);
    return d;
  }

  private static double knotTangent(QuinticSpline spline, int k) {
    double[] d = atKnot(spline, k);
    return Math.atan2(d[3], d[2]);
  }

  private static double knotCurvature(QuinticSpline spline, int k) {
    return curvature(atKnot(spline, k));
  }

  /** Random paths: 2-12 waypoints wandering about the field, some with fixed tangents and scales. */
  static List<Waypoint> randomWaypoints(Random rng) {
    int n = 2 + rng.nextInt(11);
    List<Waypoint> w = new ArrayList<>();
    double x = -6 + rng.nextDouble() * 2;
    double y = -3 + rng.nextDouble() * 6;
    for (int i = 0; i < n; i++) {
      double tangent = rng.nextDouble() < 0.3 ? (rng.nextDouble() * 2 - 1) * Math.PI : Double.NaN;
      double scale = rng.nextDouble() < 0.2 ? 0.6 + rng.nextDouble() * 0.8 : 1.0;
      w.add(new Waypoint(x, y, tangent, scale));
      double heading = rng.nextDouble() * 2 * Math.PI;
      double step = 0.3 + rng.nextDouble() * 2.5;
      x += step * Math.cos(heading);
      y += step * Math.sin(heading);
    }
    return w;
  }

  @Test
  void passesThroughEveryWaypointWithItsTangent() {
    List<Waypoint> w = FixturePaths.autoRoute().waypoints();
    QuinticSpline spline = spline(w);
    double[] d = new double[8];
    for (int k = 0; k < spline.segmentCount(); k++) {
      spline.evaluate(k, 0.0, d);
      assertEquals(w.get(k).xMeters(), d[0], 1e-12);
      assertEquals(w.get(k).yMeters(), d[1], 1e-12);
      assertEquals(knotTangent(spline, k), Math.atan2(d[3], d[2]), 1e-12);
      spline.evaluate(k, 1.0, d);
      assertEquals(w.get(k + 1).xMeters(), d[0], 1e-12);
      assertEquals(w.get(k + 1).yMeters(), d[1], 1e-12);
      assertEquals(knotTangent(spline, k + 1), Math.atan2(d[3], d[2]), 1e-12);
    }
    assertEquals(0.0, knotTangent(spline, 0), 1e-15);
    assertEquals(Math.PI, Math.abs(knotTangent(spline, 9)), 1e-15);
  }

  @Test
  void curvatureIsContinuousAcrossKnots() {
    Random rng = new Random(5712);
    double[] d = new double[8];
    for (int trial = 0; trial < 500; trial++) {
      QuinticSpline spline = spline(randomWaypoints(rng));
      for (int k = 1; k < spline.segmentCount(); k++) {
        spline.evaluate(k - 1, 1.0, d);
        double before = curvature(d);
        double tangentBefore = Math.atan2(d[3], d[2]);
        spline.evaluate(k, 0.0, d);
        double after = curvature(d);
        double tangentAfter = Math.atan2(d[3], d[2]);
        assertEquals(before, after, 1e-6, "κ jump at knot " + k + " of trial " + trial);
        assertEquals(0.0, Angles.wrap(tangentBefore - tangentAfter), 1e-9);
        assertEquals(knotCurvature(spline, k), after, 1e-6);
      }
    }
  }

  @Test
  void pointsOnACircleGiveItsCurvature() {
    double radius = 2.0;
    List<Waypoint> w = new ArrayList<>();
    for (int i = 0; i <= 6; i++) {
      double t = i * Math.PI / 4;
      w.add(Waypoint.at(radius * Math.cos(t), radius * Math.sin(t)));
    }
    PathGeometry g = PathGeometryTest.geometry(w);
    for (double s = 0; s <= g.lengthMeters(); s += 0.05) {
      assertEquals(1.0 / radius, g.sample(s).curvature(), 1e-3);
    }
    assertEquals(radius * 6 * Math.PI / 4, g.lengthMeters(), 1e-3);
  }

  @Test
  void collinearPointsMakeAStraightLine() {
    QuinticSpline spline =
        spline(List.of(Waypoint.at(0, 0), Waypoint.at(1, 1), Waypoint.at(3, 3)));
    double[] d = new double[8];
    for (int k = 0; k < 2; k++) {
      for (double u = 0; u <= 1.0; u += 0.125) {
        spline.evaluate(k, u, d);
        assertEquals(d[0], d[1], 1e-12);
        assertEquals(0.0, curvature(d), 1e-12);
      }
    }
  }

  @Test
  void twoAutomaticWaypointsMakeTheChord() {
    QuinticSpline spline = spline(List.of(Waypoint.at(1, 2), Waypoint.at(4, 6)));
    assertEquals(Math.atan2(4, 3), knotTangent(spline, 0), 1e-15);
    assertEquals(Math.atan2(4, 3), knotTangent(spline, 1), 1e-15);
    assertEquals(0.0, knotCurvature(spline, 0), 1e-12);
    assertEquals(5.0, spline.chordMeters(0), 1e-15);
  }

  @Test
  void automaticEndMirrorsItsNeighbourAcrossTheChord() {
    // Start tangent fixed at +45°, end automatic: the end tangent is the mirror image, -45°
    QuinticSpline spline =
        spline(List.of(Waypoint.at(0, 0, Math.PI / 4), Waypoint.at(2, 0)));
    assertEquals(-Math.PI / 4, knotTangent(spline, 1), 1e-12);
  }

  @Test
  void interiorTangentIsTheParabolaThroughTheNeighbours() {
    // Equal chords: the Bessel tangent is parallel to the line through the neighbours
    QuinticSpline spline =
        spline(List.of(Waypoint.at(0, 0), Waypoint.at(1, 1), Waypoint.at(2, 0)));
    assertEquals(0.0, knotTangent(spline, 1), 1e-12);
  }

  @Test
  void tangentScaleHoldsTheDirectionLonger() {
    List<Waypoint> base = List.of(Waypoint.at(0, 0, 0), Waypoint.at(2, 2, Math.PI / 2));
    List<Waypoint> leaning =
        List.of(Waypoint.at(0, 0, 0).withTangentScale(1.5), Waypoint.at(2, 2, Math.PI / 2));
    assertTrue(
        heightAt(PathGeometryTest.geometry(leaning), 1.0) < heightAt(PathGeometryTest.geometry(base), 1.0),
        "a longer start handle keeps the curve nearer the x axis");
  }

  /** y where the curve crosses the vertical line at x (the curve crosses it once). */
  private static double heightAt(PathGeometry g, double x) {
    double lo = 0;
    double hi = g.lengthMeters();
    for (int i = 0; i < 60; i++) {
      double mid = 0.5 * (lo + hi);
      if (g.pointAt(mid).x() < x) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return g.pointAt(lo).y();
  }

  @Test
  void derivativesMatchFiniteDifferences() {
    QuinticSpline spline = spline(FixturePaths.tangentScales().waypoints());
    double[] a = new double[8];
    double[] b = new double[8];
    double[] c = new double[8];
    double h = 1e-5;
    for (int k = 0; k < spline.segmentCount(); k++) {
      for (double u = 0.1; u < 1.0; u += 0.2) {
        spline.evaluate(k, u - h, a);
        spline.evaluate(k, u, b);
        spline.evaluate(k, u + h, c);
        for (int j = 0; j < 6; j++) {
          assertEquals(b[j + 2], (c[j] - a[j]) / (2 * h), 1e-5 * (1 + Math.abs(b[j + 2])));
        }
        assertEquals(Math.hypot(b[2], b[3]), spline.speed(k, u), 1e-12);
      }
    }
  }

  @Test
  void aFixedStartCurvatureIsKeptAndTheRestStaysContinuous() {
    List<Waypoint> w = FixturePaths.slalom().waypoints();
    QuinticSpline spline = spline(w, 0.37);
    double[] d = new double[8];
    spline.evaluate(0, 0.0, d);
    assertEquals(0.37, curvature(d), 1e-9);
    assertEquals(0.37, knotCurvature(spline, 0), 0.0);
    for (int k = 1; k < spline.segmentCount(); k++) {
      spline.evaluate(k - 1, 1.0, d);
      double before = curvature(d);
      spline.evaluate(k, 0.0, d);
      assertEquals(before, curvature(d), 1e-6);
    }
    // NaN means free: the same as the plain build
    assertEquals(knotCurvature(spline(w), 2), knotCurvature(spline(w, Double.NaN), 2), 0.0);
  }

  @Test
  void rejectsRepeatedWaypointsAndTooFewPoints() {
    assertThrows(
        IllegalArgumentException.class,
        () -> spline(List.of(Waypoint.at(1, 1), Waypoint.at(1, 1), Waypoint.at(2, 1))));
    assertThrows(IllegalArgumentException.class, () -> spline(List.of(Waypoint.at(1, 1))));
  }

  @Test
  void doublingBackStillBuilds() {
    QuinticSpline spline =
        spline(List.of(Waypoint.at(0, 0), Waypoint.at(2, 0), Waypoint.at(0, 0)));
    // No parabola through a reversal: the knot leaves along the next chord
    assertEquals(Math.PI, Math.abs(knotTangent(spline, 1)), 1e-12);
    assertTrue(Double.isFinite(knotCurvature(spline, 1)));
  }

  static double curvature(double[] d) {
    double q = d[2] * d[2] + d[3] * d[3];
    return (d[2] * d[5] - d[3] * d[4]) / (q * Math.sqrt(q));
  }
}
