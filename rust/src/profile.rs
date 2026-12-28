//! Speed along the path: a forward and a backward pass on a grid. The model (grip, motors, spin) and the step are
//! explained in Java's `VelocityProfile`.

use crate::geometry::{GeometrySample, PathGeometry};
use crate::heading::{HeadingProfile, HeadingSample};
use crate::maths::{cos, sin};
use crate::path::PathSpec;
use crate::robot::RobotConfig;
use crate::PathError;

pub const DEFAULT_GRID_METERS: f64 = 0.03;
const MIN_CELLS: usize = 16;

#[derive(Debug, Clone)]
pub struct VelocityProfile {
    length: f64,
    ds: f64,
    /// No cusp added a grid point.
    uniform: bool,
    node_s: Vec<f64>,
    cell_length: Vec<f64>,
    velocity: Vec<f64>,
    accel: Vec<f64>,
    time: Vec<f64>,
}

impl VelocityProfile {
    pub fn build(g: &PathGeometry, heading: &HeadingProfile, spec: &PathSpec, robot: &RobotConfig, grid_meters: f64)
        -> Result<Self, PathError> {
        let length = g.length_meters();
        if !(grid_meters > 0.0) || !length.is_finite() {
            return Err(PathError("the profile needs a finite path and a positive grid".into()));
        }
        let uniform_cells = ((length / grid_meters).ceil() as usize).max(MIN_CELLS);
        let ds = length / uniform_cells as f64;

        // the grid: uniform, plus a stopping point at each cusp
        let mut extra = Vec::new();
        let mut stop_at = Vec::new();
        let mut last_stop = f64::NEG_INFINITY;
        for &c in g.cusps() {
            if c < ds || c > length - ds || c - last_stop < ds {
                continue;
            }
            last_stop = c;
            let i = (c / ds).floor() as usize;
            if (c - i as f64 * ds).abs() < 1e-6 {
                stop_at.push(i);
            } else if (c - (i + 1) as f64 * ds).abs() < 1e-6 {
                stop_at.push(i + 1);
            } else {
                extra.push(c);
            }
        }
        let cells = uniform_cells + extra.len();
        let nodes = cells + 1;
        let mut node_s = Vec::with_capacity(nodes);
        let mut stop = Vec::with_capacity(nodes);
        let mut grid_index: Vec<Option<usize>> = Vec::with_capacity(nodes); // None: a cusp's own point
        let mut e = 0;
        for i in 0..=uniform_cells {
            let si = if i == uniform_cells { length } else { i as f64 * ds };
            while e < extra.len() && extra[e] < si {
                node_s.push(extra[e]);
                grid_index.push(None);
                stop.push(true);
                e += 1;
            }
            node_s.push(si);
            grid_index.push(Some(i));
            stop.push(stop_at.contains(&i));
        }
        let cell_length: Vec<f64> = (0..cells)
            .map(|i| match (grid_index[i], grid_index[i + 1]) {
                (Some(a), Some(b)) if b == a + 1 => ds,
                _ => node_s[i + 1] - node_s[i],
            })
            .collect();

        // zones, as the grid points they cap: every point of every cell they overlap
        let zones: Vec<(f64, f64, f64, f64)> = spec
            .constraint_zones
            .iter()
            .map(|z| {
                (
                    snap_to_grid(g.s_at_waypoint(z.from_waypoint) / ds).floor(),
                    snap_to_grid(g.s_at_waypoint(z.to_waypoint) / ds).ceil(),
                    z.max_speed,
                    z.max_accel,
                )
            })
            .collect();

        let budget = Budget::new(robot);
        let wheel_cap = robot.wheel_speed_cap();
        let spin_cap = robot.spin_cap();
        let mut points = Vec::with_capacity(nodes);
        let mut speed_cap = Vec::with_capacity(nodes);
        for i in 0..nodes {
            let s = node_s[i];
            let gs = g.sample(s);
            let h = heading.sample(&gs);
            let k_abs = gs.curvature.abs();
            let hp = h.per_meter.abs();
            let hpp = h.per_meter_squared.abs();
            let mut v_cap = spec.max_speed;
            let mut a_cap = spec.max_accel;
            for &(first, last, max_speed, max_accel) in &zones {
                let inside = match grid_index[i] {
                    Some(k) => k as f64 >= first && k as f64 <= last,
                    None => s >= first * ds && s <= last * ds,
                };
                if inside {
                    v_cap = v_cap.min(max_speed);
                    a_cap = a_cap.min(max_accel);
                }
            }
            let wheels = wheel_speed_factor(&gs, &h, robot.module_radius);
            v_cap = v_cap.min(wheel_cap / wheels);
            if hp > 0.0 {
                v_cap = v_cap.min(spin_cap / hp);
            }
            if hpp > 0.0 {
                v_cap = v_cap.min((budget.spin_accel_cap / hpp).sqrt());
            }
            v_cap = v_cap.min(budget.steady(k_abs, hpp).sqrt());
            speed_cap.push(if stop[i] { 0.0 } else { v_cap });
            points.push(Point { curvature: k_abs, spin: h.per_meter, wheels, spin_bend: h.per_meter_squared, cap: a_cap });
        }

        let mut forward = vec![0.0; nodes];
        forward[0] = spec.start_speed.min(speed_cap[0]);
        for i in 0..cells {
            forward[i + 1] =
                step::<true>(&budget, forward[i], &points[i], &points[i + 1], speed_cap[i + 1], cell_length[i]);
        }
        let mut velocity = vec![0.0; nodes];
        let mut next = spec.end_speed.min(speed_cap[cells]);
        velocity[cells] = forward[cells].min(next);
        for i in (0..cells).rev() {
            next = step::<false>(&budget, next, &points[i + 1], &points[i], speed_cap[i], cell_length[i]);
            velocity[i] = forward[i].min(next);
        }

        let mut accel = vec![0.0; cells];
        let mut time = vec![0.0; nodes];
        for i in 0..cells {
            let (v0, v1) = (velocity[i], velocity[i + 1]);
            accel[i] = (v1 * v1 - v0 * v0) / (2.0 * cell_length[i]);
            if !(v0 + v1 > 0.0) {
                return Err(PathError(format!("the profile stalls at s = {} m", node_s[i])));
            }
            time[i + 1] = time[i] + 2.0 * cell_length[i] / (v0 + v1);
        }
        Ok(Self { length, ds, uniform: extra.is_empty(), node_s, cell_length, velocity, accel, time })
    }

