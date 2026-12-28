//! What to drive (`PathSpec`) and the plan built from it (`Path`).

use crate::geometry::PathGeometry;
use crate::heading::HeadingProfile;
use crate::maths::{cos, hypot, sin};
use crate::profile::VelocityProfile;
use crate::robot::RobotConfig;
use crate::PathError;

/// Length of the segment a turn on the spot is planned on.
const PURE_ROTATION_METERS: f64 = 0.001;
/// Slower than this at an end is stopped, m/s.
const STOPPED: f64 = 0.05;

pub(crate) fn rests(start_speed: f64, end_speed: f64) -> [bool; 2] {
    [start_speed < STOPPED, end_speed < STOPPED]
}

#[derive(Debug, Clone, Copy)]
pub struct Waypoint {
    pub x: f64,
    pub y: f64,
    /// Direction of travel, or NaN to choose it.
    pub tangent: f64,
    pub tangent_scale: f64,
    /// The robot's heading here, or NaN for a pass-through point.
    pub heading: f64,
}

impl Waypoint {
    pub fn new(x: f64, y: f64, tangent: f64) -> Self {
        Self { x, y, tangent, tangent_scale: 1.0, heading: f64::NAN }
    }
}

/// A place on the path: waypoint-relative (1.5 = halfway from 1 to 2), or metres along it.
#[derive(Debug, Clone, Copy)]
pub enum Place {
    Waypoint(f64),
    Meters(f64),
}

#[derive(Debug, Clone, Copy)]
pub struct RotationTarget {
    pub at: Place,
    pub heading: f64,
}

#[derive(Debug, Clone, Copy)]
pub struct FacePointZone {
    pub from_waypoint: f64,
    pub to_waypoint: f64,
    pub x: f64,
    pub y: f64,
    pub blend_meters: f64,
}

#[derive(Debug, Clone, Copy)]
pub struct ConstraintZone {
    pub from_waypoint: f64,
    pub to_waypoint: f64,
    pub max_speed: f64,
    pub max_accel: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HeadingMode {
    Hold,
    FaceTravel,
}

#[derive(Debug, Clone)]
pub struct PathSpec {
    pub waypoints: Vec<Waypoint>,
    pub rotation_targets: Vec<RotationTarget>,
    pub face_point_zones: Vec<FacePointZone>,
    pub constraint_zones: Vec<ConstraintZone>,
    pub max_speed: f64,
    pub max_accel: f64,
    pub start_speed: f64,
    pub end_speed: f64,
    pub heading_mode: HeadingMode,
}

impl PathSpec {
    fn validate(&self) -> Result<(), PathError> {
        let bad = |m: &str| Err(PathError(m.into()));
        if self.waypoints.len() < 2 {
            return bad("a path needs at least two waypoints");
        }
        if self.waypoints.iter().any(|w| {
            !w.x.is_finite() || !w.y.is_finite() || !(w.tangent_scale > 0.0) || !w.tangent_scale.is_finite()
                || w.tangent.is_infinite() || w.heading.is_infinite()
        }) {
            return bad("a waypoint has a bad position, tangent, scale or heading");
        }
        if self.rotation_targets.iter().any(|t| !t.heading.is_finite()) {
            return bad("rotation target headings must be finite");
        }
        if !(self.max_speed > 0.0) || !(self.max_accel > 0.0) {
            return bad("path limits must be positive");
        }
        if !(self.start_speed >= 0.0) || !(self.end_speed >= 0.0) {
            return bad("start and end speeds must be >= 0");
        }
        if self.constraint_zones.iter().any(|z| !(z.to_waypoint > z.from_waypoint) || !(z.max_speed > 0.0) || !(z.max_accel > 0.0)) {
            return bad("bad constraint zone");
        }
        if self.face_point_zones.iter().any(|z| !(z.to_waypoint > z.from_waypoint) || !(z.blend_meters >= 0.0)) {
            return bad("bad face-point zone");
        }
        Ok(())
    }

    /// Whether the robot is stopped at the start, and at the end.
    pub(crate) fn rests(&self) -> [bool; 2] {
        rests(self.start_speed, self.end_speed)
    }

    /// Waypoint headings become rotation targets, ahead of the authored ones.
    fn waypoint_headings_as_targets(mut self) -> Self {
        let mut targets: Vec<RotationTarget> = Vec::new();
        for (i, w) in self.waypoints.iter_mut().enumerate() {
            if !w.heading.is_nan() {
                targets.push(RotationTarget { at: Place::Waypoint(i as f64), heading: w.heading });
                w.heading = f64::NAN;
            }
        }
        targets.append(&mut self.rotation_targets);
        self.rotation_targets = targets;
        self
    }

