//! A planner on trial against [`Pathfinder::plan`]. It searches position and heading together ([`PoseMap`]), so it can
//! use a gap the robot only fits through at some angles, then builds the curve one corner at a time: each corner is a
//! quintic Bézier whose control points lie on the corner's two edges, so it stays in the triangle they make and no
//! corner can disturb another. A corner that comes too close is made tighter, which moves it towards the route. A moving
//! start is one more corner: straight on for a while, then round.

use crate::geometry::PathGeometry;
use crate::heading::HeadingProfile;
use crate::maths::{cos, hypot, sin, sin_cos, wrap};
use crate::path::{ConstraintZone, HeadingMode, Path, PathSpec, Place, RotationTarget, Waypoint};
use crate::pathfinder::{distance, FieldMap, Outline, Pathfinder, PlannerConfig, Point, Pose};
use crate::pose_map::{heading_index, heading_of, Place as MapPlace, PoseMap, ALL, CELL, HEADINGS, LIKED_ROOM};
use crate::profile::DEFAULT_GRID_METERS;
use crate::robot::RobotConfig;
use crate::spline::QuinticSpline;
use crate::PathError;
use std::cell::Cell;
use std::f64::consts::PI;

/// Where a corner's control points sit along its edges (0 = the curve's end, 1 = the corner): the gentlest of a scan.
const NEAR: f64 = 0.24;
const FAR: f64 = 0.64;
/// How long a moving robot keeps its direction before the corner, in times the seconds it needs to stop. The ones that
/// most often win come first: a good path early rules out most of the rest.
const LEADS: [f64; 6] = [0.5, 0.75, 0.3, 1.0, 1.5, 0.15];
const MAX_TIGHTENINGS: usize = 14;
const TIGHTEN: f64 = 0.65;
/// The same while choosing where to turn: each try costs more.
const CHOOSING_TIGHTENINGS: usize = 5;
/// How many of the leads get that.
const CHOOSING_LEADS: usize = 3;
/// How many shapes may be tested. A count, not a time limit, so that the same inputs always give the same path.
/// For the wide margin; then for the usual one; then turning where there is room; then stopping first.
const WIDE_FITS: usize = 8;
const FITS: usize = 16;
const CHOOSING_FITS: usize = 5;
const STOPPING_FITS: usize = 4;
/// And after one that is clear at the robot's speed, looking for a faster one.
const MORE_FITS: usize = 4;
const CHOOSING_TIGHTEN: f64 = 0.4;
/// Merging two corners may add this much to the route, metres.
const MERGE_METERS: f64 = 0.5;
/// A point on the route goes when going straight past it costs at most this much more, metres.
const SMALL_STEP: f64 = 0.15;
/// A moving robot goes straight on for this long before the path bends: about as long as the drive takes to respond, s.
const REACTION: f64 = 0.07;
/// A corner turning back (over 120°) with a radius under this is a stop: the robot stops there and sets off again. Its two
/// sides nearly touch, so the follower must know which one it is on.
const HAIRPIN_RADIUS: f64 = 0.08;
/// Corners shorter than this can fall between the speed plan's points, so their speed is capped by hand; no lower than
/// SLOWEST, where the robot turns in a couple of centimetres anyway, m and m/s.
const SHORT_CORNER: f64 = 0.15;
const SLOWEST: f64 = 0.3;
/// The share of the traction limit the start may brake at when the usual acceleration leaves no way to go.
const HARD_START: f64 = 0.7;
/// The planned start may be this much slower than the robot, m/s.
const START_SPEED_SLACK: f64 = 0.05;
const MOVING: f64 = 0.1;
/// With this much more than the margin on the map, the outline itself isn't checked, metres.
const PLENTY: f64 = 0.1;
/// With less than this much more than the margin, the quick distance looks along the robot's sides too, metres.
const FINE: f64 = 0.1;
const TURN_ON_SPOT: f64 = 1e-3;
/// The step of the quick speed estimate that ranks the shapes; the chosen one gets the full speed plan.
const ESTIMATE_STEP: f64 = 0.1;
/// Shapes kept in case the best one's full plan starts slower than its estimate did.
const KEPT: usize = 3;
/// How much further a robot that backs off to turn may go, metres.
const BACK_OFF: [f64; 3] = [0.1, 0.25, 0.45];
/// Braking to a stop before the first corner: the lead over the braking distance, and that corner's size.
const STOP_LEAD: f64 = 1.1;
const STOP_CORNER: f64 = 0.08;
/// A route with a set end direction finishes with a straight this long, plus the braking distance.
const APPROACH_METERS: f64 = 0.5;
/// Points along the path where the heading is chosen, metres apart, and the most it turns between two (in steps).
const HEADING_STEP: f64 = 0.08;
const MOST_TURN: f64 = 9.0;

/// Where the heading is set: metres along the path, radians.
type Turns = Vec<(f64, f64)>;

#[derive(Debug, Clone)]
pub struct PosePlan {
    pub path: Path,
    /// The corners the curve was built on, ends included.
    pub polygon: Vec<Point>,
    pub route_length: f64,
    /// Keeps the margin; from a start or to a goal already inside it, comes no closer than that end.
    pub clear: bool,
    /// The smallest signed clearance: minus the overlap where the outline hits something.
    pub min_clearance: f64,
    /// The planned speed at the start is the robot's.
    pub start_speed_ok: bool,
    pub tightenings: usize,
}

/// A shape worth planning, with its estimated time.
struct Draft {
    polygon: Vec<Point>,
    shape: Shape,
    turns: Turns,
    clear: bool,
    min_clearance: f64,
    /// 0 clear, 1 clear but planned slower than the robot starts, 2 inside the margin, 3 hits something.
    rank: u8,
    time: f64,
    /// The speed it can start at, m/s.
    start_speed: f64,
    tightenings: usize,
}

/// The rounded polygon.
struct Shape {
    curves: Vec<[Point; 6]>,
    /// The corner each curve belongs to (None = a straight).
    owner: Vec<Option<usize>>,
    /// Metres along the path where each curve starts, then the length.
    starts: Vec<f64>,
    length: f64,
}