    /// How many cells, the grid spacing, whether it is even, then metres, cell lengths, speeds, accelerations and times.
    pub(crate) fn write(&self, out: &mut Vec<f64>) {
        out.extend([self.accel.len() as f64, self.ds, self.uniform as u8 as f64]);
        for part in [&self.node_s, &self.cell_length, &self.velocity, &self.accel, &self.time] {
            out.extend(part);
        }
    }

    pub fn total_time_seconds(&self) -> f64 {
        self.time[self.accel.len()]
    }

    pub fn velocity_at(&self, s: f64) -> f64 {
        let i = self.cell_at(s);
        let v_sq = self.velocity[i] * self.velocity[i] + 2.0 * self.accel[i] * self.offset(s, i);
        if v_sq > 0.0 { v_sq.sqrt() } else { 0.0 }
    }

    pub fn acceleration_at(&self, s: f64) -> f64 {
        self.accel[self.cell_at(s)]
    }

    pub fn time_at(&self, s: f64) -> f64 {
        let i = self.cell_at(s);
        let d = self.offset(s, i);
        if d <= 0.0 { self.time[i] } else { self.time[i] + 2.0 * d / (self.velocity[i] + self.velocity_at(s)) }
    }

    /// Where the plan is at time t, metres along the path.
    pub fn s_at_time(&self, t: f64) -> f64 {
        let cells = self.accel.len();
        if !(t > 0.0) {
            return 0.0;
        }
        if t >= self.time[cells] {
            return self.length;
        }
        let i = self.time[..cells].partition_point(|&x| x <= t).saturating_sub(1);
        let tau = t - self.time[i];
        let d = self.velocity[i] * tau + 0.5 * self.accel[i] * tau * tau;
        (self.node_s[i] + d.max(0.0).min(self.cell_length[i])).min(self.length)
    }

    fn cell_at(&self, s: f64) -> usize {
        let cells = self.accel.len();
        if self.uniform {
            // a negative or NaN s casts to 0
            return ((s / self.ds) as usize).min(cells - 1);
        }
        self.node_s[..cells].partition_point(|&x| x <= s).saturating_sub(1)
    }

    fn offset(&self, s: f64, i: usize) -> f64 {
        (s - self.node_s[i]).max(0.0).min(self.cell_length[i])
    }
}

/// Snapped to the nearest grid point within a millionth of a cell, so rounding can't move a zone's end.
fn snap_to_grid(cells: f64) -> f64 {
    let nearest = cells.round_ties_even();
    if (cells - nearest).abs() < 1e-6 { nearest } else { cells }
}

