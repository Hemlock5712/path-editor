//! Myelin's path maths and on-the-fly planner in Rust: a port of `lib/`'s `frc.team5712.path.core` and
//! `frc.team5712.path.plan`, checked against the same `fixtures/` as the TypeScript port.
//!
//! Units are metres, radians and seconds. Not ported yet: the follower, path and robot files, the simulator.

#[cfg(target_arch = "wasm32")]
mod browser_link;
#[cfg(target_arch = "wasm32")]
mod clearance;
#[cfg(target_arch = "wasm32")]
mod optimiser;
mod pose_map;
pub mod pose_planner;
pub mod geometry;
pub mod heading;
pub mod maths;
pub mod path;
pub mod pathfinder;
pub mod polygon;
pub mod profile;
pub mod robot;
pub mod robot_link;
pub mod spline;

pub use path::{ConstraintZone, FacePointZone, HeadingMode, Path, PathSample, PathSpec, Place, RotationTarget, Waypoint};
pub use pathfinder::{FieldMap, Footprint, Pathfinder, PlanResult, PlannerConfig, Pose};
pub use polygon::ConvexPolygon;
pub use robot::{Motor, RobotConfig};

/// Why a path could not be built.
#[derive(Debug, Clone, PartialEq)]
pub struct PathError(pub String);

impl std::fmt::Display for PathError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for PathError {}
