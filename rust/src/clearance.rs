//! How far the robot is from each obstacle and the wall, all along a path, for the editor's checks and optimiser.

use crate::maths::{cos, hypot, sin};
use crate::{ConvexPolygon, Footprint, Pose};

type Quad = [[f64; 2]; 4];

/// The robot's corners, counter-clockwise from the front left.
fn corners(p: &Pose, f: &Footprint) -> Quad {
    let (c, s) = (cos(p.heading), sin(p.heading));
    let corner = |u: f64, v: f64| [p.x + u * c - v * s, p.y + u * s + v * c];
    [corner(f.front, f.left), corner(-f.back, f.left), corner(-f.back, -f.right), corner(f.front, -f.right)]
}

/// Writes the gap to the wall of a `length` by `width` field at every pose, then to each obstacle at every pose; minus the
/// overlap where the robot hits. A gap of `near` or more may come back smaller than it is, but never under `near`.
pub(crate) fn write_gaps(robot: &[(Pose, Footprint)], obstacles: &[ConvexPolygon], length: f64, width: f64, near: f64, out: &mut Vec<f64>) {
    let bodies: Vec<Quad> = robot.iter().map(|(p, f)| corners(p, f)).collect();
    out.extend(bodies.iter().map(|q| {
        q.iter().fold(f64::INFINITY, |m, c| m.min(length / 2.0 - c[0].abs()).min(width / 2.0 - c[1].abs()))
    }));
    let boxes: Vec<[f64; 4]> = bodies.iter().map(|q| bounds(q)).collect();
    for o in obstacles {
        let b = bounds(o.points());
        out.extend(bodies.iter().zip(&boxes).map(|(q, r)| {
            let apart = (b[0] - r[2]).max(r[0] - b[2]).max(b[1] - r[3]).max(r[1] - b[3]);
            if apart >= near { apart } else { gap(o, q) }
        }));
    }
}

/// Least x and y, most x and y.
fn bounds(points: &[[f64; 2]]) -> [f64; 4] {
    points.iter().fold([f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY], |b, p| {
        [b[0].min(p[0]), b[1].min(p[1]), b[2].max(p[0]), b[3].max(p[1])]
    })
}

fn gap(o: &ConvexPolygon, q: &Quad) -> f64 {
    if o.gap(q) > 0.0 {
        o.distance_apart(q)
    } else {
        -overlap(o.points(), q)
    }
}

/// The shapes' least overlap along any edge's normal.
fn overlap(a: &[[f64; 2]], b: &[[f64; 2]]) -> f64 {
    let mut least = f64::INFINITY;
    for shape in [a, b] {
        for (i, p) in shape.iter().enumerate() {
            let q = shape[(i + 1) % shape.len()];
            let len = hypot(q[0] - p[0], q[1] - p[1]);
            let normal = [(q[1] - p[1]) / len, (p[0] - q[0]) / len];
            let along = |points: &[[f64; 2]]| {
                points.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), v| {
                    let d = v[0] * normal[0] + v[1] * normal[1];
                    (lo.min(d), hi.max(d))
                })
            };
            let ((a0, a1), (b0, b1)) = (along(a), along(b));
            least = least.min(a1.min(b1) - a0.max(b0));
        }
    }
    least.max(0.0)
}