impl Shape {
    fn new(p: &[Point], size: &[f64], straight: f64) -> Self {
        let (curves, owner) = curves(p, size, straight);
        let mut starts = vec![0.0];
        for b in &curves {
            let length: f64 = (0..8).map(|k| arc(b, k as f64 / 8.0, (k + 1) as f64 / 8.0)).sum();
            starts.push(starts[starts.len() - 1] + length);
        }
        Self { length: starts[starts.len() - 1], curves, owner, starts }
    }
}

fn bezier(b: &[Point; 6], u: f64) -> Point {
    let v = 1.0 - u;
    let (u2, v2) = (u * u, v * v);
    let w = [v2 * v2 * v, 5.0 * u * v2 * v2, 10.0 * u2 * v2 * v, 10.0 * u2 * u * v2, 5.0 * u2 * u2 * v, u2 * u2 * u];
    let sum = |i: usize| w.iter().zip(b).map(|(w, p)| w * p[i]).sum();
    [sum(0), sum(1)]
}

/// Where a corner bends most, and how much, 1/m.
fn sharpest(b: &[Point; 6]) -> (f64, f64) {
    (1..32).map(|j| j as f64 / 32.0).map(|u| (u, curvature(b, u))).fold((0.5, 0.0), |m, c| if c.1 > m.1 { c } else { m })
}

fn is_hairpin(b: &[Point; 6], bend: f64) -> bool {
    let (u, w) = (unit(b[0], b[1]), unit(b[4], b[5]));
    u[0] * w[0] + u[1] * w[1] < -0.5 && bend * HAIRPIN_RADIUS > 1.0
}

/// Arc length between two parameters, 3-point Gauss-Legendre: good to a tenth of a millimetre here.
fn arc(b: &[Point; 6], from: f64, to: f64) -> f64 {
    let (mid, half) = (0.5 * (from + to), 0.5 * (to - from));
    let speed = |u: f64| {
        let v = 1.0 - u;
        let w = [v * v * v * v, 4.0 * u * v * v * v, 6.0 * u * u * v * v, 4.0 * u * u * u * v, u * u * u * u];
        let d = |i: usize| 5.0 * (0..5).map(|k| w[k] * (b[k + 1][i] - b[k][i])).sum::<f64>();
        hypot(d(0), d(1))
    };
    let x = half * 0.774_596_669_241_483_4;
    half * (8.0 * speed(mid) + 5.0 * (speed(mid - x) + speed(mid + x))) / 9.0
}

fn curvature(b: &[Point; 6], u: f64) -> f64 {
    let v = 1.0 - u;
    let w = [v * v * v * v, 4.0 * u * v * v * v, 6.0 * u * u * v * v, 4.0 * u * u * u * v, u * u * u * u];
    let z = [v * v * v, 3.0 * u * v * v, 3.0 * u * u * v, u * u * u];
    let d = |i: usize| 5.0 * (0..5).map(|k| w[k] * (b[k + 1][i] - b[k][i])).sum::<f64>();
    let dd = |i: usize| 20.0 * (0..4).map(|k| z[k] * (b[k + 2][i] - 2.0 * b[k + 1][i] + b[k][i])).sum::<f64>();
    let (x, y) = (d(0), d(1));
    (x * dd(1) - y * dd(0)).abs() / hypot(x, y).powi(3).max(1e-12)
}

#[derive(Clone)]
struct Query {
    start: Pose,
    goal: Pose,
    /// The ends' own clearance, at most the margin.
    room: (f64, f64),
    speed: f64,
    arrive: f64,
    /// The most it brakes before it has covered its usual stopping distance, m/s²; after that, the usual limit.
    start_accel: f64,
    /// The straight run before the path may bend, s.
    reaction: f64,
    /// The clearance the path has to keep, metres.
    need: f64,
    /// How many more shapes may be tried.
    fits_left: Cell<usize>,
}

impl Query {
    /// The straight run before the path may bend, metres.
    fn reaction(&self) -> f64 {
        self.speed * self.reaction
    }
}

/// The room it keeps where the route has it, metres: the odometry can drift further than the 5 cm margin. The map's costs
/// already lead routes round where that is at most 15 % longer.
const WIDE_MARGIN: f64 = LIKED_ROOM;

/// The planner for one field. Building it takes a while; planning only reads it.
pub struct PosePlanner {
    f: Pathfinder,
    map: PoseMap,
}

impl PosePlanner {
    pub fn new(field: FieldMap, robot: RobotConfig, config: PlannerConfig) -> Result<Self, PathError> {
        let f = Pathfinder::new(field, robot, config)?;
        Ok(Self { map: PoseMap::new(&f), f })
    }

    /// How many points routes can go through, and how many pairs of them join.
    pub fn map_size(&self) -> (usize, usize) {
        self.map.size()
    }

    /// The signed clearance of the robot standing at a pose.
    pub fn clearance_at(&self, p: Pose) -> f64 {
        self.f.clearance_at(p)
    }

    /// The best path it finds, clear or not, keeping [`WIDE_MARGIN`] where that isn't much of a detour.
    pub fn plan(&self, start: Pose, velocity: Point, goal: Pose, end_speed: f64, end_tangent: f64) -> Result<PosePlan, PathError> {
        let numbers = [start.x, start.y, start.heading, velocity[0], velocity[1], goal.x, goal.y, goal.heading, end_speed];
        if numbers.iter().any(|v| !v.is_finite()) {
            return Err(PathError("the start, goal, velocity and end speed must be finite".into()));
        }
        let config = &self.f.config;
        let v = hypot(velocity[0], velocity[1]);
        let moving = v > MOVING;
        // a turn on the spot is planned along a millimetre that ends on the goal
        let start = if !moving && distance([start.x, start.y], [goal.x, goal.y]) < TURN_ON_SPOT {
            Pose { x: goal.x - TURN_ON_SPOT * cos(goal.heading), y: goal.y - TURN_ON_SPOT * sin(goal.heading), ..start }
        } else {
            start
        };
        let mut q = Query {
            start_accel: config.max_accel,
            reaction: REACTION,
            need: config.margin,
            fits_left: Cell::new(0),
            start,
            goal,
            room: (self.f.clearance_at(start).min(config.margin), self.f.clearance_at(goal).min(config.margin)),
            speed: if moving { v.min(config.max_speed) } else { 0.0 },
            arrive: end_speed.max(0.0).min(config.max_speed),
        };
        // with no way to go at the usual acceleration: brake harder at the start, then also count on no delay
        let hard = HARD_START * self.f.robot.traction();
        let known = moving && hard > config.max_accel && self.brakes_too_close(&q, velocity);
        if known {
            q.start_accel = hard;
        }
        let mut best = self.plan_with(&q, velocity, end_tangent);
        for (accel, reaction) in [(hard, REACTION), (hard, 0.0)].into_iter().skip(usize::from(known)) {
            if !moving || accel <= config.max_accel || best.as_ref().is_ok_and(|p| p.clear && p.start_speed_ok) {
                break;
            }
            (q.start_accel, q.reaction) = (accel, reaction);
            let next = self.plan_with(&q, velocity, end_tangent);
            let worth = |p: &Result<PosePlan, PathError>| p.as_ref().map_or((false, false, f64::NEG_INFINITY), |p| (p.clear, p.start_speed_ok, p.min_clearance));
            if worth(&next) > worth(&best) || best.is_err() {
                best = next;
            }
        }
        best
    }