    /// Two waypoints at one place are a turn on the spot, planned on a 1 mm segment that ends on the point.
    pub(crate) fn pure_rotation(mut self) -> Self {
        let w = &self.waypoints;
        if w.len() != 2 || hypot(w[0].x - w[1].x, w[0].y - w[1].y) > 1e-9 {
            return self;
        }
        let dir = self.rotation_targets.last().map_or(0.0, |t| t.heading);
        let p = w[1];
        self.waypoints = vec![
            Waypoint::new(p.x - PURE_ROTATION_METERS * cos(dir), p.y - PURE_ROTATION_METERS * sin(dir), dir),
            Waypoint::new(p.x, p.y, dir),
        ];
        self.start_speed = 0.0;
        self.end_speed = 0.0;
        self
    }
}

/// The whole plan at one s.
#[derive(Debug, Clone, Copy)]
pub struct PathSample {
    pub s: f64,
    pub x: f64,
    pub y: f64,
    pub tangent_x: f64,
    pub tangent_y: f64,
    pub curvature: f64,
    pub d_curvature_ds: f64,
    pub heading: f64,
    pub heading_per_meter: f64,
    pub velocity: f64,
    pub acceleration: f64,
    pub time: f64,
}

/// A plan ready to follow. Built once, then only read.
#[derive(Debug, Clone)]
pub struct Path {
    spec: PathSpec,
    geometry: PathGeometry,
    heading: HeadingProfile,
    profile: VelocityProfile,
}

impl Path {
    pub fn build(spec: PathSpec, robot: &RobotConfig) -> Result<Self, PathError> {
        Self::build_with(spec, robot, crate::profile::DEFAULT_GRID_METERS, f64::NAN)
    }

    /// `start_curvature` NaN = free.
    pub fn build_with(spec: PathSpec, robot: &RobotConfig, grid_meters: f64, start_curvature: f64) -> Result<Self, PathError> {
        spec.validate()?;
        robot.validate()?;
        let spec = spec.waypoint_headings_as_targets().pure_rotation();
        let geometry = PathGeometry::build(&spec.waypoints, start_curvature)?;
        let heading = HeadingProfile::build(&geometry, &spec.rotation_targets, &spec.face_point_zones, spec.heading_mode, spec.rests());
        Self::from_parts(spec, geometry, heading, robot, grid_meters)
    }

    /// The path on a curve already built from `spec`'s waypoints, which are not a turn on the spot.
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn build_on(geometry: PathGeometry, spec: PathSpec, robot: &RobotConfig) -> Result<Self, PathError> {
        spec.validate()?;
        let spec = spec.waypoint_headings_as_targets();
        let heading = HeadingProfile::build(&geometry, &spec.rotation_targets, &spec.face_point_zones, spec.heading_mode, spec.rests());
        Self::from_parts(spec, geometry, heading, robot, crate::profile::DEFAULT_GRID_METERS)
    }

    /// Adds the speed plan to a curve and heading already built from `spec`.
    pub(crate) fn from_parts(spec: PathSpec, geometry: PathGeometry, heading: HeadingProfile, robot: &RobotConfig,
        grid_meters: f64) -> Result<Self, PathError> {
        let profile = VelocityProfile::build(&geometry, &heading, &spec, robot, grid_meters)?;
        Ok(Self { spec, geometry, heading, profile })
    }

    /// The limits a new end would be planned with, then everything [`Self::write`] writes.
    pub(crate) fn write_planned(&self, out: &mut Vec<f64>) {
        // a plan that brakes hard at the start has a zone with the usual limit after it: what a new end would plan with
        let accel = self.spec.constraint_zones.iter().map(|z| z.max_accel).fold(self.spec.max_accel, f64::min);
        out.extend([self.spec.max_speed, accel, self.spec.start_speed, self.spec.end_speed]);
        self.write(out);
    }

    /// The curve, the headings with any face-point zones, and the speeds, for the editor and for Java's `Path.build`.
    pub(crate) fn write(&self, out: &mut Vec<f64>) {
        self.geometry.write(out);
        self.heading.write(out);
        self.profile.write(out);
    }

    pub fn spec(&self) -> &PathSpec {
        &self.spec
    }

    pub fn geometry(&self) -> &PathGeometry {
        &self.geometry
    }

    pub fn length_meters(&self) -> f64 {
        self.geometry.length_meters()
    }

    pub fn total_time_seconds(&self) -> f64 {
        self.profile.total_time_seconds()
    }

    pub fn profile(&self) -> &VelocityProfile {
        &self.profile
    }

    pub fn sample(&self, s: f64) -> PathSample {
        let g = self.geometry.sample(s);
        let h = self.heading.sample(&g);
        PathSample {
            s: g.s,
            x: g.x,
            y: g.y,
            tangent_x: g.tangent_x,
            tangent_y: g.tangent_y,
            curvature: g.curvature,
            d_curvature_ds: g.d_curvature_ds,
            heading: h.radians,
            heading_per_meter: h.per_meter,
            velocity: self.profile.velocity_at(g.s),
            acceleration: self.profile.acceleration_at(g.s),
            time: self.profile.time_at(g.s),
        }
    }
}