/// One step of a pass: the fastest speed at `to` whose constant |a| fits the budget at both ends.
fn step<const SPEEDING_UP: bool>(b: &Budget, v0: f64, from: &Point, to: &Point, cap_to: f64, ds: f64) -> f64 {
    let at_start = b.accel::<SPEEDING_UP>(from, v0).min(from.cap.min(to.cap));
    let reach = |a: f64| (v0 * v0 + 2.0 * a * ds).sqrt().min(cap_to);
    let f = |v: f64| reach(at_start.min(b.accel::<SPEEDING_UP>(to, v)));
    let mut above = reach(at_start);
    let mut below = 0.0;
    for _ in 0..2 {
        below = f(above);
        above = f(below);
    }
    // where a faster robot has less to spare the answer is between the two; where a bending turn helps a faster one, the
    // rounds come down to it from above
    let falls = above >= below;
    if (above - below).abs() > 1e-9 {
        // the rounds haven't closed: bisect
        let (mut lo, mut hi) = if falls { (below, above) } else { (0.0, above) };
        for _ in 0..60 {
            if !(hi - lo > 1e-12) {
                break;
            }
            let mid = 0.5 * (lo + hi);
            if f(mid) >= mid {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        return lo;
    }
    below.min(above)
}

/// The fastest wheel's speed over the robot's (a square base).
fn wheel_speed_factor(g: &GeometrySample, h: &HeadingSample, module_radius: f64) -> f64 {
    let rt = module_radius * h.per_meter;
    if rt == 0.0 {
        return 1.0;
    }
    let (c, sn) = (cos(h.radians), sin(h.radians));
    let ux = g.tangent_x * c + g.tangent_y * sn;
    let uy = -g.tangent_x * sn + g.tangent_y * c;
    let half_root2 = 0.5f64.sqrt();
    let a = half_root2 * (-ux + uy);
    let b = half_root2 * (-ux - uy);
    let most = (rt * a).abs().max((rt * b).abs());
    (1.0 + rt * rt + 2.0 * most).sqrt()
}

/// What the budget needs to know about one grid point.
pub(crate) struct Point {
    pub(crate) curvature: f64,
    /// Heading per metre, and per metre².
    pub(crate) spin: f64,
    pub(crate) spin_bend: f64,
    /// The fastest wheel's speed over the robot's.
    pub(crate) wheels: f64,
    /// The path's own acceleration cap.
    pub(crate) cap: f64,
}

/// The most push and spin push together, over the grip. Four wheels on a square, each with a quarter of the grip and pushing
/// whichever way helps most, can give a push F and a spin push T = I·α/r together when F² + T² ≤ grip² and, with F along a
/// diagonal (the worst way), F + T ≤ (1 + √2)/2 · grip.
pub const CORNER: f64 = 1.207_106_781_186_547_6;

pub(crate) struct Budget<'a> {
    robot: &'a RobotConfig,
    grip: f64,
    lever: f64,
    brake: f64,
    spin_accel_cap: f64,
}

impl<'a> Budget<'a> {
    pub(crate) fn new(robot: &'a RobotConfig) -> Self {
        Self {
            robot,
            grip: robot.traction(),
            lever: robot.spin_lever(),
            brake: robot.brake_accel(),
            spin_accel_cap: robot.planned_spin_accel(),
        }
    }

    /// The steady speed squared that takes all the grip on a bend κ with a heading that bends by θ'' (their sizes). A hair
    /// under it, as what is left for speeding up is a square root: at the limit itself rounding is all of it.
    pub(crate) fn steady(&self, bend: f64, spin_bend: f64) -> f64 {
        let spin = self.lever * spin_bend;
        let both = (bend * bend + spin * spin).sqrt().max((bend + spin) / CORNER);
        if both > 0.0 { (1.0 - 1e-12) * self.grip / both } else { f64::INFINITY }
    }

    /// Largest |a| at a grid point and speed. Never negative.
    ///
    /// Along the path the spin changes at α = ±a·θ' + v²·θ''. So the spin push is |k·a + q|, and each limit is a line or a
    /// quadratic in a.
    pub(crate) fn accel<const SPEEDING_UP: bool>(&self, p: &Point, v: f64) -> f64 {
        let v_sq = v * v;
        let n = v_sq * p.curvature;
        let spin = if SPEEDING_UP { p.spin } else { -p.spin };
        let (k, q) = (self.lever * spin, self.lever * v_sq * p.spin_bend);
        // F² + T² ≤ grip²
        // At a corner's own speed nothing is left, unless the turn is easing off by itself (kq < 0). Each root is written
        // the way round that doesn't take two equal numbers apart there.
        let hair = 1e-9 * self.grip;
        let left = self.grip * self.grip - n * n - q * q;
        if !(left > -hair * self.grip) {
            return 0.0;
        }
        let kq = k * q;
        let root = (kq * kq + (1.0 + k * k) * left).max(0.0).sqrt();
        let mut a = if kq < 0.0 { (root - kq) / (1.0 + k * k) } else { left.max(0.0) / (kq + root).max(1e-300) };
        let drive = if SPEEDING_UP { self.robot.drive_accel(v * p.wheels) } else { self.brake };
        for (k, q, spin, bend) in [(k, q, spin, v_sq * p.spin_bend), (-k, -q, -spin, -v_sq * p.spin_bend)] {
            // F + T ≤ corner · grip
            let e = CORNER * self.grip - q;
            let room = e * e - n * n;
            let root = (room + k * k * n * n).max(0.0).sqrt();
            if !(e > n - hair) || q > drive {
                return 0.0; // changing the spin takes it all already
            } else if k >= 0.0 {
                a = a.min(room.max(0.0) / (e * k + root).max(1e-300));
            } else if k > -1.0 {
                a = a.min((root - e * k) / (1.0 - k * k));
            }
            // the motors
            if 1.0 + k > 0.0 {
                a = a.min((drive - q) / (1.0 + k));
            }
            // the spin acceleration cap
            if spin > 0.0 {
                a = a.min((self.spin_accel_cap - bend) / spin);
            }
        }
        a.max(0.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn random(seed: &mut u32) -> f64 {
        *seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        f64::from(*seed) / 4294967296.0
    }

    /// The rule against the wheels: what four grip circles can give in every direction of push and spin at once is their
    /// support function. No corner of the rule is more than 6 % outside it, less than the share of the grip left unplanned.
    #[test]
    fn four_wheels_can_push_as_hard_as_the_rule_says() {
        let half = 0.5f64.sqrt();
        let wheels = [[half, half], [half, -half], [-half, half], [-half, -half]];
        let mut worst: f64 = 0.0;
        for i in 0..=100 {
            let push = f64::from(i) / 100.0;
            let spin = (1.0 - push * push).sqrt().min(CORNER - push);
            for j in 0..=20 {
                let way = std::f64::consts::FRAC_PI_4 * f64::from(j) / 20.0;
                let (fx, fy) = (push * cos(way), push * sin(way));
                for a in 0..72 {
                    let angle = std::f64::consts::PI * f64::from(a) / 36.0;
                    for b in -20..=20 {
                        let turn = f64::from(b) / 10.0;
                        let (nx, ny) = (cos(angle), sin(angle));
                        let most: f64 = wheels.iter().map(|w| (nx - turn * w[1]).hypot(ny + turn * w[0]) / 4.0).sum();
                        worst = worst.max((nx * fx + ny * fy + turn * spin) / most);
                    }
                }
            }
        }
        assert!(worst < 1.06, "{worst} of the grip");
    }

    /// At the acceleration it gives, every limit holds and one of them is met.
    #[test]
    fn takes_all_the_grip_and_no_more() {
        let robot = RobotConfig { max_spin_accel: 60.0, ..RobotConfig::default() };
        let budget = Budget::new(&robot);
        let mut seed = 5;
        let mut met = 0;
        for _ in 0..20_000 {
            let mut r = |a: f64| a * (2.0 * random(&mut seed) - 1.0);
            let p = Point { curvature: r(3.0).abs(), spin: r(5.0), spin_bend: r(12.0), wheels: 1.0 + r(1.0).abs(), cap: 99.0 };
            let v = budget.steady(p.curvature, p.spin_bend.abs()).sqrt().min(4.0) * r(1.0).abs();
            for speeding_up in [true, false] {
                let a = if speeding_up { budget.accel::<true>(&p, v) } else { budget.accel::<false>(&p, v) };
                let used = |a: f64| {
                    let alpha = if speeding_up { a } else { -a } * p.spin + v * v * p.spin_bend;
                    let (push, spin) = (a.hypot(v * v * p.curvature), budget.lever * alpha.abs());
                    let motors = if speeding_up { robot.drive_accel(v * p.wheels) } else { robot.brake_accel() };
                    [push.hypot(spin) / budget.grip, (push + spin) / (CORNER * budget.grip), (a + spin) / motors.max(1e-9),
                        alpha.abs() / budget.spin_accel_cap].into_iter().fold(0.0, f64::max)
                };
                if a > 0.0 {
                    assert!((used(a) - 1.0).abs() < 1e-9, "{} at {a} for {} {} {} {v}", used(a), p.curvature, p.spin, p.spin_bend);
                    met += 1;
                } else {
                    assert!(used(0.0) > 1.0 - 1e-9, "it could have gone");
                }
            }
        }
        assert!(met > 30_000, "{met}");
    }
}