    /// Braking straight ahead at the usual rate comes closer than the margin, or than the start if that is closer: the
    /// usual rate then rarely leaves a way to go.
    fn brakes_too_close(&self, q: &Query, velocity: Point) -> bool {
        let far = q.speed * q.speed / (2.0 * q.start_accel) + q.reaction();
        let n = (far / CELL).ceil().max(1.0);
        let along = unit([0.0, 0.0], velocity);
        (1..=n as usize).any(|k| {
            let d = far * k as f64 / n;
            self.f.clearance_at(Pose { x: q.start.x + d * along[0], y: q.start.y + d * along[1], ..q.start }) < q.room.0 - 2e-3
        })
    }

    fn plan_with(&self, q: &Query, velocity: Point, end_tangent: f64) -> Result<PosePlan, PathError> {
        let (start, goal) = (q.start, q.goal);
        let v = hypot(velocity[0], velocity[1]);
        let moving = v > MOVING;
        let from = [start.x, start.y];
        let after = |t: f64| [from[0] + velocity[0] * t, from[1] + velocity[1] * t];
        let stop = q.speed * q.speed / (2.0 * q.start_accel);
        // where each try leaves its straight start; the last one is where the robot could have stopped
        let leads: Vec<Point> = if moving {
            LEADS.iter().map(|k| after(q.reaction + k * v / q.start_accel)).chain([after(q.reaction + STOP_LEAD * stop / v)]).collect()
        } else {
            vec![from]
        };
        let ends = self.approach(q, end_tangent);
        let target = ends[0];
        let none = || PathError("no route between the start and the goal".into());
        let ends_at = (PoseMap::around(start.heading), if ends.len() == 1 { PoseMap::around(goal.heading) } else { ALL });
        // one search from the goal serves every lead
        let starts: Vec<MapPlace> = leads.iter().map(|l| MapPlace { at: *l, headings: ends_at.0 }).collect();
        let routes = self.map.routes(&self.f, &starts, MapPlace { at: target, headings: ends_at.1 });
        let polygons = |k: usize, best: &[Draft]| -> Vec<Vec<Point>> {
            let Some((cost, route)) = &routes[k] else { return Vec::new() };
            // the search's cost runs a little over the length; skip a start that can't win
            let least = distance(from, leads[k]) + 0.85 * cost;
            if best.first().is_some_and(|b| b.rank == 0 && self.quickest(least, q) >= b.time) {
                return Vec::new();
            }
            let route = tidy(route);
            let fewer = self.drop_small_steps(&route, &ends_at);
            let mut shapes: Vec<Vec<Point>> = Vec::new();
            for r in [self.merge_corners(&fewer, &ends_at), self.merge_corners(&route, &ends_at), fewer, route] {
                if !shapes.contains(&r) {
                    shapes.push(r);
                }
            }
            shapes.iter()
                .map(|r| {
                    let mut p = vec![from];
                    p.extend(r);
                    p.extend(&ends[1..]);
                    tidy(&p)
                })
                .filter(|p| p.len() >= 2)
                .collect()
        };
        let mut best: Vec<Draft> = Vec::new();
        let tries = if moving { LEADS.len() } else { 1 };
        // one turn over the whole path where that works; only then turning where there is room
        let settled = |best: &[Draft]| best.first().is_some_and(|b| b.rank == 0);
        // the last resort tries everything
        let allow = |fits: usize| q.fits_left.set(if q.reaction > 0.0 { fits } else { usize::MAX });
        allow(FITS);
        let mut tried: Vec<Vec<Vec<Point>>> = Vec::new();
        for q in self.wide_first(q).iter().chain([q]) {
            best.clear();
            for k in 0..tries {
                if q.fits_left.get() == 0 {
                    break;
                }
                if k == tried.len() {
                    tried.push(polygons(k, &best));
                }
                for p in &tried[k] {
                    self.fit(p, q, 0.0, 1.0, false, &mut best);
                }
            }
            if settled(&best) {
                break;
            }
        }
        allow(CHOOSING_FITS);
        if moving && !settled(&best) {
            // turning can ask for more than the robot's speed allows: put it off
            if let Some(p) = best.first().filter(|b| b.rank == 1).map(|b| b.polygon.clone()) {
                for share in [0.5, 1.0] {
                    self.fit(&p, q, share * stop, 1.0, false, &mut best);
                }
            }
        }
        for (k, all) in tried.iter().enumerate().take_while(|t| t.0 < CHOOSING_LEADS) {
            if !settled(&best) {
                all.iter().any(|p| self.fit(p, q, if k == 0 { 0.0 } else { 0.5 * stop }, 1.0, true, &mut best));
            }
        }
        // backing off to turn needs length to turn in: back off further
        if best.first().is_none_or(|b| b.rank > 1) {
            for further in BACK_OFF {
                for p in tried.iter().flatten().filter_map(|p| self.back_off(p, further)) {
                    if !settled(&best) {
                        self.fit(&p, q, 0.0, 1.0, true, &mut best);
                    }
                }
            }
        }
        // or stop first, straight ahead with the heading held, then go
        if moving && !settled(&best) {
            allow(STOPPING_FITS);
            for p in polygons(tries, &best) {
                for choose in [false, true] {
                    if !settled(&best) {
                        self.fit(&p, q, stop, STOP_CORNER, choose, &mut best);
                    }
                }
            }
        }
        let mut chosen: Option<PosePlan> = None;
        for d in &best {
            let Ok(path) = self.path(&d.shape, &d.turns, q) else { continue };
            let start_speed_ok = path.sample(0.0).velocity >= q.speed - START_SPEED_SLACK;
            if start_speed_ok || chosen.is_none() {
                let p = &d.polygon;
                chosen = Some(PosePlan {
                    start_speed_ok,
                    path,
                    polygon: p.clone(),
                    route_length: p.windows(2).map(|w| distance(w[0], w[1])).sum(),
                    clear: d.clear,
                    min_clearance: d.min_clearance,
                    tightenings: d.tightenings,
                });
            }
            if start_speed_ok || d.rank > 0 {
                break;
            }
        }
        chosen.ok_or_else(none)
    }

