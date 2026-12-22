//! The path's shape by distance along it (s, metres): an arc-length table over the spline. See Java's
//! `PathGeometry` for how the table is refined and what counts as a cusp.

use crate::path::Waypoint;
use crate::spline::{Jet, QuinticSpline};
use crate::PathError;

const LOOKUP_TOLERANCE_METERS: f64 = 1e-5;
const QUADRATURE_TOLERANCE_METERS: f64 = 1e-10;
const MAX_INITIAL_PIECE_METERS: f64 = 0.5;
const MAX_DEPTH: u32 = 24;
const CUSP_SCAN: usize = 64;
const CUSP_ARC_METERS: f64 = 0.02;
const CUSP_COS: f64 = -0.5;
const GOLDEN: f64 = 0.3819660112501051;
const GL_XI1: f64 = 0.538_469_310_105_683_1;
const GL_XI2: f64 = 0.906_179_845_938_664;
const GL_W0: f64 = 0.568_888_888_888_888_9 / 2.0;
const GL_W1: f64 = 0.478_628_670_499_366_47 / 2.0;
const GL_W2: f64 = 0.236_926_885_056_189_08 / 2.0;

/// The path at one s.
#[derive(Debug, Clone, Copy)]
pub struct GeometrySample {
    pub s: f64,
    pub x: f64,
    pub y: f64,
    pub tangent_x: f64,
    pub tangent_y: f64,
    /// Signed, 1/m (positive = turning left).
    pub curvature: f64,
    pub d_curvature_ds: f64,
}

/// A sub-piece: u(σ) = u0 + σ(m0 + σ(c2 + σ c3)), σ = (s − s0) / length.
#[derive(Debug, Clone, Copy)]
struct Entry {
    segment: usize,
    u0: f64,
    u1: f64,
    m0: f64,
    c2: f64,
    c3: f64,
}

#[derive(Debug, Clone)]
pub struct PathGeometry {
    spline: QuinticSpline,
    length: f64,
    waypoint_s: Vec<f64>,
    /// Where each sub-piece starts, then the total length.
    entry_s: Vec<f64>,
    entries: Vec<Entry>,
    cusps: Vec<f64>,
}

impl PathGeometry {
    /// `start_curvature` NaN = free.
    pub fn build(waypoints: &[Waypoint], start_curvature: f64) -> Result<Self, PathError> {
        Ok(Self::from_spline(QuinticSpline::through(waypoints, start_curvature)?))
    }

    pub(crate) fn from_spline(spline: QuinticSpline) -> Self {
        let n = spline.segment_count();
        let mut table = TableBuilder { spline: &spline, total: 0.0, s: Vec::with_capacity(64), entries: Vec::with_capacity(64) };
        let mut waypoint_s = vec![0.0; n + 1];
        for k in 0..n {
            let splits = ((spline.chord_meters(k) / MAX_INITIAL_PIECE_METERS).ceil() as usize).max(1);
            let mut prev_u = 0.0;
            let mut prev_speed = table.speed(k, 0.0);
            for j in 1..=splits {
                let u = if j == splits { 1.0 } else { j as f64 / splits as f64 };
                let speed = table.speed(k, u);
                let length = table.gauss_length(k, prev_u, u);
                table.refine(k, prev_u, u, prev_speed, speed, length, 0);
                prev_u = u;
                prev_speed = speed;
            }
            waypoint_s[k + 1] = table.total;
        }
        let TableBuilder { total, s: mut entry_s, entries, .. } = table;
        entry_s.push(total);
        let mut g = Self { spline, length: total, waypoint_s, entry_s, entries, cusps: Vec::new() };
        g.cusps = g.find_cusps();
        g
    }

    /// The spline, the metres at each waypoint, then the table (count, starts and end, each entry) and the cusps.
    pub(crate) fn write(&self, out: &mut Vec<f64>) {
        self.spline.write(out);
        out.extend(&self.waypoint_s);
        out.push(self.entries.len() as f64);
        out.extend(&self.entry_s);
        for e in &self.entries {
            out.extend([e.segment as f64, e.u0, e.u1, e.m0, e.c2, e.c3]);
        }
        out.push(self.cusps.len() as f64);
        out.extend(&self.cusps);
    }

    pub fn length_meters(&self) -> f64 {
        self.length
    }

    pub fn waypoint_s(&self, i: usize) -> f64 {
        self.waypoint_s[i]
    }

    /// Marks a place to stop and set off again, unless one is already within CUSP_ARC_METERS.
    pub(crate) fn add_cusp(&mut self, s: f64) {
        if self.cusps.iter().all(|c| (c - s).abs() > CUSP_ARC_METERS) {
            self.cusps.push(s);
            self.cusps.sort_by(f64::total_cmp);
        }
    }

    /// Where the path doubles back, metres along it, ascending.
    pub fn cusps(&self) -> &[f64] {
        &self.cusps
    }

    /// Metres along the path at a waypoint-relative position (1.5 = halfway along the arc from 1 to 2), clamped.
    pub fn s_at_waypoint(&self, waypoint: f64) -> f64 {
        let last = self.waypoint_s.len() - 1;
        if !(waypoint > 0.0) {
            return 0.0;
        }
        if waypoint >= last as f64 {
            return self.length;
        }
        let k = waypoint.floor() as usize;
        let f = waypoint - k as f64;
        self.waypoint_s[k] + f * (self.waypoint_s[k + 1] - self.waypoint_s[k])
    }

    /// The path at `s`, clamped to its ends.
    pub fn sample(&self, s: f64) -> GeometrySample {
        let sc = if s < 0.0 { 0.0 } else if s > self.length { self.length } else { s };
        let i = self.find(sc);
        let e = &self.entries[i];
        let u = self.parameter(i, sc);
        let u = if u < e.u0 { e.u0 } else if u > e.u1 { e.u1 } else { u };
        to_sample(sc, self.spline.evaluate(e.segment, u))
    }

