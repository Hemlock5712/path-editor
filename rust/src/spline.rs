//! Quintic Hermite pieces through the waypoints, curvature-continuous at every knot. The maths is explained in
//! Java's `QuinticSpline`.

use crate::maths::{atan2, cos, sin};
use crate::path::Waypoint;
use crate::PathError;
use std::f64::consts::PI;

const MIN_CHORD_METERS: f64 = 1e-6;

/// One piece: p(u) = origin + c1 u + c2 u² + c3 u³ + c4 u⁴ + c5 u⁵.
#[derive(Debug, Clone)]
struct Piece {
    origin: [f64; 2],
    cx: [f64; 5],
    cy: [f64; 5],
}

#[derive(Debug, Clone)]
pub struct QuinticSpline {
    pieces: Vec<Piece>,
    chord: Vec<f64>,
}

/// The curve at one u: position and its first three derivatives in u.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Jet {
    pub x: f64,
    pub y: f64,
    pub dx: f64,
    pub dy: f64,
    pub ddx: f64,
    pub ddy: f64,
    pub dddx: f64,
    pub dddy: f64,
}

impl QuinticSpline {
    /// The spline through these waypoints; `start_curvature` NaN = chosen like the other knots'.
    pub fn through(w: &[Waypoint], start_curvature: f64) -> Result<Self, PathError> {
        if w.len() < 2 {
            return Err(PathError("a spline needs at least two waypoints".into()));
        }
        let n = w.len() - 1;
        // unit chords
        let mut chord = vec![0.0; n];
        let mut e = vec![[0.0; 2]; n];
        for k in 0..n {
            let (dx, dy) = (w[k + 1].x - w[k].x, w[k + 1].y - w[k].y);
            chord[k] = (dx * dx + dy * dy).sqrt();
            if !(chord[k] >= MIN_CHORD_METERS) {
                return Err(PathError(format!("waypoints {} and {} are at the same place", k, k + 1)));
            }
            e[k] = [dx / chord[k], dy / chord[k]];
        }

        // unit tangents: given ones, then automatic interior ones (Bessel), then automatic ends (mirrored)
        let mut d = vec![[0.0; 2]; n + 1];
        for i in 0..=n {
            if !w[i].tangent.is_nan() {
                d[i] = [cos(w[i].tangent), sin(w[i].tangent)];
            } else if i > 0 && i < n {
                let (l0, l1) = (chord[i - 1], chord[i]);
                let tx = (l1 * e[i - 1][0] + l0 * e[i][0]) / (l0 + l1);
                let ty = (l1 * e[i - 1][1] + l0 * e[i][1]) / (l0 + l1);
                let len = (tx * tx + ty * ty).sqrt();
                // straight back the way it came: no parabola, leave along the next chord
                d[i] = if len < 1e-9 { e[i] } else { [tx / len, ty / len] };
            }
        }
        let auto_start = w[0].tangent.is_nan();
        let auto_end = w[n].tangent.is_nan();
        if n == 1 && auto_start && auto_end {
            d[0] = e[0];
            d[1] = e[0];
        } else {
            if auto_start {
                let k = 2.0 * (d[1][0] * e[0][0] + d[1][1] * e[0][1]);
                d[0] = [k * e[0][0] - d[1][0], k * e[0][1] - d[1][1]];
            }
            if auto_end {
                let k = 2.0 * (d[n - 1][0] * e[n - 1][0] + d[n - 1][1] * e[n - 1][1]);
                d[n] = [k * e[n - 1][0] - d[n - 1][0], k * e[n - 1][1] - d[n - 1][1]];
            }
        }

        // end speeds |V| per piece: the arc of a circle with the same end turns, times tangentScale
        let mut mag = vec![[0.0; 2]; n];
        for k in 0..n {
            let turn = |t: [f64; 2]| atan2(e[k][0] * t[1] - e[k][1] * t[0], e[k][0] * t[0] + e[k][1] * t[1]);
            let mut h = 0.5 * (turn(d[k]).abs() + turn(d[k + 1]).abs());
            if h > 0.5 * PI {
                h = 0.5 * PI;
            }
            let arc = if h > 1e-6 { chord[k] * h / sin(h) } else { chord[k] };
            mag[k] = [w[k].tangent_scale * arc, w[k + 1].tangent_scale * arc];
        }

        // knot curvatures: minimise Σ ∫|p'''|² / L⁵, one tridiagonal solve
        let mut diag = vec![0.0; n + 1];
        let mut upper = vec![0.0; n + 1];
        let mut rhs = vec![0.0; n + 1];
        for k in 0..n {
            let l = chord[k];
            let weight = 1.0 / (l * l * l * l * l);
            let [a0, a1] = mag[k];
            let (a0sq, a1sq) = (a0 * a0, a1 * a1);
            let (chord_x, chord_y) = (w[k + 1].x - w[k].x, w[k + 1].y - w[k].y);
            let (n0x, n0y) = (-d[k][1], d[k][0]);
            let (n1x, n1y) = (-d[k + 1][1], d[k + 1][0]);
            let chord_dot_n0 = chord_x * n0x + chord_y * n0y;
            let chord_dot_n1 = chord_x * n1x + chord_y * n1y;
            let v1_dot_n0 = a1 * (d[k + 1][0] * n0x + d[k + 1][1] * n0y);
            let v0_dot_n1 = a0 * (d[k][0] * n1x + d[k][1] * n1y);
            diag[k] += weight * 9.0 * a0sq * a0sq;
            diag[k + 1] += weight * 9.0 * a1sq * a1sq;
            upper[k] += weight * -3.0 * a0sq * a1sq * (n0x * n1x + n0y * n1y);
            rhs[k] -= weight * a0sq * (-60.0 * chord_dot_n0 + 24.0 * v1_dot_n0);
            rhs[k + 1] -= weight * a1sq * (60.0 * chord_dot_n1 - 24.0 * v0_dot_n1);
        }
        if !start_curvature.is_nan() {
            rhs[1] -= upper[0] * start_curvature;
            diag[0] = 1.0;
            upper[0] = 0.0;
            rhs[0] = start_curvature;
        }
        for i in 1..=n {
            let m = upper[i - 1] / diag[i - 1];
            diag[i] -= m * upper[i - 1];
            rhs[i] -= m * rhs[i - 1];
        }
        let mut kappa = vec![0.0; n + 1];
        kappa[n] = rhs[n] / diag[n];
        for i in (0..n).rev() {
            kappa[i] = (rhs[i] - upper[i] * kappa[i + 1]) / diag[i];
        }

        let pieces = (0..n)
            .map(|k| {
                let [a0, a1] = mag[k];
                let acc0 = a0 * a0 * kappa[k];
                let acc1 = a1 * a1 * kappa[k + 1];
                Piece {
                    origin: [w[k].x, w[k].y],
                    cx: coefficients(w[k + 1].x - w[k].x, a0 * d[k][0], a1 * d[k + 1][0], -d[k][1] * acc0, -d[k + 1][1] * acc1),
                    cy: coefficients(w[k + 1].y - w[k].y, a0 * d[k][1], a1 * d[k + 1][1], d[k][0] * acc0, d[k + 1][0] * acc1),
                }
            })
            .collect();
        Ok(Self { pieces, chord })
    }