    /// The polygon with the points where it turns back moved on by some metres; None when there are none with room.
    fn back_off(&self, p: &[Point], further: f64) -> Option<Vec<Point>> {
        let mut out = p.to_vec();
        for i in 1..p.len() - 1 {
            let (u, w) = (unit(p[i - 1], p[i]), unit(p[i], p[i + 1]));
            if u[0] * w[0] + u[1] * w[1] < -0.5 {
                let x = [p[i][0] + further * u[0], p[i][1] + further * u[1]];
                if self.f.circle_room(x) >= self.f.config.margin {
                    out[i] = x;
                }
            }
        }
        (out != p).then_some(out)
    }

    /// The goal, after a point a straight run before it when the arrival direction is set and there is room.
    fn approach(&self, q: &Query, tangent: f64) -> Vec<Point> {
        let g = [q.goal.x, q.goal.y];
        if tangent.is_finite() {
            let len = APPROACH_METERS + q.arrive * q.arrive / (2.0 * self.f.config.max_accel);
            let a = [g[0] - len * cos(tangent), g[1] - len * sin(tangent)];
            if distance(g, [q.start.x, q.start.y]) > 2.0 * len && self.map.straight(&self.f, a, ALL, g, PoseMap::around(q.goal.heading)).is_some() {
                return vec![a, g];
            }
        }
        vec![g]
    }

    /// Without the points that hardly save anything: a curve is slower through several short steps than one long one.
    fn drop_small_steps(&self, route: &[Point], ends: &(u128, u128)) -> Vec<Point> {
        let mut p = route.to_vec();
        let mut i = 1;
        while i + 1 < p.len() {
            let from = if i == 1 { ends.0 } else { ALL };
            let to = if i + 2 == p.len() { ends.1 } else { ALL };
            let cost = |a: Point, from: u128, b: Point, to: u128| self.map.straight(&self.f, a, from, b, to).unwrap_or(f64::INFINITY);
            let short = distance(p[i - 1], p[i]).min(distance(p[i], p[i + 1])) < 1.0;
            if short && cost(p[i - 1], from, p[i + 1], to) < cost(p[i - 1], from, p[i], ALL) + cost(p[i], ALL, p[i + 1], to) + SMALL_STEP {
                p.remove(i);
                i = i.saturating_sub(1).max(1);
            } else {
                i += 1;
            }
        }
        p
    }

    /// Two corners turning the same way become the one where their outer edges meet, where that is free: a wide turn
    /// in place of several tight ones.
    fn merge_corners(&self, route: &[Point], ends: &(u128, u128)) -> Vec<Point> {
        let mut p = route.to_vec();
        let mut i = 1;
        while i + 2 < p.len() {
            let (a, b, c, d) = (p[i - 1], p[i], p[i + 1], p[i + 2]);
            let (u, w) = (unit(a, b), unit(c, d));
            let m = unit(b, c);
            let (t0, t1, whole) = (cross(u, m), cross(m, w), cross(u, w));
            if t0 * t1 > 0.0 && whole * t0 > 1e-6 {
                let k = cross([c[0] - b[0], c[1] - b[1]], w) / whole;
                let x = [b[0] + k * u[0], b[1] + k * u[1]];
                let from = if i == 1 { ends.0 } else { ALL };
                let to = if i + 3 == p.len() { ends.1 } else { ALL };
                let longer = distance(b, x) + distance(x, c) - distance(b, c);
                if k > 0.0 && longer < MERGE_METERS && self.free(a, from, x, ALL) && self.free(x, ALL, d, to) {
                    p[i] = x;
                    p.remove(i + 1);
                    i = i.saturating_sub(1).max(1);
                    continue;
                }
            }
            i += 1;
        }
        p
    }

    fn free(&self, a: Point, from: u128, b: Point, to: u128) -> bool {
        self.map.straight(&self.f, a, from, b, to).is_some_and(|c| c < 2.0 * distance(a, b))
    }

