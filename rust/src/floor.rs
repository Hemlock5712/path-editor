//! The field with the robot's outline on it: how far the robot is from things at a pose, for [`crate::pose_planner`].

use crate::maths::{cos, hypot, sin};
use crate::path::Path;
use crate::polygon::{ConvexPolygon, EPS};
use crate::robot::RobotConfig;
use crate::PathError;
use std::f64::consts::PI;

/// The largest step of the arcs that round a grown obstacle's corners.
const ARC_STEP: f64 = 30.0 * PI / 180.0;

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
    /// The gap to keep, metres.
    pub margin: f64,
    pub max_speed: f64,
    pub max_accel: f64,
    pub footprint: Footprint,
}

impl Default for PlannerConfig {
    fn default() -> Self {
        Self { margin: 0.05, max_speed: 4.0, max_accel: 6.0, footprint: Footprint::bumpers(0.85, 0.85) }
    }
}

#[derive(Debug, Clone)]
pub struct Floor {
    pub(crate) field: FieldMap,
    pub(crate) robot: RobotConfig,
    pub(crate) config: PlannerConfig,
    /// The obstacles grown by the outline's reach and the margin.
    grown: Vec<ConvexPolygon>,
    /// How far from the field's centre the robot's centre may be, x and y.
    limit: Point,
}

impl Floor {
    pub fn new(field: FieldMap, robot: RobotConfig, config: PlannerConfig) -> Result<Self, PathError> {
        let reach = config.footprint.reach();
        let ok = [field.length, field.width, config.max_speed, config.max_accel].iter().all(|v| *v > 0.0) && config.margin >= 0.0;
        if !ok || !reach.is_finite() {
            return Err(PathError("bad field or planner settings".into()));
        }
        robot.validate()?;
        let r = reach + config.margin;
        let grown: Option<Vec<_>> = field.obstacles.iter().map(|p| p.grow(r, ARC_STEP)).collect();
        let grown = grown.ok_or_else(|| PathError("an obstacle could not be grown".into()))?;
        let limit = [field.length / 2.0 - r, field.width / 2.0 - r];
        Ok(Self { field, robot, config, grown, limit })
    }

    /// A robot centre here is outside every grown obstacle and inside the moved-in walls.
    fn is_free(&self, p: Point) -> bool {
        p[0].abs() <= self.limit[0] + EPS
            && p[1].abs() <= self.limit[1] + EPS
            && !self.grown.iter().any(|o| o.contains_strictly(p[0], p[1]))
    }

    /// The nearest free point, or nearly.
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
    pub(crate) fn room(&self, p: Point, q: &[Point; 4], reach: f64, fine: f64) -> f64 {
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
    pub(crate) fn signed_clearance(&self, p: Point, q: &[Point; 4], enough: f64) -> f64 {
        let d = self.clearance(p, q, self.config.footprint.reach(), enough);
        if d != 0.0 {
            return d;
        }
        self.field.obstacles.iter().map(|o| o.gap(q)).fold(0.0, f64::min)
    }

    /// The signed clearance of the robot standing at a pose.
    pub fn clearance_at(&self, p: Pose) -> f64 {
        let q = Outline::new(&self.config.footprint).at(p.x, p.y, sin(p.heading), cos(p.heading));
        self.signed_clearance([p.x, p.y], &q, f64::INFINITY)
    }

    /// The smallest signed clearance along any path, every centimetre: a check that shares no skipped stretches
    /// with the planner.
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