    /// How many pieces, then for each its start, x and y coefficients and chord.
    pub(crate) fn write(&self, out: &mut Vec<f64>) {
        out.push(self.pieces.len() as f64);
        for (p, chord) in self.pieces.iter().zip(&self.chord) {
            out.extend(p.origin);
            out.extend(p.cx);
            out.extend(p.cy);
            out.push(*chord);
        }
    }

    /// Pieces given as quintic Bézier control points, each starting where the last ended.
    pub(crate) fn from_beziers(curves: &[[[f64; 2]; 6]]) -> Self {
        let power = |p: &[[f64; 2]; 6], i: usize| {
            let [a, b, c, d, e, f] = p.map(|q| q[i]);
            [
                5.0 * (b - a),
                10.0 * (c - 2.0 * b + a),
                10.0 * (d - 3.0 * c + 3.0 * b - a),
                5.0 * (e - 4.0 * d + 6.0 * c - 4.0 * b + a),
                f - 5.0 * e + 10.0 * d - 10.0 * c + 5.0 * b - a,
            ]
        };
        Self {
            pieces: curves.iter().map(|p| Piece { origin: p[0], cx: power(p, 0), cy: power(p, 1) }).collect(),
            chord: curves.iter().map(|p| ((p[5][0] - p[0][0]).powi(2) + (p[5][1] - p[0][1]).powi(2)).sqrt()).collect(),
        }
    }

    pub fn segment_count(&self) -> usize {
        self.pieces.len()
    }

    pub fn chord_meters(&self, k: usize) -> f64 {
        self.chord[k]
    }

    pub(crate) fn evaluate(&self, k: usize, u: f64) -> Jet {
        let Piece { origin, cx: [x1, x2, x3, x4, x5], cy: [y1, y2, y3, y4, y5] } = &self.pieces[k];
        Jet {
            x: origin[0] + u * (x1 + u * (x2 + u * (x3 + u * (x4 + u * x5)))),
            y: origin[1] + u * (y1 + u * (y2 + u * (y3 + u * (y4 + u * y5)))),
            dx: x1 + u * (2.0 * x2 + u * (3.0 * x3 + u * (4.0 * x4 + u * 5.0 * x5))),
            dy: y1 + u * (2.0 * y2 + u * (3.0 * y3 + u * (4.0 * y4 + u * 5.0 * y5))),
            ddx: 2.0 * x2 + u * (6.0 * x3 + u * (12.0 * x4 + u * 20.0 * x5)),
            ddy: 2.0 * y2 + u * (6.0 * y3 + u * (12.0 * y4 + u * 20.0 * y5)),
            dddx: 6.0 * x3 + u * (24.0 * x4 + u * 60.0 * x5),
            dddy: 6.0 * y3 + u * (24.0 * y4 + u * 60.0 * y5),
        }
    }

    /// |p'(u)|: metres of arc per unit of u.
    pub(crate) fn speed(&self, k: usize, u: f64) -> f64 {
        let Piece { cx: x, cy: y, .. } = &self.pieces[k];
        let dx = x[0] + u * (2.0 * x[1] + u * (3.0 * x[2] + u * (4.0 * x[3] + u * 5.0 * x[4])));
        let dy = y[0] + u * (2.0 * y[1] + u * (3.0 * y[2] + u * (4.0 * y[3] + u * 5.0 * y[4])));
        (dx * dx + dy * dy).sqrt()
    }
}

fn coefficients(chord: f64, v0: f64, v1: f64, a0: f64, a1: f64) -> [f64; 5] {
    [
        v0,
        0.5 * a0,
        10.0 * chord - 6.0 * v0 - 4.0 * v1 - 1.5 * a0 + 0.5 * a1,
        -15.0 * chord + 8.0 * v0 + 7.0 * v1 + 1.5 * a0 - a1,
        6.0 * chord - 3.0 * v0 - 3.0 * v1 - 0.5 * a0 + 0.5 * a1,
    ]
}