    /// Where the heading turns, for a curve. One turn over the whole path where that fits; else the least turning
    /// that stays in the headings the map allows, `inset` steps from their edges (None = the one turn regardless).
    fn turns(&self, shape: &Shape, q: &Query, delay: f64, inset: Option<usize>) -> Turns {
        let delay = delay.min(0.5 * shape.length);
        let once = vec![(delay, q.start.heading), (shape.length, q.start.heading + wrap(q.goal.heading - q.start.heading))];
        let Some(inset) = inset else { return once };
        let all = ALL;
        let mut at: Vec<(f64, u128)> = Vec::new();
        for (k, b) in shape.curves.iter().enumerate() {
            let long = shape.starts[k + 1] - shape.starts[k];
            let n = (long / HEADING_STEP).ceil().max(1.0) as usize;
            let mut s = shape.starts[k];
            for j in 0..n {
                let (u, next) = (j as f64 / n as f64, (j + 1) as f64 / n as f64);
                let mut m = self.map.headings(&self.f, bezier(b, u));
                for _ in 0..inset {
                    let less = m & (m << 1 | m >> (HEADINGS - 1)) & (m >> 1 | m << (HEADINGS - 1)) & all;
                    m = if less != 0 { less } else { m };
                }
                // open floor is one step, however long
                let n = at.len();
                if n >= 2 && m == ALL && at[n - 1].1 == ALL && at[n - 2].1 == ALL {
                    at[n - 1].0 = s;
                } else {
                    at.push((s, m));
                }
                s += arc(b, u, next);
            }
        }
        at.push((shape.length, all));
        at[0].1 = all;
        if at.iter().all(|a| a.1 == all) {
            return once;
        }
        // the turn starts at one of these points: the delay itself on open floor, else the next one after it
        let after = at.partition_point(|a| a.0 < delay);
        let delay = if after < at.len() - 1 && at[after].0 - delay < HEADING_STEP {
            at[after].0
        } else {
            at.insert(after, (delay, at[after - 1].1 & at[after].1));
            delay
        };
        let fits = |turns: &Turns, i: usize, j: usize| {
            let h = HeadingProfile::along(turns);
            (i..=j).all(|k| at[k].1 >> heading_index(h.at(at[k].0).radians) & 1 == 1)
        };
        if fits(&once, 0, at.len() - 1) {
            return once;
        }
        // shortest path over (place, heading), the cost being the square of the turning rate
        let n = at.len();
        let count = HEADINGS as i32;
        let (h0, h1) = (heading_index(q.start.heading), heading_index(q.goal.heading));
        let mut cost = [f32::INFINITY; HEADINGS];
        cost[h0] = 0.0;
        let mut came = vec![[0i8; HEADINGS]; n];
        for k in 1..n {
            let ds = (at[k].0 - at[k - 1].0).max(1e-4) as f32;
            let most = if at[k].0 <= delay { 0 } else { ((ds as f64 / HEADING_STEP * MOST_TURN).round() as i32).min(count / 2) };
            let least = cost.iter().copied().fold(f32::INFINITY, f32::min);
            let mut next = [f32::INFINITY; HEADINGS];
            for h in 0..HEADINGS {
                if at[k].1 >> h & 1 == 0 {
                    continue;
                }
                // nearest turns first: once turning alone costs more than the best, further turns do too
                let mut look = |t: i32| {
                    let c = cost[(h as i32 - t).rem_euclid(count) as usize] + (t * t) as f32 / ds;
                    if c < next[h] {
                        next[h] = c;
                        came[k][h] = t as i8;
                    }
                    (t * t) as f32 / ds + least < next[h]
                };
                look(0);
                for t in 1..=most {
                    let more = look(t);
                    look(-t);
                    if !more {
                        break;
                    }
                }
            }
            cost = next;
        }
        if !cost[h1].is_finite() {
            return once;
        }
        let mut steps = vec![0i32; n];
        let mut h = h1 as i32;
        let mut total = 0;
        for k in (1..n).rev() {
            steps[k] = i32::from(came[k][h as usize]);
            total += steps[k];
            h = (h - steps[k]).rem_euclid(count);
        }
        // radians along it, unwrapped, meeting the real headings at both ends
        let unit = 2.0 * PI / HEADINGS as f64;
        let (first, last) = (q.start.heading, q.goal.heading);
        let fix0 = wrap(first - heading_of(h0));
        let fix1 = wrap(last - heading_of(h1));
        let mut sum = 0;
        let mut radians: Vec<f64> = (0..n)
            .map(|k| {
                sum += steps[k];
                let t = k as f64 / (n - 1) as f64;
                first - fix0 + f64::from(sum) * unit + (1.0 - t) * fix0 + t * fix1
            })
            .collect();
        debug_assert_eq!(sum, total);
        // as few of those points as keep the smooth turns between them inside
        let mut keys = vec![at.iter().position(|a| a.0 >= delay).unwrap_or(0).min(n - 2), n - 1];
        radians[keys[0]] = first;
        loop {
            let turns: Turns = keys.iter().map(|k| (at[*k].0, radians[*k])).collect();
            let profile = HeadingProfile::along(&turns);
            let mut add = Vec::new();
            for w in keys.windows(2) {
                let off = |k: usize| (profile.at(at[k].0).radians - wrap(radians[k])).abs();
                let bad = (w[0] + 1..w[1]).any(|k| at[k].1 >> heading_index(profile.at(at[k].0).radians) & 1 == 0);
                if bad {
                    let far = |k: usize| { let o = off(k); o.min(2.0 * PI - o) };
                    add.extend((w[0] + 1..w[1]).max_by(|a, b| far(*a).total_cmp(&far(*b))));
                }
            }
            if add.is_empty() {
                return turns;
            }
            keys.extend(add);
            keys.sort_unstable();
        }
    }

    /// Rounds the polygon's corners, tightening those that come too close, and keeps the result if it is among the
    /// best. True when it is clear. Tries one turn over the whole path first, then turning where there is room. `delay` holds the heading at the start; `first` is the first corner's size to begin with.
    fn fit(&self, p: &[Point], q: &Query, delay: f64, first: f64, choose: bool, best: &mut Vec<Draft>) -> bool {
        if q.fits_left.get() == 0 {
            return false;
        }
        q.fits_left.set(q.fits_left.get() - 1);
        if best.first().is_some_and(|b| b.rank == 0) {
            q.fits_left.set(q.fits_left.get().min(MORE_FITS));
        }
        let mut size = vec![1.0; p.len() - 2];
        if let Some(s) = size.first_mut() {
            *s = first;
        }
        let mut tightenings = 0;
        let mut inset = 0;
        loop {
            let shape = Shape::new(p, &size, q.reaction());
            let length = shape.length;
            if !(length > 0.0) || !length.is_finite() {
                return false;
            }
            // even flat out it would be slower than the best so far
            if best.first().is_some_and(|b| b.rank == 0 && self.quickest(length, q) >= b.time) {
                return true;
            }
            let turns = self.turns(&shape, q, delay, choose.then_some(inset));
            let (mut min_clearance, close) = self.too_close(&shape, &turns, q, false);
            if choose && !close.is_empty() && turns.len() > 2 && inset < 2 {
                inset += 1; // the map is only as fine as its cells: stay further from the headings that don't fit
                continue;
            }
            let (most, by) = if choose { (CHOOSING_TIGHTENINGS, CHOOSING_TIGHTEN) } else { (MAX_TIGHTENINGS, TIGHTEN) };
            if tightenings < most && !close.is_empty() && !close.contains(&None) {
                for c in close.iter().flatten() {
                    size[*c] *= by;
                }
                tightenings += 1;
                continue;
            }
            let clear = close.is_empty();
            if !clear && !choose {
                return false;
            }
            if !clear {
                if best.first().is_some_and(|b| b.rank <= 1) {
                    return false;
                }
                min_clearance = self.too_close(&shape, &turns, q, true).0;
            }
            let (time, start_speed) = self.estimate(&shape, &turns, q);
            let rank = match (clear, start_speed >= q.speed - START_SPEED_SLACK) {
                (true, true) => 0,
                (true, false) => 1,
                _ if min_clearance >= 0.0 => 2,
                _ => 3,
            };
            let d = Draft { polygon: p.to_vec(), shape, turns, clear, min_clearance, rank, time, start_speed, tightenings };
            let place = best.partition_point(|b| {
                if d.rank != b.rank { b.rank < d.rank } else if d.rank == 3 { b.min_clearance >= d.min_clearance } else if d.rank == 1 { b.start_speed >= d.start_speed } else { b.time <= d.time }
            });
            best.insert(place, d);
            best.truncate(KEPT);
            return clear;
        }
    }

