//! The planned heading by distance along the path. See Java's `HeadingProfile`.

use crate::geometry::{GeometrySample, PathGeometry};
use crate::maths::{atan2, smoothstep5, smoothstep5_bend, smoothstep5_slope, wrap};
use crate::path::{FacePointZone, HeadingMode, Place, RotationTarget};

#[derive(Debug, Clone, Copy)]
pub struct HeadingSample {
    pub radians: f64,
    pub per_meter: f64,
    pub per_meter_squared: f64,
}

#[derive(Debug, Clone, Copy)]
struct Target {
    s: f64,
    /// Unwrapped, so each step is the shortest turn.
    radians: f64,
    /// dθ/ds here.
    slope: f64,
}

#[derive(Debug, Clone, Copy)]
struct Zone {
    start: f64,
    end: f64,
    blend: f64,
    x: f64,
    y: f64,
}

#[derive(Debug, Clone)]
pub struct HeadingProfile {
    targets: Vec<Target>,
    zones: Vec<Zone>,
}

impl HeadingProfile {
    pub fn build(g: &PathGeometry, targets: &[RotationTarget], zones: &[FacePointZone], mode: HeadingMode) -> Self {
        let mut t: Vec<Target> = targets
            .iter()
            .map(|t| Target {
                s: match t.at {
                    Place::Waypoint(w) => g.s_at_waypoint(w),
                    Place::Meters(m) => m.max(0.0).min(g.length_meters()),
                },
                radians: t.heading,
                slope: 0.0,
            })
            .collect();
        if mode == HeadingMode::Hold && t.is_empty() {
            let start = g.sample(0.0);
            t.push(Target { s: 0.0, radians: atan2(start.tangent_y, start.tangent_x), slope: 0.0 });
        }
        t.sort_by(|a, b| a.s.total_cmp(&b.s)); // stable: ties keep the authored order
        let t = smooth_through(t);
        let zones = zones
            .iter()
            .map(|z| {
                let start = g.s_at_waypoint(z.from_waypoint);
                let end = g.s_at_waypoint(z.to_waypoint);
                Zone { start, end, blend: z.blend_meters.min(0.5 * (end - start)), x: z.x, y: z.y }
            })
            .collect();
        Self { targets: t, zones }
    }

    /// Through headings set at metres along a path; [`Self::at`] samples it.
    pub(crate) fn along(turns: &[(f64, f64)]) -> Self {
        Self { targets: smooth_through(turns.iter().map(|&(s, radians)| Target { s, radians, slope: 0.0 }).collect()), zones: Vec::new() }
    }

    /// For a profile made by [`Self::along`].
    pub(crate) fn at(&self, s: f64) -> HeadingSample {
        let t = &self.targets;
        let k = t.partition_point(|t| t.s <= s);
        if k == 0 || k == t.len() {
            return HeadingSample { radians: t[k.max(1) - 1].radians, per_meter: 0.0, per_meter_squared: 0.0 };
        }
        between(&t[k - 1], &t[k], s)
    }

    /// How many targets, then metres and unwrapped radians for each. Planned paths have no face-point zones.
    pub(crate) fn write(&self, out: &mut Vec<f64>) {
        debug_assert!(self.zones.is_empty());
        out.push(self.targets.len() as f64);
        out.extend(self.targets.iter().flat_map(|t| [t.s, t.radians]));
    }

    /// How many targets, then metres, unwrapped radians and rate for each; how many face-point zones, then start, end,
    /// blend, x and y for each.
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn write_whole(&self, out: &mut Vec<f64>) {
        out.push(self.targets.len() as f64);
        out.extend(self.targets.iter().flat_map(|t| [t.s, t.radians, t.slope]));
        out.push(self.zones.len() as f64);
        out.extend(self.zones.iter().flat_map(|z| [z.start, z.end, z.blend, z.x, z.y]));
    }

    /// The heading at a geometry sample.
    pub fn sample(&self, g: &GeometrySample) -> HeadingSample {
        let mut h = self.base(g);
        for z in &self.zones {
            h = face_zone(z, g, h);
        }
        HeadingSample { radians: wrap(h.radians), ..h }
    }

