//! Convex polygons, counter-clockwise. See Java's `ConvexPolygon`.

use crate::maths::{atan2, cos, hypot, sin};
use std::f64::consts::PI;

/// Points closer than this to the boundary count as on it.
pub(crate) const EPS: f64 = 1e-7;

#[derive(Debug, Clone)]
pub struct ConvexPolygon {
    pub(crate) p: Vec<[f64; 2]>,
    /// Outward unit normal of edge i (vertex i to i + 1).
    normal: Vec<[f64; 2]>,
    pub(crate) cx: f64,
    pub(crate) cy: f64,
    /// (cx, cy) to the farthest vertex.
    pub(crate) radius: f64,
}

impl ConvexPolygon {
    /// The convex hull of the points; None with fewer than three distinct corners or a point that isn't finite.
    pub fn hull(points: &[[f64; 2]]) -> Option<Self> {
        if points.iter().any(|p| !p[0].is_finite() || !p[1].is_finite()) {
            return None;
        }
        let mut p = points.to_vec();
        p.sort_by(|a, b| a[0].total_cmp(&b[0]).then(a[1].total_cmp(&b[1])));
        let cross = |o: [f64; 2], a: [f64; 2], b: [f64; 2]| (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
        let mut hull: Vec<[f64; 2]> = Vec::with_capacity(2 * p.len());
        for &q in &p {
            while hull.len() >= 2 && cross(hull[hull.len() - 2], hull[hull.len() - 1], q) <= 1e-12 {
                hull.pop();
            }
            hull.push(q);
        }
        let lower = hull.len() + 1;
        for &q in p.iter().rev().skip(1) {
            while hull.len() >= lower && cross(hull[hull.len() - 2], hull[hull.len() - 1], q) <= 1e-12 {
                hull.pop();
            }
            hull.push(q);
        }
        hull.pop(); // the last point repeats the first
        if hull.len() < 3 {
            return None;
        }
        let n = hull.len();
        let normal = (0..n)
            .map(|i| {
                let (a, b) = (hull[i], hull[(i + 1) % n]);
                let (ex, ey) = (b[0] - a[0], b[1] - a[1]);
                let len = hypot(ex, ey);
                [ey / len, -ex / len]
            })
            .collect();
        let cx = hull.iter().map(|q| q[0]).sum::<f64>() / n as f64;
        let cy = hull.iter().map(|q| q[1]).sum::<f64>() / n as f64;
        let radius = hull.iter().fold(0.0, |r: f64, q| r.max(hypot(q[0] - cx, q[1] - cy)));
        Some(Self { p: hull, normal, cx, cy, radius })
    }

    pub fn points(&self) -> &[[f64; 2]] {
        &self.p
    }

    /// Each edge's two ends.
    fn edges(&self) -> impl Iterator<Item = ([f64; 2], [f64; 2])> + '_ {
        let n = self.p.len();
        (0..n).map(move |i| (self.p[i], self.p[if i + 1 == n { 0 } else { i + 1 }]))
    }

    /// Grown by a disc of radius r, rounded corners approximated from outside.
    pub fn grow(&self, r: f64, max_step: f64) -> Option<Self> {
        let n = self.p.len();
        let mut pts = Vec::new();
        for i in 0..n {
            let (before, after) = (self.normal[(i + n - 1) % n], self.normal[i]);
            let a0 = atan2(before[1], before[0]);
            let mut turn = atan2(after[1], after[0]) - a0;
            while turn < 0.0 {
                turn += 2.0 * PI;
            }
            let steps = ((turn / max_step - 1e-9).ceil() as usize).max(1);
            let step = turn / steps as f64;
            let rr = r / cos(step / 2.0);
            for k in 0..=steps {
                let a = a0 + k as f64 * step;
                pts.push([self.p[i][0] + rr * cos(a), self.p[i][1] + rr * sin(a)]);
            }
        }
        Self::hull(&pts)
    }

    /// In the open interior (more than EPS inside every edge).
    pub fn contains_strictly(&self, x: f64, y: f64) -> bool {
        self.p.iter().zip(&self.normal).all(|(p, n)| n[0] * (x - p[0]) + n[1] * (y - p[1]) < -EPS)
    }

    /// The segment passes through the open interior (Cyrus-Beck). Touching doesn't count.
    pub fn blocks_segment(&self, a: [f64; 2], b: [f64; 2]) -> bool {
        if segment_point_distance(a, b, [self.cx, self.cy]) > self.radius {
            return false;
        }
        let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
        let (mut enter, mut leave) = (0.0f64, 1.0f64);
        for (p, n) in self.p.iter().zip(&self.normal) {
            let num = n[0] * (a[0] - p[0]) + n[1] * (a[1] - p[1]) + EPS;
            let den = n[0] * dx + n[1] * dy;
            if den.abs() < 1e-15 {
                if num >= 0.0 {
                    return false;
                }
                continue;
            }
            let t = -num / den;
            if den < 0.0 {
                enter = enter.max(t);
            } else {
                leave = leave.min(t);
            }
            if enter >= leave {
                return false;
            }
        }
        leave - enter > 1e-9
    }