    /// The same with [`WIDE_MARGIN`], for a few tries.
    fn wide_first(&self, q: &Query) -> Option<Query> {
        let room = |p: Pose| self.f.clearance_at(p).min(WIDE_MARGIN);
        (q.need < WIDE_MARGIN && q.start_accel <= self.f.config.max_accel)
            .then(|| Query { need: WIDE_MARGIN, room: (room(q.start), room(q.goal)), fits_left: Cell::new(WIDE_FITS), ..q.clone() })
    }

    /// The curves the start may brake hard on, when it does: those that begin within the usual stopping distance.
    fn hard_curves(&self, shape: &Shape, q: &Query) -> Option<usize> {
        let usual = self.f.config.max_accel;
        (q.start_accel > usual).then(|| shape.starts.partition_point(|s| *s < q.speed * q.speed / (2.0 * usual)).min(shape.curves.len()))
    }

    /// A quick speed plan: the time, and the speed it can start at.
    fn estimate(&self, shape: &Shape, turns: &Turns, q: &Query) -> (f64, f64) {
        let r = &self.f.robot;
        let (grip, lever) = (r.traction(), r.spin_lever());
        let (spin_cap, spin_accel) = (r.spin_cap(), r.planned_spin_accel());
        let heading = HeadingProfile::along(turns);
        // (metres to the next point, speed cap, curvature, heading per metre and per metre²)
        let mut points: Vec<(f64, f64, f64, f64, f64)> = Vec::with_capacity(96);
        let mut starts: Vec<f64> = Vec::with_capacity(96);
        for (k, b) in shape.curves.iter().enumerate() {
            let long = shape.starts[k + 1] - shape.starts[k];
            let least = if shape.owner[k].is_some() { 12.0 } else { 2.0 };
            let n = (long / ESTIMATE_STEP).ceil().max(least);
            let stop = shape.owner[k].map(|_| sharpest(b)).filter(|c| is_hairpin(b, c.1)).map(|c| (c.0 * n).round() as usize);
            let mut s = shape.starts[k];
            for j in 0..n as usize + usize::from(k + 1 == shape.curves.len()) {
                let u = j as f64 / n;
                let ds = if j < n as usize { arc(b, u, u + 1.0 / n) } else { 0.0 };
                let bend = if shape.owner[k].is_some() { curvature(b, u) } else { 0.0 };
                let h = heading.at(s);
                let (spin, spin_bend) = (h.per_meter.abs(), h.per_meter_squared.abs());
                let mut cap = self.f.config.max_speed.min(r.wheel_speed_cap() / (1.0 + r.module_radius * spin));
                cap = cap.min(spin_cap / spin.max(1e-9)).min((spin_accel / spin_bend.max(1e-9)).sqrt());
                cap = cap.min((grip / (bend + lever * spin_bend).max(1e-9)).sqrt().max(SLOWEST));
                if stop == Some(j) {
                    cap = 0.0;
                }
                points.push((ds, cap, bend, spin, spin_bend));
                starts.push(s);
                s += ds;
            }
        }
        let hard = self.hard_curves(shape, q).map_or(0.0, |k| shape.starts[k]);
        let step = |v: f64, i: usize, ds: f64| {
            let (_, _, bend, spin, spin_bend) = points[i];
            let most = if starts[i] < hard { q.start_accel } else { self.f.config.max_accel };
            let v2 = v * v;
            let along = ((grip - lever * v2 * spin_bend).powi(2) - (v2 * bend).powi(2)).max(0.0).sqrt() / (1.0 + lever * spin);
            let a = most.min(along).min((spin_accel - v2 * spin_bend).max(0.0) / spin.max(1e-9));
            (v2 + 2.0 * a * ds).sqrt()
        };
        let n = points.len();
        let mut v = vec![0.0; n];
        v[n - 1] = q.arrive.min(points[n - 1].1);
        for i in (0..n - 1).rev() {
            v[i] = step(v[i + 1], i + 1, points[i].0).min(points[i].1);
        }
        let start = v[0].min(q.speed);
        v[0] = start;
        let mut time = 0.0;
        for i in 0..n - 1 {
            v[i + 1] = v[i + 1].min(step(v[i], i, points[i].0));
            time += 2.0 * points[i].0 / (v[i] + v[i + 1]).max(1e-3);
        }
        (time, start)
    }

    /// The least time any path this long can take: full acceleration, then full braking.
    fn quickest(&self, length: f64, q: &Query) -> f64 {
        let (a, top) = (q.start_accel, self.f.config.max_speed);
        let peak = (a * length + 0.5 * (q.speed * q.speed + q.arrive * q.arrive)).sqrt().min(top);
        let ramps = ((2.0 * peak * peak - q.speed * q.speed - q.arrive * q.arrive) / (2.0 * a)).min(length);
        ((2.0 * peak - q.speed - q.arrive) / a).max(0.0) + (length - ramps).max(0.0) / top
    }

