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
            let bend = k_abs + budget.lever * hpp;
            if bend > 0.0 {
                v_cap = v_cap.min((budget.grip / bend).sqrt());
            }
            speed_cap.push(if stop[i] { 0.0 } else { v_cap });
            points.push(Point { curvature: k_abs, spin: hp, wheels, spin_bend: hpp, cap: a_cap });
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
    if above - below > 1e-9 {
        // the rounds haven't closed: bisect (f falls as v rises)
        let (mut lo, mut hi) = (below, above);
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
        below = lo;
    }
    below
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
struct Point {
    curvature: f64,
    spin: f64,
    wheels: f64,
    spin_bend: f64,
    cap: f64,
}

struct Budget<'a> {
    robot: &'a RobotConfig,
    grip: f64,
    lever: f64,
    brake: f64,
    spin_accel_cap: f64,
}

impl<'a> Budget<'a> {
    fn new(robot: &'a RobotConfig) -> Self {
        Self {
            robot,
            grip: robot.traction(),
            lever: robot.spin_lever(),
            brake: robot.brake_accel(),
            spin_accel_cap: robot.planned_spin_accel(),
        }
    }

    /// Largest |a| at a grid point and speed. Never negative.
    fn accel<const SPEEDING_UP: bool>(&self, p: &Point, v: f64) -> f64 {
        let v_sq = v * v;
        let n = v_sq * p.curvature;
        let k = self.lever * p.spin;
        let spin_push = self.lever * v_sq * p.spin_bend;
        let e = self.grip - spin_push;
        let mut a = 0.0;
        if e > n {
            let room = e * e - n * n;
            a = room / (e * k + (room + k * k * n * n).sqrt());
        }
        let drive = if SPEEDING_UP { self.robot.drive_accel(v * p.wheels) } else { self.brake };
        a = a.min((drive - spin_push) / (1.0 + k));
        let room = self.spin_accel_cap - v_sq * p.spin_bend;
        if room <= 0.0 {
            a = 0.0;
        } else if p.spin > 0.0 {
            a = a.min(room / p.spin);
        }
        a.max(0.0)
    }
}
