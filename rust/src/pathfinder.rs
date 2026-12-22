//! Plans round the field's obstacles during a match: grow the obstacles, search the visibility graph, smooth the
//! route into a path whose swept bumpers keep the margin. The steps are explained in Java's `Pathfinder`.

use crate::geometry::{GeometrySample, PathGeometry};
use crate::heading::HeadingProfile;
use crate::maths::{atan2, cos, hypot, sin, wrap};
use crate::path::{HeadingMode, Path, PathSpec, Place, RotationTarget, Waypoint};
use crate::polygon::{ConvexPolygon, EPS};
use crate::profile::DEFAULT_GRID_METERS;
use crate::robot::RobotConfig;
use crate::PathError;
use std::f64::consts::PI;

/// A straight approach this long (plus the braking distance) ends a route with a set direction.
const APPROACH_METERS: f64 = 0.5;
/// How much further than the shortfall a waypoint is pushed off what it is too close to.
const PUSH_SLACK_METERS: f64 = 0.02;

pub(crate) type Point = [f64; 2];

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pose {
    pub x: f64,
    pub y: f64,
    pub heading: f64,
}

/// The robot's outline from its centre, metres.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Footprint {
    pub front: f64,
    pub back: f64,
    pub left: f64,
    pub right: f64,
}

impl Footprint {
    pub fn bumpers(length: f64, width: f64) -> Self {
        Self { front: length / 2.0, back: length / 2.0, left: width / 2.0, right: width / 2.0 }
    }

    pub(crate) fn reach(&self) -> f64 {
        hypot(2.0 * self.front.max(self.back), 2.0 * self.left.max(self.right)) / 2.0
    }

    fn longer_than_wide(&self) -> bool {
        ((self.front + self.back) - (self.left + self.right)).abs() > 1e-9
    }
}

/// The field, centred on the origin, and its obstacles.
#[derive(Debug, Clone)]
pub struct FieldMap {
    pub length: f64,
    pub width: f64,
    pub obstacles: Vec<ConvexPolygon>,
}

#[derive(Debug, Clone, Copy)]
pub struct PlannerConfig {
    pub bumper_length: f64,
    pub bumper_width: f64,
    pub margin: f64,
    pub arc_step: f64,
    pub max_refits: u32,
    pub check_step: f64,
    pub max_speed: f64,
    pub max_accel: f64,
    pub footprint: Footprint,
}

impl Default for PlannerConfig {
    fn default() -> Self {
        Self {
            bumper_length: 0.85,
            bumper_width: 0.85,
            margin: 0.05,
            arc_step: 30f64.to_radians(),
            max_refits: 8,
            check_step: 0.02,
            max_speed: 4.0,
            max_accel: 6.0,
            footprint: Footprint::bumpers(0.85, 0.85),
        }
    }
}

/// A plan and how it was made.
#[derive(Debug, Clone)]
pub struct Planned {
    pub path: Path,
    pub waypoints: Vec<Point>,
    pub route_length: f64,
    pub refits: u32,
    /// The swept outline keeps the margin all the way.
    pub clear: bool,
    pub min_clearance: f64,
}

#[derive(Debug, Clone)]
pub struct PlanResult {
    pub plan: Result<Planned, PathError>,
    pub straight_line: f64,
    pub start_snap: f64,
    pub goal_snap: f64,
}

impl PlanResult {
    fn failed(why: &str) -> Self {
        Self {
            plan: Err(PathError(why.into())),
            straight_line: f64::NAN,
            start_snap: f64::NAN,
            goal_snap: f64::NAN,
        }
    }

    fn is_clear(&self) -> bool {
        self.plan.as_ref().is_ok_and(|p| p.clear)
    }
}

#[derive(Debug, Clone)]
pub struct Pathfinder {
    pub(crate) field: FieldMap,
    pub(crate) robot: RobotConfig,
    pub(crate) config: PlannerConfig,
    grown: Vec<ConvexPolygon>,
    /// How far from the field's centre the robot's centre may be, x and y.
    limit: Point,
    nodes: Vec<Point>,
    /// Straight-line length between visible nodes (n × n), +∞ where blocked.
    edge: Vec<f64>,
    /// The same outline over a graph grown by the bumpers only, when the outline reaches further.
    bumper_graph: Option<Box<Pathfinder>>,
}

/// A route corner on its way to being a waypoint; heading NaN = none.
#[derive(Debug, Clone, Copy)]
struct Corner {
    p: Point,
    heading: f64,
}