    fn parameter(&self, i: usize, s: f64) -> f64 {
        let e = &self.entries[i];
        let len = self.entry_s[i + 1] - self.entry_s[i];
        let sigma = if len > 0.0 { (s - self.entry_s[i]) / len } else { 0.0 };
        e.u0 + sigma * (e.m0 + sigma * (e.c2 + sigma * e.c3))
    }

    /// The last sub-piece starting at or before s.
    fn find(&self, s: f64) -> usize {
        let starts = &self.entry_s[..self.entries.len()];
        starts.partition_point(|&e| e <= s).saturating_sub(1)
    }

    fn find_cusps(&self) -> Vec<f64> {
        let mut out = Vec::new();
        let scan = CUSP_SCAN as f64;
        for k in 0..self.spline.segment_count() {
            let mut v = [0.0; CUSP_SCAN + 1];
            for (j, vj) in v.iter_mut().enumerate() {
                *vj = self.spline.speed(k, j as f64 / scan);
            }
            for j in 1..CUSP_SCAN {
                if !(v[j] <= v[j - 1] && v[j] < v[j + 1]) {
                    continue;
                }
                let mut a = (j as f64 - 1.0) / scan;
                let mut b = (j as f64 + 1.0) / scan;
                for _ in 0..60 {
                    let m1 = a + (b - a) * GOLDEN;
                    let m2 = b - (b - a) * GOLDEN;
                    if self.spline.speed(k, m1) < self.spline.speed(k, m2) {
                        b = m2;
                    } else {
                        a = m1;
                    }
                }
                let s = self.s_at_parameter(k, 0.5 * (a + b));
                let before = self.sample(s - CUSP_ARC_METERS);
                let after = self.sample(s + CUSP_ARC_METERS);
                if before.tangent_x * after.tangent_x + before.tangent_y * after.tangent_y < CUSP_COS {
                    out.push(s);
                }
            }
        }
        out
    }

    fn s_at_parameter(&self, k: usize, u: f64) -> f64 {
        let mut lo = self.waypoint_s[k];
        let mut hi = self.waypoint_s[k + 1];
        for _ in 0..60 {
            let mid = 0.5 * (lo + hi);
            let i = self.find(mid);
            let segment = self.entries[i].segment;
            if segment < k || (segment == k && self.parameter(i, mid) < u) {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        0.5 * (lo + hi)
    }
}

fn to_sample(s: f64, d: Jet) -> GeometrySample {
    let q = d.dx * d.dx + d.dy * d.dy;
    let speed = q.sqrt();
    let cross = d.dx * d.ddy - d.dy * d.ddx;
    let dot = d.dx * d.ddx + d.dy * d.ddy;
    let d_cross = d.dx * d.dddy - d.dy * d.dddx;
    let q15 = q * speed;
    let d_curvature_du = d_cross / q15 - 3.0 * cross * dot / (q * q15);
    GeometrySample {
        s,
        x: d.x,
        y: d.y,
        tangent_x: d.dx / speed,
        tangent_y: d.dy / speed,
        curvature: cross / q15,
        d_curvature_ds: d_curvature_du / speed,
    }
}

struct TableBuilder<'a> {
    spline: &'a QuinticSpline,
    total: f64,
    s: Vec<f64>,
    entries: Vec<Entry>,
}

impl TableBuilder<'_> {
    fn speed(&self, k: usize, u: f64) -> f64 {
        let v = self.spline.speed(k, u);
        if v > 1e-12 { v } else { 1e-12 } // a cusp: keep the slopes finite
    }

    /// Arc length of piece k from ua to ub, 5-point Gauss-Legendre.
    fn gauss_length(&self, k: usize, ua: f64, ub: f64) -> f64 {
        let h = ub - ua;
        let mid = ua + 0.5 * h;
        let o1 = 0.5 * GL_XI1 * h;
        let o2 = 0.5 * GL_XI2 * h;
        let v = |u| self.spline.speed(k, u);
        let mut sum = GL_W0 * v(mid);
        sum += GL_W1 * (v(mid - o1) + v(mid + o1));
        sum += GL_W2 * (v(mid - o2) + v(mid + o2));
        sum * h
    }

    /// Halves [ua, ub] until the u(s) interpolant and the quadrature are both good enough.
    #[allow(clippy::too_many_arguments)]
    fn refine(&mut self, k: usize, ua: f64, ub: f64, speed_a: f64, speed_b: f64, length: f64, depth: u32) {
        let um = 0.5 * (ua + ub);
        let left = self.gauss_length(k, ua, um);
        let right = self.gauss_length(k, um, ub);
        let total = left + right;
        let speed_m = self.speed(k, um);
        let ma = total / speed_a;
        let mb = total / speed_b;
        let c2 = 3.0 * (ub - ua) - 2.0 * ma - mb;
        let c3 = 2.0 * (ua - ub) + ma + mb;
        let sigma = left / total;
        let u_hat = ua + sigma * (ma + sigma * (c2 + sigma * c3));
        let position_error = (u_hat - um).abs() * speed_m;
        let quadrature_error = (total - length).abs();
        if depth < MAX_DEPTH
            && (position_error > LOOKUP_TOLERANCE_METERS || quadrature_error > QUADRATURE_TOLERANCE_METERS)
        {
            self.refine(k, ua, um, speed_a, speed_m, left, depth + 1);
            self.refine(k, um, ub, speed_m, speed_b, right, depth + 1);
            return;
        }
        self.s.push(self.total);
        self.entries.push(Entry { segment: k, u0: ua, u1: ub, m0: ma, c2, c3 });
        self.total += total;
    }
}
