//! Reads what Java and the editor send: one array of numbers, in the orders given here. Java's `RustLibrary` and
//! `editor/core/src/rust.ts` write them.

use crate::robot::{Motor, RobotConfig};
use crate::{ConstraintZone, FacePointZone, HeadingMode, PathError, PathSpec, Place, RotationTarget, Waypoint};

pub(crate) type Next<'a> = dyn FnMut() -> Result<f64, PathError> + 'a;

/// Runs `work` on the numbers, handing them out one at a time.
pub(crate) fn reading<T>(numbers: &[f64], work: impl FnOnce(&mut &mut Next) -> Result<T, PathError>) -> Result<T, PathError> {
    let mut rest = numbers.iter().copied();
    let mut next = || rest.next().ok_or_else(|| PathError("the numbers end early".into()));
    work(&mut (&mut next as &mut Next))
}

/// In the order Java's `RustLibrary.robot` and `editor/core/src/rust.ts` send them.
pub(crate) fn read_robot(next: &mut &mut Next) -> Result<RobotConfig, PathError> {
    Ok(RobotConfig {
        mass_kg: next()?,
        moment_of_inertia: next()?,
        module_radius: next()?,
        wheel_radius: next()?,
        drive_gear_ratio: next()?,
        motor: Motor { nominal_volts: next()?, stall_torque: next()?, stall_current: next()?, free_speed: next()? },
        motor_count: next()? as u32,
        stator_limit_amps: next()?,
        friction_coefficient: next()?,
        max_wheel_speed: next()?,
        max_spin: next()?,
        max_spin_accel: next()?,
        center_of_mass_height: next()?,
        tip_distance: next()?,
        traction_share: next()?,
    })
}

/// How many, then `one` of them at a time.
pub(crate) fn read_list<T>(next: &mut &mut Next, mut one: impl FnMut(&mut &mut Next) -> Result<T, PathError>) -> Result<Vec<T>, PathError> {
    let count = next()? as usize;
    (0..count).map(|_| one(next)).collect()
}

pub(crate) fn read_place(next: &mut &mut Next) -> Result<Place, PathError> {
    let (waypoint, meters) = (next()?, next()?);
    Ok(if waypoint.is_nan() { Place::Meters(meters) } else { Place::Waypoint(waypoint) })
}

/// x, y, tangent, tangent scale and heading for each (NaN as in [`Waypoint`]).
pub(crate) fn read_waypoints(next: &mut &mut Next) -> Result<Vec<Waypoint>, PathError> {
    read_list(next, |n| Ok(Waypoint { x: n()?, y: n()?, tangent: n()?, tangent_scale: n()?, heading: n()? }))
}

/// The speed and acceleration caps, the start and end speeds, 1 to hold the heading or 0 to face travel; the waypoints; the
/// rotation targets (waypoint, or NaN and metres; heading); the face-point zones; the constraint zones.
pub(crate) fn read_spec(next: &mut &mut Next) -> Result<PathSpec, PathError> {
    let (max_speed, max_accel, start_speed, end_speed) = (next()?, next()?, next()?, next()?);
    let heading_mode = if next()? != 0.0 { HeadingMode::Hold } else { HeadingMode::FaceTravel };
    Ok(PathSpec {
        waypoints: read_waypoints(next)?,
        rotation_targets: read_list(next, |n| {
            Ok(RotationTarget { at: read_place(n)?, heading: n()? })
        })?,
        face_point_zones: read_list(next, |n| {
            Ok(FacePointZone { from_waypoint: n()?, to_waypoint: n()?, x: n()?, y: n()?, blend_meters: n()? })
        })?,
        constraint_zones: read_list(next, |n| {
            Ok(ConstraintZone { from_waypoint: n()?, to_waypoint: n()?, max_speed: n()?, max_accel: n()? })
        })?,
        max_speed,
        max_accel,
        start_speed,
        end_speed,
        heading_mode,
    })
}