struct Ends {
    start_tangent: f64,
    start_speed: f64,
    start_heading: f64,
    goal_heading: f64,
    end_tangent: f64,
    end_speed: f64,
    start_snapped: bool,
    goal_snapped: bool,
}

struct Smoothed {
    spec: PathSpec,
    geometry: PathGeometry,
    heading: HeadingProfile,
    sweep: Sweep,
    refits: u32,
}

struct Sweep {
    min_clearance: f64,
    /// Metres along the path at the worst point of each stretch that comes too close.
    violations: Vec<f64>,
}

impl Pathfinder {
    pub fn new(field: FieldMap, robot: RobotConfig, config: PlannerConfig) -> Result<Self, PathError> {
        let c = &config;
        let ok = [field.length, field.width, c.bumper_length, c.bumper_width, c.arc_step, c.check_step, c.max_speed, c.max_accel]
            .iter()
            .all(|v| *v > 0.0)
            && c.margin >= 0.0
            && c.arc_step <= PI / 2.0
            && c.footprint.reach().is_finite();
        if !ok {
            return Err(PathError("bad field or planner settings".into()));
        }
        robot.validate()?;
        let grow = c.footprint.reach() + c.margin;
        let bumper_grow = hypot(c.bumper_length, c.bumper_width) / 2.0 + c.margin;
        let mut planner = Self::with_growth(field.clone(), robot, config, grow)?;
        if bumper_grow < grow {
            planner.bumper_graph = Some(Box::new(Self::with_growth(field, robot, config, bumper_grow)?));
        }
        Ok(planner)
    }

    fn with_growth(field: FieldMap, robot: RobotConfig, config: PlannerConfig, r: f64) -> Result<Self, PathError> {
        let grown: Option<Vec<_>> = field.obstacles.iter().map(|p| p.grow(r, config.arc_step)).collect();
        let grown = grown.ok_or_else(|| PathError("an obstacle could not be grown".into()))?;
        let limit = [field.length / 2.0 - r, field.width / 2.0 - r];
        let mut out = Self { field, robot, config, grown, limit, nodes: Vec::new(), edge: Vec::new(), bumper_graph: None };
        let nodes: Vec<Point> = out.grown.iter().flat_map(|p| p.points()).copied().filter(|p| out.is_free(*p)).collect();
        let n = nodes.len();
        let mut edge = vec![f64::INFINITY; n * n];
        for i in 0..n {
            edge[i * n + i] = 0.0;
            for j in i + 1..n {
                if out.visible(nodes[i], nodes[j]) {
                    let d = distance(nodes[i], nodes[j]);
                    edge[i * n + j] = d;
                    edge[j * n + i] = d;
                }
            }
        }
        out.nodes = nodes;
        out.edge = edge;
        Ok(out)
    }

    pub fn grown_obstacles(&self) -> &[ConvexPolygon] {
        &self.grown
    }

    pub fn node_count(&self) -> usize {
        self.nodes.len()
    }

    /// A robot centre here is outside every grown obstacle and inside the moved-in walls.
    pub fn is_free(&self, p: Point) -> bool {
        p[0].abs() <= self.limit[0] + EPS
            && p[1].abs() <= self.limit[1] + EPS
            && !self.grown.iter().any(|o| o.contains_strictly(p[0], p[1]))
    }

    pub(crate) fn visible(&self, a: Point, b: Point) -> bool {
        !self.grown.iter().any(|o| o.blocks_segment(a, b))
    }

    /// Plans from the robot's pose and field velocity to `goal`, arriving at `end_speed` in the direction
    /// `end_tangent` (NaN = whatever the route gives).
    pub fn plan(&self, start: Pose, velocity: Point, goal: Pose, end_speed: f64, end_tangent: f64) -> PlanResult {
        let numbers = [start.x, start.y, start.heading, velocity[0], velocity[1], goal.x, goal.y, goal.heading, end_speed];
        if numbers.iter().any(|v| !v.is_finite()) {
            return PlanResult::failed("the start, goal, velocity and end speed must be finite");
        }
        let r = self.plan_here(start, velocity, goal, end_speed, end_tangent);
        let Some(bumpers) = self.bumper_graph.as_ref().filter(|_| !r.is_clear()) else {
            return r;
        };
        // no route, or no clear one, with the outline's reach grown in: try the bumpers' graph
        let b = bumpers.plan_here(start, velocity, goal, end_speed, end_tangent);
        if b.is_clear() || (b.plan.is_ok() && r.plan.is_err()) { b } else { r }
    }