    fn path(&self, shape: &Shape, turns: &Turns, q: &Query) -> Result<Path, PathError> {
        let mut geometry = PathGeometry::from_spline(QuinticSpline::from_beziers(&shape.curves));
        let mut spec = self.corner_spec(&shape.curves, q, turns);
        let last = shape.curves.len();
        let mut zone = |from: usize, to: usize, max_speed: f64, max_accel: f64| {
            spec.constraint_zones.push(ConstraintZone { from_waypoint: from as f64, to_waypoint: to as f64, max_speed, max_accel });
        };
        for (k, b) in shape.curves.iter().enumerate().filter(|c| shape.owner[c.0].is_some()) {
            let (u, bend) = sharpest(b);
            if is_hairpin(b, bend) {
                let n = 32.0 * u;
                geometry.add_cusp(geometry.waypoint_s(k) + (0..n as usize).map(|j| arc(b, j as f64 / 32.0, (j + 1) as f64 / 32.0)).sum::<f64>());
            } else if shape.starts[k + 1] - shape.starts[k] < SHORT_CORNER {
                zone(k, k + 1, (self.f.robot.traction() / bend.max(1e-9)).sqrt().max(SLOWEST), f64::INFINITY);
            }
        }
        if let Some(k) = self.hard_curves(shape, q) {
            if k < last {
                zone(k, last, f64::INFINITY, self.f.config.max_accel);
            }
            spec.max_accel = q.start_accel;
        }
        let heading = HeadingProfile::build(&geometry, &spec.rotation_targets, &[], HeadingMode::Hold);
        Path::from_parts(spec, geometry, heading, &self.f.robot, DEFAULT_GRID_METERS)
    }

    fn corner_spec(&self, curves: &[[Point; 6]], q: &Query, turns: &Turns) -> PathSpec {
        let mut waypoints: Vec<Waypoint> = curves.iter().map(|c| Waypoint::new(c[0][0], c[0][1], f64::NAN)).collect();
        waypoints.push(Waypoint::new(q.goal.x, q.goal.y, f64::NAN));
        PathSpec {
            rotation_targets: turns.iter().map(|t| RotationTarget { at: Place::Meters(t.0), heading: t.1 }).collect(),
            waypoints,
            face_point_zones: Vec::new(),
            constraint_zones: Vec::new(),
            max_speed: self.f.config.max_speed,
            max_accel: self.f.config.max_accel,
            start_speed: q.speed,
            end_speed: q.arrive,
            heading_mode: HeadingMode::Hold,
        }
    }

    /// Sweeps the path for corners that come too close (None = a straight does), and the smallest signed clearance
    /// seen. Until it first has the margin, a path may be as close as its start; the same at the goal. Where there is
    /// room it steps as far as the outline can move without using it up. Unless `full` it stops at a straight that is
    /// too close, which no tightening helps, and leaves a corner at its first bad point.
    fn too_close(&self, shape: &Shape, turns: &Turns, q: &Query, full: bool) -> (f64, Vec<Option<usize>>) {
        let need = q.need;
        let outline = Outline::new(&self.f.config.footprint);
        let heading = HeadingProfile::along(turns);
        // the most the outline moves per metre, along and round, and how far on that holds
        let travel = |s: f64| {
            let k = turns.partition_point(|t| t.0 <= s);
            if k == 0 || k == turns.len() {
                return (1.0, turns.get(k).map_or(f64::INFINITY, |t| t.0 - s));
            }
            let (a, b) = (turns[k - 1], turns[k]);
            // a smooth turn peaks at 15/8 of its mean rate, and a little more when it is entered turning
            (1.0 + outline.reach * (b.1 - a.1).abs() * 2.2 / (b.0 - a.0), b.0 - s)
        };
        let clearance = |p: Point, th: f64| {
            let (sn, c) = sin_cos(th);
            let o = outline.at(p[0], p[1], sn, c);
            let room = self.f.room(p, &o, outline.reach, need + FINE);
            if room >= need { room } else { self.f.signed_clearance(p, &o, need) }
        };
        let (at_start, at_goal) = (q.room.0 - 2e-3, q.room.1 - 2e-3);
        let mut left_start = false;
        let mut min = f64::INFINITY;
        let mut close: Vec<Option<usize>> = Vec::new();
        // no closer than the goal, so fine if the path never has the margin again
        let mut maybe: Vec<Option<usize>> = Vec::new();
        for (k, b) in shape.curves.iter().enumerate() {
            let owner = shape.owner[k];
            let fastest = 5.0 * b.windows(2).map(|w| distance(w[0], w[1])).fold(0.0, f64::max);
            let (mut u, mut s) = (0.0, shape.starts[k]);
            loop {
                let p = bezier(b, u);
                let least = self.map.least_room(p);
                let c = if least >= need + PLENTY { least } else { clearance(p, heading.at(s).radians) };
                min = min.min(c);
                if c >= need {
                    left_start = true;
                    for m in maybe.drain(..) {
                        if !close.contains(&m) {
                            close.push(m);
                        }
                    }
                } else if left_start || c < at_start {
                    let list = if c >= at_goal { &mut maybe } else { &mut close };
                    if !list.contains(&owner) {
                        list.push(owner);
                    }
                }
                if !full && close.contains(&None) {
                    return (min, close);
                }
                if u >= 1.0 || (!full && close.contains(&owner)) {
                    break;
                }
                let (rate, holds) = travel(s);
                let step = ((c - need).max(self.f.config.check_step) / rate).min(holds + 1e-4);
                let next = (u + step / fastest).min(1.0);
                s += arc(b, u, next);
                u = next;
            }
        }
        (min, close)
    }
}

impl Pathfinder {
    /// Metres to spare round a circle that holds the outline at any heading; negative when it doesn't fit.
    pub(crate) fn circle_room(&self, p: Point) -> f64 {
        let walls = (self.field.length / 2.0 - p[0].abs()).min(self.field.width / 2.0 - p[1].abs());
        let near = self.field.obstacles.iter().fold(walls, |best, o| {
            if distance(p, [o.cx, o.cy]) - o.radius >= best {
                return best;
            }
            if o.contains_strictly(p[0], p[1]) { best.min(0.0) } else { best.min(distance(p, o.nearest_boundary_point(p[0], p[1]))) }
        });
        near - self.config.footprint.reach()
    }