    fn contains(&self, q: [f64; 2]) -> bool {
        self.p.iter().zip(&self.normal).all(|(p, n)| !(n[0] * (q[0] - p[0]) + n[1] * (q[1] - p[1]) > 0.0))
    }

    pub fn nearest_boundary_point(&self, x: f64, y: f64) -> [f64; 2] {
        let mut best = f64::INFINITY;
        let mut out = [0.0; 2];
        for (a, b) in self.edges() {
            let (ex, ey) = (b[0] - a[0], b[1] - a[1]);
            let t = (((x - a[0]) * ex + (y - a[1]) * ey) / (ex * ex + ey * ey)).min(1.0).max(0.0);
            let q = [a[0] + t * ex, a[1] + t * ey];
            let d = hypot(x - q[0], y - q[1]);
            if d < best {
                best = d;
                out = q;
            }
        }
        out
    }

    /// The widest gap between this polygon and the quadrilateral along one of its own edge normals: never more
    /// than the distance between them, and much cheaper.
    pub(crate) fn separation(&self, q: &[[f64; 2]; 4]) -> f64 {
        self.p.iter().zip(&self.normal).fold(f64::NEG_INFINITY, |best, (p, n)| {
            let gap = |c: [f64; 2]| n[0] * (c[0] - p[0]) + n[1] * (c[1] - p[1]);
            best.max(gap(q[0]).min(gap(q[1])).min(gap(q[2]).min(gap(q[3]))))
        })
    }

    /// The gap to the quadrilateral along the edge normal (of either shape) that separates them most: when they
    /// overlap, minus how far one must move to come free.
    pub(crate) fn gap(&self, q: &[[f64; 2]; 4]) -> f64 {
        self.gap_from(q, self.separation(q))
    }

    /// The same, with `separation` already known.
    pub(crate) fn gap_from(&self, q: &[[f64; 2]; 4], separation: f64) -> f64 {
        (0..4).fold(separation, |best, k| {
            let (a, b) = (q[k], q[(k + 1) & 3]);
            let (ex, ey) = (b[0] - a[0], b[1] - a[1]);
            let near = self.p.iter().fold(f64::INFINITY, |m, v| m.min(ey * (v[0] - a[0]) - ex * (v[1] - a[1])));
            best.max(near / hypot(ex, ey))
        })
    }

    /// Distance to a quadrilateral it is known not to touch.
    pub(crate) fn distance_apart(&self, q: &[[f64; 2]; 4]) -> f64 {
        let mut best_sq = f64::INFINITY;
        for (a, b) in self.edges() {
            for k in 0..4 {
                best_sq = best_sq.min(segment_point_distance_sq(a, b, q[k])).min(segment_point_distance_sq(q[k], q[(k + 1) & 3], a));
            }
        }
        best_sq.sqrt()
    }

    /// Distance to a convex quadrilateral (counter-clockwise): 0 when they touch or overlap.
    pub fn distance_to_quad(&self, q: &[[f64; 2]; 4]) -> f64 {
        if q.iter().any(|&c| self.contains(c)) || self.p.iter().any(|&v| inside_ccw(q, v)) {
            return 0.0;
        }
        let mut best_sq = f64::INFINITY;
        for (a, b) in self.edges() {
            for k in 0..4 {
                let (c, d) = (q[k], q[(k + 1) & 3]);
                if segments_cross(a, b, c, d) {
                    return 0.0;
                }
                best_sq = best_sq.min(segment_point_distance_sq(a, b, c)).min(segment_point_distance_sq(c, d, a));
            }
        }
        best_sq.sqrt()
    }
}

#[inline]
fn segment_point_distance_sq(a: [f64; 2], b: [f64; 2], p: [f64; 2]) -> f64 {
    let (ex, ey) = (b[0] - a[0], b[1] - a[1]);
    let (px, py) = (p[0] - a[0], p[1] - a[1]);
    let l2 = ex * ex + ey * ey;
    let t = if l2 == 0.0 { 0.0 } else { ((px * ex + py * ey) / l2).min(1.0).max(0.0) };
    let (dx, dy) = (px - t * ex, py - t * ey);
    dx * dx + dy * dy
}

fn segment_point_distance(a: [f64; 2], b: [f64; 2], p: [f64; 2]) -> f64 {
    segment_point_distance_sq(a, b, p).sqrt()
}

fn inside_ccw(q: &[[f64; 2]; 4], v: [f64; 2]) -> bool {
    (0..4).all(|k| {
        let (a, b) = (q[k], q[(k + 1) & 3]);
        !((b[0] - a[0]) * (v[1] - a[1]) - (b[1] - a[1]) * (v[0] - a[0]) < 0.0)
    })
}

fn segments_cross(a: [f64; 2], b: [f64; 2], c: [f64; 2], d: [f64; 2]) -> bool {
    let side = |o: [f64; 2], e: [f64; 2], p: [f64; 2]| (e[0] - o[0]) * (p[1] - o[1]) - (e[1] - o[1]) * (p[0] - o[0]);
    side(a, b, c) * side(a, b, d) < 0.0 && side(c, d, a) * side(c, d, b) < 0.0
}