    fn plan_here(&self, start: Pose, velocity: Point, goal: Pose, end_speed: f64, end_tangent: f64) -> PlanResult {
        let (from, to) = ([start.x, start.y], [goal.x, goal.y]);
        // 1. snap a start or goal that is too close to something out to the nearest free point
        let (Some(s), Some(g)) = (self.snap(from), self.snap(to)) else {
            return PlanResult::failed("no free point on the field");
        };
        let start_snap = distance(s, from);
        let goal_snap = distance(g, to);
        let (start_snapped, goal_snapped) = (start_snap > 1e-9, goal_snap > 1e-9);
        let arrive = end_speed.max(0.0).min(self.config.max_speed);

        // 2. the shortest route
        let route = self.route(s, g, arrive, end_tangent, goal_snapped);
        let mut out = PlanResult {
            plan: Err(PathError("no route between the start and the goal".into())),
            straight_line: distance(to, from),
            start_snap,
            goal_snap,
        };
        let Some((route, end_direction)) = route else {
            return out;
        };

        // 3. its corners become waypoints, from where the robot really is to where the goal really is
        let mut pts = Vec::with_capacity(route.len() + 2);
        if start_snapped {
            pts.push(from);
        }
        pts.extend(route);
        if goal_snapped {
            pts.push(to);
        }
        let corners: Vec<Corner> = dedupe(&pts).into_iter().map(|p| Corner { p, heading: f64::NAN }).collect();
        let route_length = corners.windows(2).map(|w| distance(w[0].p, w[1].p)).sum();

        // 4. smooth, and check the swept outline
        let v = hypot(velocity[0], velocity[1]);
        let moving = v > 0.1;
        let ends = Ends {
            start_tangent: if moving { atan2(velocity[1], velocity[0]) } else { f64::NAN },
            start_speed: if moving { v.min(self.config.max_speed) } else { 0.0 },
            start_heading: start.heading,
            goal_heading: goal.heading,
            end_tangent: end_direction,
            end_speed: arrive,
            start_snapped,
            goal_snapped,
        };
        let mut used = corners.clone();
        let mut smoothed = match self.smooth(&mut used, &ends, false) {
            Ok(x) => x,
            Err(e) => {
                out.plan = Err(e);
                return out;
            }
        };
        if !smoothed.sweep.violations.is_empty() && self.config.footprint.longer_than_wide() {
            // a long outline that can't get through as blended: again, turning its narrow side across
            let mut turned_pts = corners;
            if let Ok(turned) = self.smooth(&mut turned_pts, &ends, true) {
                if turned.sweep.violations.is_empty() {
                    smoothed = turned;
                    used = turned_pts;
                }
            }
        }

        // 5. the same speed plan as a drawn path, on the curve just checked
        let Smoothed { spec, geometry, heading, sweep, refits } = smoothed;
        out.plan = Path::from_parts(spec, geometry, heading, &self.robot, DEFAULT_GRID_METERS).map(|path| Planned {
            path,
            waypoints: used.iter().map(|c| c.p).collect(),
            route_length,
            refits,
            clear: sweep.violations.is_empty(),
            min_clearance: sweep.min_clearance,
        });
        out
    }

    /// Step 2: the route's points and the direction it must arrive in (NaN = free).
    pub(crate) fn route(&self, s: Point, g: Point, arrive: f64, end_tangent: f64, goal_snapped: bool) -> Option<(Vec<Point>, f64)> {
        if end_tangent.is_finite() && !goal_snapped {
            let len = APPROACH_METERS + arrive * arrive / (2.0 * self.config.max_accel);
            let a = [g[0] - len * cos(end_tangent), g[1] - len * sin(end_tangent)];
            if distance(g, s) > 2.0 * len && self.is_free(a) && self.visible(a, g) {
                if let Some(mut points) = self.shortest_route(s, a) {
                    points.push(g);
                    return Some((points, end_tangent));
                }
            }
        }
        self.shortest_route(s, g).map(|p| (p, f64::NAN))
    }