    /// Never more than the outline's clearance, and cheap. Under `fine` it looks closer, for a better bound.
    fn room(&self, p: Point, q: &[Point; 4], reach: f64, fine: f64) -> f64 {
        let walls = q.iter().fold(f64::INFINITY, |m, c| m.min(self.field.length / 2.0 - c[0].abs()).min(self.field.width / 2.0 - c[1].abs()));
        self.field.obstacles.iter().fold(walls, |best, o| {
            let near = distance(p, [o.cx, o.cy]) - o.radius - reach;
            if near >= best {
                return best;
            }
            let room = near.max(o.separation(q));
            best.min(if room < fine.min(best) { o.gap_from(q, room) } else { room })
        })
    }

    /// Exact below `enough`, otherwise only at least that; minus the overlap depth where the outline hits.
    fn signed_clearance(&self, p: Point, q: &[Point; 4], enough: f64) -> f64 {
        let d = self.clearance(p, q, self.config.footprint.reach(), enough);
        if d != 0.0 {
            return d;
        }
        self.field.obstacles.iter().map(|o| o.gap(q)).fold(0.0, f64::min)
    }

    /// The length of the route between two poses, through the free points nearest them.
    pub fn route_length(&self, start: Pose, goal: Pose) -> f64 {
        let (a, b) = ([start.x, start.y], [goal.x, goal.y]);
        let (Some(s), Some(g)) = (self.snap(a), self.snap(b)) else { return f64::INFINITY };
        let inner = self.shortest_route(s, g).map_or(f64::INFINITY, |r| r.windows(2).map(|w| distance(w[0], w[1])).sum());
        distance(a, s) + inner + distance(g, b)
    }

    /// The signed clearance of the robot standing at a pose.
    pub fn clearance_at(&self, p: Pose) -> f64 {
        let q = Outline::new(&self.config.footprint).at(p.x, p.y, sin(p.heading), cos(p.heading));
        self.signed_clearance([p.x, p.y], &q, f64::INFINITY)
    }

    /// The smallest signed clearance along any path, every centimetre: a check that shares no skipped stretches
    /// with either planner.
    pub fn check(&self, path: &Path) -> f64 {
        let outline = Outline::new(&self.config.footprint);
        let n = ((path.length_meters() / 0.01).ceil() as usize + 1).max(200); // a turn on the spot is 1 mm long
        (0..n)
            .map(|k| {
                let p = path.sample(path.length_meters() * k as f64 / (n - 1) as f64);
                self.signed_clearance([p.x, p.y], &outline.at(p.x, p.y, sin(p.heading), cos(p.heading)), f64::INFINITY)
            })
            .fold(f64::INFINITY, f64::min)
    }
}

/// The curves round the polygon, and which corner each belongs to (None = a straight).
/// `straight_first`: metres the first corner leaves straight, if its edge has them.
fn curves(p: &[Point], size: &[f64], straight_first: f64) -> (Vec<[Point; 6]>, Vec<Option<usize>>) {
    let corners = size.len();
    let edge: Vec<f64> = p.windows(2).map(|w| distance(w[0], w[1])).collect();
    let dir: Vec<Point> = p.windows(2).map(|w| unit(w[0], w[1])).collect();
    // tan(half the turn): edges between two corners are shared so that both get the same radius
    let bend: Vec<f64> = (0..corners)
        .map(|i| {
            let (s, c) = (cross(dir[i], dir[i + 1]).abs(), dir[i][0] * dir[i + 1][0] + dir[i][1] * dir[i + 1][1]);
            (s / (1.0 + c).max(1e-3)).clamp(0.05, 5.0)
        })
        .collect();
    let mut out = Vec::new();
    let mut owner = Vec::new();
    let mut at = p[0];
    let straight = |out: &mut Vec<[Point; 6]>, owner: &mut Vec<Option<usize>>, a: Point, b: Point| {
        if distance(a, b) > 1e-6 {
            let k = |t: f64| [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
            out.push([a, k(0.2), k(0.4), k(0.6), k(0.8), b]);
            owner.push(None);
        }
    };
    for i in 0..corners {
        let before = if i == 0 { (edge[0] - straight_first).max(0.2 * edge[0]) } else { edge[i] * bend[i] / (bend[i] + bend[i - 1]) };
        let after = if i + 1 == corners { edge[i + 1] } else { edge[i + 1] * bend[i] / (bend[i] + bend[i + 1]) };
        let (la, lb) = (size[i] * before.min(2.5 * after), size[i] * after.min(2.5 * before));
        let c = p[i + 1];
        let on = |d: Point, l: f64, t: f64| [c[0] + d[0] * l * (1.0 - t), c[1] + d[1] * l * (1.0 - t)];
        let back = [-dir[i][0], -dir[i][1]];
        let a = on(back, la, 0.0);
        let b = on(dir[i + 1], lb, 0.0);
        straight(&mut out, &mut owner, at, a);
        out.push([a, on(back, la, NEAR), on(back, la, FAR), on(dir[i + 1], lb, FAR), on(dir[i + 1], lb, NEAR), b]);
        owner.push(Some(i));
        at = b;
    }
    straight(&mut out, &mut owner, at, p[p.len() - 1]);
    (out, owner)
}

/// Without repeated points and corners that don't turn.
fn tidy(p: &[Point]) -> Vec<Point> {
    let mut out: Vec<Point> = Vec::with_capacity(p.len());
    for &q in p {
        if out.last().is_some_and(|l| distance(*l, q) < 1e-6) {
            continue;
        }
        while out.len() >= 2 {
            let (a, b) = (out[out.len() - 2], out[out.len() - 1]);
            let (u, w) = (unit(a, b), unit(b, q));
            if cross(u, w).abs() < 1e-9 && u[0] * w[0] + u[1] * w[1] > 0.0 {
                out.pop();
            } else {
                break;
            }
        }
        out.push(q);
    }
    out
}

fn unit(a: Point, b: Point) -> Point {
    let d = distance(a, b);
    [(b[0] - a[0]) / d, (b[1] - a[1]) / d]
}

fn cross(a: Point, b: Point) -> f64 {
    a[0] * b[1] - a[1] * b[0]
}