    fn base(&self, g: &GeometrySample) -> HeadingSample {
        let hold = |radians| HeadingSample { radians, per_meter: 0.0, per_meter_squared: 0.0 };
        let t = &self.targets;
        let (Some(first), Some(last)) = (t.first(), t.last()) else {
            return HeadingSample {
                radians: atan2(g.tangent_y, g.tangent_x),
                per_meter: g.curvature,
                per_meter_squared: g.d_curvature_ds,
            };
        };
        if g.s <= first.s {
            return hold(first.radians);
        }
        if g.s >= last.s {
            return hold(last.radians);
        }
        let mut j = 0;
        while t[j + 1].s <= g.s {
            j += 1;
        }
        between(&t[j], &t[j + 1], g.s)
    }
}

/// Unwraps the headings and sets the rate at each target.
fn smooth_through(mut t: Vec<Target>) -> Vec<Target> {
    for j in 1..t.len() {
        t[j].radians = t[j - 1].radians + wrap(t[j].radians - t[j - 1].radians);
    }
    // pass a target still turning (harmonic mean of the rates) unless the turn reverses or pauses there
    for i in 1..t.len().saturating_sub(1) {
        let la = t[i].s - t[i - 1].s;
        let lb = t[i + 1].s - t[i].s;
        if !(la > 0.0) || !(lb > 0.0) {
            continue;
        }
        let da = (t[i].radians - t[i - 1].radians) / la;
        let db = (t[i + 1].radians - t[i].radians) / lb;
        if da * db > 0.0 {
            t[i].slope = 2.0 * da * db / (da + db);
        }
    }
    t
}

/// A quintic through both headings and rates, with zero d²θ/ds² at both.
fn between(a: &Target, b: &Target, s: f64) -> HeadingSample {
    let length = b.s - a.s;
    let turn = b.radians - a.radians;
    let tau = (s - a.s) / length;
    let (m0, m1) = (a.slope, b.slope);
    let t2 = tau * tau;
    let t3 = t2 * tau;
    let t4 = t3 * tau;
    let h1 = tau - 6.0 * t3 + 8.0 * t4 - 3.0 * t4 * tau;
    let h4 = -4.0 * t3 + 7.0 * t4 - 3.0 * t4 * tau;
    let h1d = 1.0 - 18.0 * t2 + 32.0 * t3 - 15.0 * t4;
    let h4d = -12.0 * t2 + 28.0 * t3 - 15.0 * t4;
    let h1dd = -36.0 * tau + 96.0 * t2 - 60.0 * t3;
    let h4dd = -24.0 * tau + 84.0 * t2 - 60.0 * t3;
    HeadingSample {
        radians: a.radians + turn * smoothstep5(tau) + length * (m0 * h1 + m1 * h4),
        per_meter: turn * smoothstep5_slope(tau) / length + m0 * h1d + m1 * h4d,
        per_meter_squared: turn * smoothstep5_bend(tau) / (length * length) + (m0 * h1dd + m1 * h4dd) / length,
    }
}

/// Inside a face-point zone, pull the heading toward its point, eased in and out.
fn face_zone(z: &Zone, g: &GeometrySample, h: HeadingSample) -> HeadingSample {
    let s = g.s;
    if s < z.start || s > z.end {
        return h;
    }
    let (dx, dy) = (z.x - g.x, z.y - g.y);
    let dist_sq = dx * dx + dy * dy;
    if dist_sq < 1e-9 {
        return h;
    }
    let (mut w, mut dw, mut ddw) = (1.0, 0.0, 0.0);
    let blend = z.blend;
    if blend > 0.0 {
        if s < z.start + blend {
            let tau = (s - z.start) / blend;
            w = smoothstep5(tau);
            dw = smoothstep5_slope(tau) / blend;
            ddw = smoothstep5_bend(tau) / (blend * blend);
        } else if s > z.end - blend {
            let tau = (z.end - s) / blend;
            w = smoothstep5(tau);
            dw = -smoothstep5_slope(tau) / blend;
            ddw = smoothstep5_bend(tau) / (blend * blend);
        }
    }
    let face = atan2(dy, dx);
    let cross = g.tangent_x * dy - g.tangent_y * dx;
    let along = g.tangent_x * dx + g.tangent_y * dy;
    let d_face = cross / dist_sq;
    let dd_face = (2.0 * cross * along - g.curvature * along * dist_sq) / (dist_sq * dist_sq);
    let gap = wrap(face - h.radians);
    HeadingSample {
        radians: h.radians + w * gap,
        per_meter: h.per_meter + dw * gap + w * (d_face - h.per_meter),
        per_meter_squared: h.per_meter_squared
            + ddw * gap
            + 2.0 * dw * (d_face - h.per_meter)
            + w * (dd_face - h.per_meter_squared),
    }
}