    /// Step 4: fit, sweep, and add a waypoint wherever it comes too close, up to `max_refits` times.
    fn smooth(&self, pts: &mut Vec<Corner>, ends: &Ends, turn: bool) -> Result<Smoothed, PathError> {
        let mut refits = 0;
        loop {
            let spec = self.spec(pts, ends).pure_rotation();
            let geometry = PathGeometry::build(&spec.waypoints, f64::NAN)?;
            let heading = HeadingProfile::build(&geometry, &spec.rotation_targets, &[], HeadingMode::Hold);
            let skip_start = if ends.start_snapped { geometry.waypoint_s(1) } else { 0.0 };
            let skip_end = if ends.goal_snapped { geometry.waypoint_s(pts.len() - 2) } else { geometry.length_meters() };
            let sweep = self.sweep(&geometry, &heading, skip_start, skip_end);
            if sweep.violations.is_empty() || refits >= self.config.max_refits {
                return Ok(Smoothed { spec, geometry, heading, sweep, refits });
            }
            refits += 1;
            self.add_waypoints_under(&sweep.violations, &geometry, &heading, pts, turn);
        }
    }

    /// One new waypoint per stretch that came too close, on the route under its worst point.
    fn add_waypoints_under(&self, violations: &[f64], geometry: &PathGeometry, heading: &HeadingProfile,
        pts: &mut Vec<Corner>, turn: bool) {
        let mut inserts: Vec<(usize, Corner)> = violations
            .iter()
            .map(|&sv| {
                let seg = (1..pts.len()).find(|&i| sv <= geometry.waypoint_s(i)).map_or(pts.len() - 2, |i| i - 1);
                let (a, b) = (pts[seg].p, pts[seg + 1].p);
                let here = geometry.sample(sv);
                let (ex, ey) = (b[0] - a[0], b[1] - a[1]);
                let len = hypot(ex, ey);
                let min_t = (0.05 / len).min(0.5);
                let t = ((here.x - a[0]) * ex + (here.y - a[1]) * ey) / (len * len);
                let t = t.min(1.0 - min_t).max(min_t);
                let mut th = heading.sample(&here).radians;
                if turn {
                    th = self.narrow_side_across(&here, th);
                }
                let p = self.clear_of([a[0] + t * ex, a[1] + t * ey], th);
                (seg, Corner { p, heading: if turn { th } else { f64::NAN } })
            })
            .collect();
        inserts.sort_by_key(|i| std::cmp::Reverse(i.0)); // back to front keeps indices valid
        let mut last = usize::MAX;
        for (seg, corner) in inserts {
            if seg != last {
                last = seg;
                pts.insert(seg + 1, corner);
            }
        }
    }

    /// The heading nearest `th` that puts the outline's narrow side across the direction of travel.
    fn narrow_side_across(&self, p: &GeometrySample, th: f64) -> f64 {
        let f = &self.config.footprint;
        let travel = atan2(p.tangent_y, p.tangent_x);
        let along = if f.front + f.back >= f.left + f.right { travel } else { travel + PI / 2.0 };
        let a = wrap(along - th);
        let b = wrap(along + PI - th);
        th + if a.abs() <= b.abs() { a } else { b }
    }

    /// The point itself when the outline there keeps the margin, else pushed off what it is closest to.
    fn clear_of(&self, p: Point, th: f64) -> Point {
        let need = self.config.margin;
        let outline = Outline::new(&self.config.footprint);
        let (sn, c) = (sin(th), cos(th));
        let q = outline.at(p[0], p[1], sn, c);
        if self.clearance(p, &q, outline.reach, f64::INFINITY) >= need - 1e-9 {
            return p;
        }
        let (half_l, half_w) = (self.field.length / 2.0, self.field.width / 2.0);
        let low = |k: usize| q.iter().fold(f64::INFINITY, |m, c| m.min(c[k]));
        let high = |k: usize| q.iter().fold(f64::NEG_INFINITY, |m, c| m.max(c[k]));
        let walls = [(half_l - high(0), [-1.0, 0.0]), (low(0) + half_l, [1.0, 0.0]),
            (half_w - high(1), [0.0, -1.0]), (low(1) + half_w, [0.0, 1.0])];
        let mut best = f64::INFINITY;
        let mut away = [0.0; 2];
        let mut sep = 0.0;
        for (gap, dir) in walls {
            if gap < best {
                (best, away, sep) = (gap, dir, gap);
            }
        }
        for o in &self.field.obstacles {
            let gap = o.distance_to_quad(&q);
            if gap >= best {
                continue;
            }
            let nb = o.nearest_boundary_point(p[0], p[1]);
            let mut u = [p[0] - nb[0], p[1] - nb[1]];
            let mut len = hypot(u[0], u[1]);
            if len < 1e-9 {
                u = [p[0] - o.cx, p[1] - o.cy]; // on the boundary: away from the obstacle's centre
                len = hypot(u[0], u[1]);
            }
            if len < 1e-9 {
                continue;
            }
            u = [u[0] / len, u[1] / len];
            let lo = q.iter().fold(f64::INFINITY, |m, c| m.min(c[0] * u[0] + c[1] * u[1]));
            let hi = o.points().iter().fold(f64::NEG_INFINITY, |m, c| m.max(c[0] * u[0] + c[1] * u[1]));
            (best, away, sep) = (gap, u, lo - hi);
        }
        let push = (need - sep).max(0.0) + PUSH_SLACK_METERS;
        [p[0] + push * away[0], p[1] + push * away[1]]
    }

    fn spec(&self, pts: &[Corner], ends: &Ends) -> PathSpec {
        let last = pts.len() - 1;
        let waypoints = pts
            .iter()
            .enumerate()
            .map(|(i, c)| {
                let tangent = if i == 0 { ends.start_tangent } else if i == last { ends.end_tangent } else { f64::NAN };
                Waypoint::new(c.p[0], c.p[1], tangent)
            })
            .collect();
        let target = |i: usize, heading: f64| RotationTarget { at: Place::Waypoint(i as f64), heading };
        let mut rotation_targets = vec![target(0, ends.start_heading)];
        for (i, c) in pts.iter().enumerate().take(last).skip(1) {
            if !c.heading.is_nan() {
                rotation_targets.push(target(i, c.heading));
            }
        }
        rotation_targets.push(target(last, ends.goal_heading));
        PathSpec {
            waypoints,
            rotation_targets,
            face_point_zones: Vec::new(),
            constraint_zones: Vec::new(),
            max_speed: self.config.max_speed,
            max_accel: self.config.max_accel,
            start_speed: ends.start_speed,
            end_speed: ends.end_speed,
            heading_mode: HeadingMode::Hold,
        }
    }

    // ---------------------------------------------------------------------------- snapping and A*

    pub(crate) fn snap(&self, p: Point) -> Option<Point> {
        if self.is_free(p) {
            return Some(p);
        }
        let mut candidates = vec![[
            p[0].min(self.limit[0]).max(-self.limit[0]),
            p[1].min(self.limit[1]).max(-self.limit[1]),
        ]];
        for o in &self.grown {
            let b = o.nearest_boundary_point(p[0], p[1]);
            // 1 mm outwards from the polygon's centre, so the point is clearly free
            let (dx, dy) = (b[0] - o.cx, b[1] - o.cy);
            let d = hypot(dx, dy);
            candidates.push([b[0] + 1e-3 * dx / d, b[1] + 1e-3 * dy / d]);
        }
        candidates.sort_by(|a, b| distance(*a, p).total_cmp(&distance(*b, p)));
        if let Some(c) = candidates.into_iter().find(|c| self.is_free(*c)) {
            return Some(c);
        }
        // overlapping obstacles cover every nearest point: search outwards on rings
        let mut r = 0.05;
        while r < 8.0 {
            for k in 0..72 {
                let a = k as f64 * PI / 36.0;
                let c = [p[0] + r * cos(a), p[1] + r * sin(a)];
                if self.is_free(c) {
                    return Some(c);
                }
            }
            r += 0.05;
        }
        None
    }

    /// A* over the graph plus the start (node n) and the goal (node n + 1).
    pub(crate) fn shortest_route(&self, s: Point, g: Point) -> Option<Vec<Point>> {
        if self.visible(s, g) {
            return Some(vec![s, g]);
        }
        let n = self.nodes.len();
        let (start, goal) = (n, n + 1);
        let reach = |from: Point| -> Vec<f64> {
            self.nodes.iter().map(|&q| if self.visible(from, q) { distance(from, q) } else { f64::INFINITY }).collect()
        };
        let to_start = reach(s);
        let to_goal = reach(g);
        let point = |i: usize| if i == start { s } else if i == goal { g } else { self.nodes[i] };
        let heuristic: Vec<f64> = (0..n + 2).map(|i| distance(g, point(i))).collect();
        let weight = |a: usize, b: usize| -> f64 {
            match (a < n, b < n) {
                (true, true) => self.edge[a * n + b],
                (true, false) => if b == start { to_start[a] } else { to_goal[a] },
                (false, true) => if a == start { to_start[b] } else { to_goal[b] },
                (false, false) => f64::INFINITY, // start to goal was handled up front
            }
        };
        let mut cost = vec![f64::INFINITY; n + 2];
        let mut parent = vec![usize::MAX; n + 2];
        let mut closed = vec![false; n + 2];
        cost[start] = 0.0;
        loop {
            let mut best = usize::MAX;
            let mut best_f = f64::INFINITY;
            for i in 0..n + 2 {
                let f = cost[i] + heuristic[i];
                if !closed[i] && f < best_f {
                    best_f = f; // ties keep the lowest index
                    best = i;
                }
            }
            if best == usize::MAX {
                return None;
            }
            if best == goal {
                break;
            }
            closed[best] = true;
            for j in 0..n + 2 {
                if closed[j] {
                    continue;
                }
                let c = cost[best] + weight(best, j);
                if c < cost[j] {
                    cost[j] = c;
                    parent[j] = best;
                }
            }
        }
        let mut out = vec![g];
        let mut i = goal;
        while i != start {
            i = parent[i];
            out.push(point(i));
        }
        out.reverse();
        Some(out)
    }

    // ---------------------------------------------------------------------------- swept bumpers

    /// Sweeps the outline along the path with its planned heading.
    fn sweep(&self, geometry: &PathGeometry, heading: &HeadingProfile, skip_start: f64, skip_end: f64) -> Sweep {
        let len = geometry.length_meters();
        let n = ((len / self.config.check_step).ceil() as usize + 1).max(2);
        let need = self.config.margin;
        let outline = Outline::new(&self.config.footprint);
        let mut out = Sweep { min_clearance: f64::INFINITY, violations: Vec::new() };
        let mut worst: Option<(f64, f64)> = None; // clearance and s, within a stretch that is too close
        for k in 0..n {
            let s = len * k as f64 / (n - 1) as f64;
            let gs = geometry.sample(s);
            let th = heading.sample(&gs).radians;
            let q = outline.at(gs.x, gs.y, sin(th), cos(th));
            // the exact clearance only matters below the margin or the smallest so far
            let c = self.clearance([gs.x, gs.y], &q, outline.reach, out.min_clearance.max(need));
            let counted = s >= skip_start && s <= skip_end;
            if counted {
                out.min_clearance = out.min_clearance.min(c);
            }
            if counted && c < need {
                if worst.is_none_or(|w| c < w.0) {
                    worst = Some((c, s));
                }
            } else if let Some(w) = worst.take() {
                out.violations.push(w.1);
            }
        }
        if let Some(w) = worst {
            out.violations.push(w.1);
        }
        out
    }

    /// From the outline q, centred on p, to the nearest obstacle or wall. Exact when that is less than `enough`;
    /// otherwise only some number that is at least `enough`, which saves measuring obstacles that are far away.
    pub(crate) fn clearance(&self, p: Point, q: &[Point; 4], reach: f64, enough: f64) -> f64 {
        let (half_l, half_w) = (self.field.length / 2.0, self.field.width / 2.0);
        let mut best = q.iter().fold(f64::INFINITY, |m, c| m.min(half_l - c[0].abs()).min(half_w - c[1].abs()));
        for o in &self.field.obstacles {
            let matters = best.min(enough);
            if hypot(p[0] - o.cx, p[1] - o.cy) - o.radius - reach < matters {
                let gap = o.separation(q);
                if gap < matters + 1e-9 {
                    best = best.min(if gap > 1e-6 { o.distance_apart(q) } else { o.distance_to_quad(q) });
                }
            }
        }
        best
    }
}

/// The footprint's corners about the robot's centre, counter-clockwise from the front left.
pub(crate) struct Outline {
    corners: [Point; 4],
    pub(crate) reach: f64,
}

impl Outline {
    pub(crate) fn new(f: &Footprint) -> Self {
        Self {
            corners: [[f.front, f.left], [-f.back, f.left], [-f.back, -f.right], [f.front, -f.right]],
            reach: f.reach(),
        }
    }

    pub(crate) fn at(&self, x: f64, y: f64, sn: f64, c: f64) -> [Point; 4] {
        self.corners.map(|[px, py]| [x + c * px - sn * py, y + sn * px + c * py])
    }
}

pub(crate) fn distance(a: Point, b: Point) -> f64 {
    hypot(a[0] - b[0], a[1] - b[1])
}

/// Drops points within 1 cm of the one before, keeping at least two.
fn dedupe(pts: &[Point]) -> Vec<Point> {
    let mut out: Vec<Point> = Vec::with_capacity(pts.len());
    for &p in pts {
        if out.last().is_none_or(|l| distance(p, *l) > 0.01) {
            out.push(p);
        }
    }
    if out.len() == 1 {
        out.push(pts[pts.len() - 1]);
    }
    out
}
